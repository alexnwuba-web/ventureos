'use strict';
/* A client's service brief: the specific services needed, gated by VentureOS through a six-step clearance until released. */
const { db } = require('../db');
const config = require('../config');
const mail = require('../lib/mail');
const PV = require('./providers');
const { audit } = require('../lib/audit');

const err = PV.err;
const STEPS = [
  { name: 'Intake check', roles: ['admin', 'officer'] },
  { name: 'Eligibility and screening', roles: ['admin', 'officer'] },
  { name: 'Scope and service fit', roles: ['admin', 'officer'] },
  { name: 'Committee review', roles: ['committee'] },
  { name: 'Final approval', roles: ['admin'] },
  { name: 'Release to providers', roles: ['admin'] },
];
const STATUS = { draft: ['Draft', 'muted'], in_clearance: ['In clearance', 'amber'], cleared: ['Cleared', 'green'], released: ['Released', 'green'], rejected: ['Not cleared', 'red'], closed: ['Closed', 'muted'] };

const byRef = (ref) => db.one(`SELECT b.*, p.name AS person_name, p.email AS person_email FROM briefs b JOIN people p ON p.id = b.person_id WHERE b.ref = $1`, [String(ref || '').toUpperCase()]);
const itemsOf = (id) => db.many(`SELECT i.*, s.title, s.category, s.country FROM brief_items i JOIN services s ON s.id = i.service_id WHERE i.brief_id = $1 ORDER BY s.title`, [id]);
const stepsOf = (id) => db.many(`SELECT s.*, p.name AS decider FROM clearance_steps s LEFT JOIN people p ON p.id = s.decided_by WHERE s.brief_id = $1 ORDER BY step_no`, [id]);
const quotesOf = (id) => db.many(`SELECT q.*, i.service_id FROM brief_quotes q JOIN brief_items i ON i.id = q.brief_item_id WHERE i.brief_id = $1 ORDER BY q.price`, [id]);

async function create(person, b) {
  if (!PV.COUNTRIES.includes(b.country)) throw err(400, 'Choose the country.');
  const summary = String(b.summary || '').trim().slice(0, 3000);
  if (summary.length < 20) throw err(400, 'Describe what you need in a few sentences.');
  const n = await db.one(`SELECT nextval('brief_seq') AS n`);
  const ref = `SB-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`;
  return db.one(`INSERT INTO briefs (ref, person_id, country, company, summary) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [ref, person.id, b.country, String(b.company || '').trim().slice(0, 160) || null, summary]);
}

async function submit(brief, actor) {
  if (brief.status !== 'draft') throw err(409, 'This brief has already been sent.');
  const items = await itemsOf(brief.id);
  if (!items.length) throw err(400, 'Choose at least one service.');
  await db.tx(async (q) => {
    await q.query(`UPDATE briefs SET status = 'in_clearance', updated_at = now() WHERE id = $1`, [brief.id]);
    for (const [i, s] of STEPS.entries()) await q.query('INSERT INTO clearance_steps (brief_id, step_no, name, roles) VALUES ($1,$2,$3,$4)', [brief.id, i + 1, s.name, s.roles]);
  });
  await audit(actor.id, null, 'brief.submitted', { ref: brief.ref });
  for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) {
    await mail.send({ to: a.email, subject: `Service brief ${brief.ref} awaits clearance`, lines: [`A client brief for ${brief.country} with ${items.length} service(s) awaits step 1, the intake check.`], link: { label: 'Open the brief', url: `${config.baseUrl}/staff/briefs/${brief.ref}` } });
  }
}

/** The next pending step, and whether this person may decide it. */
async function decide(brief, actor, role, to, note) {
  if (brief.status !== 'in_clearance' && brief.status !== 'cleared') throw err(409, 'This brief is not in clearance.');
  const steps = await stepsOf(brief.id);
  const cur = steps.find((s) => s.status === 'pending');
  if (!cur) throw err(409, 'Every step is decided.');
  if (!cur.roles.includes(role)) throw err(403, `Step ${cur.step_no}, ${cur.name}, is decided by: ${cur.roles.join(' or ')}.`);
  if (actor.id === brief.person_id) throw err(403, 'You cannot clear your own brief.');
  if (to === 'rejected' && !String(note || '').trim()) throw err(400, 'Say why, so the client can be told.');
  await db.query(`UPDATE clearance_steps SET status = $2, decided_by = $3, decided_at = now(), note = $4 WHERE id = $1`, [cur.id, to, actor.id, String(note || '').trim().slice(0, 1500) || null]);
  await audit(actor.id, null, `brief.step${cur.step_no}.${to}`, { ref: brief.ref });
  if (to === 'rejected') {
    await db.query(`UPDATE briefs SET status = 'rejected', updated_at = now() WHERE id = $1`, [brief.id]);
    await mail.send({ to: brief.person_email, subject: `Your service brief ${brief.ref}`, lines: [`Dear ${brief.person_name || 'client'},`, 'We are not able to take this brief forward.', String(note).trim()], link: { label: 'Open your brief', url: `${config.baseUrl}/my/briefs/${brief.ref}` } });
    return;
  }
  if (cur.step_no === 5) await db.query(`UPDATE briefs SET status = 'cleared', updated_at = now() WHERE id = $1`, [brief.id]);
  if (cur.step_no === 6) await release(brief);
}

/** Step 6: every approved, in-date offer becomes a quote the client can accept. */
async function release(brief) {
  const cat = await PV.catalogue(brief.country);
  const items = await itemsOf(brief.id);
  for (const it of items) {
    const s = cat.find((x) => x.id === it.service_id);
    for (const o of (s && s.offers) || []) {
      await db.query(`INSERT INTO brief_quotes (brief_item_id, provider_id, price, currency, free) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [it.id, o.provider_id, o.price, o.currency, o.free]);
    }
  }
  await db.query(`UPDATE briefs SET status = 'released', updated_at = now() WHERE id = $1`, [brief.id]);
  await mail.send({ to: brief.person_email, subject: `Your service brief ${brief.ref} is cleared`, lines: [`Dear ${brief.person_name || 'client'},`, 'Your brief is cleared. Choose a provider for each service; the price shown includes ScaleGate\'s platform fee.'], link: { label: 'Choose providers', url: `${config.baseUrl}/my/briefs/${brief.ref}` } });
}

async function accept(brief, quoteId, actor) {
  const q = await db.one(`SELECT q.*, i.brief_id, p.person_id AS provider_person FROM brief_quotes q JOIN brief_items i ON i.id = q.brief_item_id JOIN providers p ON p.id = q.provider_id WHERE q.id = $1`, [quoteId]);
  if (!q || q.brief_id !== brief.id || brief.status !== 'released') throw err(404, 'That quote was not found.');
  await db.query(`UPDATE brief_quotes SET status = CASE WHEN id = $1 THEN 'accepted' ELSE 'declined' END WHERE brief_item_id = $2`, [q.id, q.brief_item_id]);
  await audit(actor.id, null, 'brief.quote.accepted', { ref: brief.ref, quote: q.id });
  const pe = await db.one('SELECT email FROM people WHERE id = $1', [q.provider_person]);
  await mail.send({ to: pe.email, subject: `A client has chosen you (${brief.ref})`, lines: ['A cleared client has chosen your fee for a service. VentureOS will arrange the first meeting and keep the client\'s identity until then.'], link: { label: 'Open your account', url: `${config.baseUrl}/provide` } });
}

module.exports = { STEPS, STATUS, byRef, itemsOf, stepsOf, quotesOf, create, submit, decide, accept };
