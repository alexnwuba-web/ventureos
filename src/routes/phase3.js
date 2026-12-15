'use strict';
/* Phase 3: service briefs and clearance, anonymous provider Q&A, matchmaking, the Europe intake, the OxiEvents link. */
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { requirePerson, requireStaff } = require('../auth');
const { audit } = require('../lib/audit');
const mail = require('../lib/mail');
const PV = require('../domain/providers');
const B = require('../domain/briefs');

const r = express.Router();
const STAFF = ['admin', 'officer'];
const ALL_STAFF = ['admin', 'officer', 'committee'];
const t = (v, n) => String(v ?? '').trim().slice(0, n);
const wrapErr = (res, back, e) => { if (!e.status || e.status >= 500) throw e; return res.redirect(`${back}${back.includes('?') ? '&' : '?'}e=${encodeURIComponent(e.message)}`); };

// ═══ Service briefs and clearance ═══
async function ownBrief(req) { const b = await B.byRef(req.params.ref); if (!b || b.person_id !== req.person.id) throw PV.err(404, 'That brief was not found.'); return b; }

r.get('/my/briefs', requirePerson, async (req, res) => {
  res.render('my/briefs', { title: 'Your service briefs', list: await db.many('SELECT * FROM briefs WHERE person_id = $1 ORDER BY created_at DESC', [req.person.id]), B, PV });
});
r.post('/my/briefs', requirePerson, async (req, res) => {
  try { const b = await B.create(req.person, req.body || {}); res.redirect(`/my/briefs/${b.ref}`); } catch (e) { wrapErr(res, '/my/briefs', e); }
});
r.get('/my/briefs/:ref', requirePerson, async (req, res) => {
  const b = await ownBrief(req);
  const services = (await PV.catalogue(b.country)).filter((s) => s.review !== 'rejected');
  res.render('my/brief', { title: `Brief ${b.ref}`, b, items: await B.itemsOf(b.id), steps: await B.stepsOf(b.id), quotes: await B.quotesOf(b.id), services, B, PV, error: req.query.e || null });
});
r.post('/my/briefs/:ref/items', requirePerson, async (req, res) => {
  const b = await ownBrief(req);
  if (b.status !== 'draft') return wrapErr(res, `/my/briefs/${b.ref}`, PV.err(409, 'The brief has been sent.'));
  const s = await db.one(`SELECT id FROM services WHERE id = $1 AND country = $2 AND status = 'active' AND review = 'approved'`, [req.body.service_id, b.country]);
  if (!s) return wrapErr(res, `/my/briefs/${b.ref}`, PV.err(400, 'Choose a service from the list.'));
  await db.query('INSERT INTO brief_items (brief_id, service_id, note) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [b.id, s.id, t(req.body.note, 500) || null]);
  res.redirect(`/my/briefs/${b.ref}`);
});
r.post('/my/briefs/:ref/items/:id/remove', requirePerson, async (req, res) => {
  const b = await ownBrief(req);
  if (b.status === 'draft') await db.query('DELETE FROM brief_items WHERE id = $1 AND brief_id = $2', [req.params.id, b.id]);
  res.redirect(`/my/briefs/${b.ref}`);
});
r.post('/my/briefs/:ref/send', requirePerson, async (req, res) => { const b = await ownBrief(req); try { await B.submit(b, req.person); res.redirect(`/my/briefs/${b.ref}`); } catch (e) { wrapErr(res, `/my/briefs/${b.ref}`, e); } });
r.post('/my/briefs/:ref/quotes/:id/accept', requirePerson, async (req, res) => { const b = await ownBrief(req); try { await B.accept(b, req.params.id, req.person); res.redirect(`/my/briefs/${b.ref}`); } catch (e) { wrapErr(res, `/my/briefs/${b.ref}`, e); } });

r.get('/staff/briefs', requireStaff(...ALL_STAFF), async (req, res) => {
  const list = await db.many(`SELECT b.*, p.name AS person_name, p.email AS person_email,
      (SELECT name || ' (step ' || step_no || ')' FROM clearance_steps s WHERE s.brief_id = b.id AND s.status = 'pending' ORDER BY step_no LIMIT 1) AS waiting
    FROM briefs b JOIN people p ON p.id = b.person_id WHERE b.status <> 'draft' ORDER BY (b.status = 'in_clearance') DESC, b.created_at DESC`);
  res.render('staff/briefs', { title: 'Service briefs', list, B });
});
r.get('/staff/briefs/:ref', requireStaff(...ALL_STAFF), async (req, res) => {
  const b = await B.byRef(req.params.ref);
  if (!b) throw PV.err(404, 'That brief was not found.');
  const steps = await B.stepsOf(b.id);
  res.render('staff/brief', { title: `Brief ${b.ref}`, b, items: await B.itemsOf(b.id), steps, quotes: await B.quotesOf(b.id), next: steps.find((s) => s.status === 'pending'), B, error: req.query.e || null });
});
r.post('/staff/briefs/:ref/decide', requireStaff(...ALL_STAFF), async (req, res) => {
  const b = await B.byRef(req.params.ref);
  if (!b) throw PV.err(404, 'That brief was not found.');
  try { await B.decide(b, req.person, req.staff, req.body.to === 'rejected' ? 'rejected' : 'approved', req.body.note); res.redirect(`/staff/briefs/${b.ref}`); } catch (e) { wrapErr(res, `/staff/briefs/${b.ref}`, e); }
});

// ═══ Anonymous questions to partner providers ═══
const QA_CATEGORIES = ['legal_advice', 'investment_advice', 'company_setup', 'product_registration', 'tax_permits'];
r.get('/my/questions', requirePerson, async (req, res) => {
  const list = await db.many('SELECT * FROM qa_questions WHERE person_id = $1 ORDER BY created_at DESC', [req.person.id]);
  for (const q of list) q.answers = await db.many(`SELECT label, body, created_at FROM qa_answers WHERE question_id = $1 AND review = 'approved' ORDER BY created_at`, [q.id]);
  res.render('my/questions', { title: 'Ask a partner provider', list, PV, QA_CATEGORIES, error: req.query.e || null });
});
r.post('/my/questions', requirePerson, async (req, res) => {
  const b = req.body || {};
  if (!PV.COUNTRIES.includes(b.country) || !QA_CATEGORIES.includes(b.category) || t(b.body, 4000).length < 15) return wrapErr(res, '/my/questions', PV.err(400, 'Choose the country and topic and write your question.'));
  const n = await db.one(`SELECT nextval('qa_seq') AS n`);
  const q = await db.one(`INSERT INTO qa_questions (ref, person_id, country, category, body) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [`QA-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`, req.person.id, b.country, b.category, t(b.body, 4000)]);
  for (const p of await db.many(`SELECT p.*, pe.email FROM providers p JOIN people pe ON pe.id = p.person_id WHERE p.status = 'approved'`)) {
    if (!PV.kindMayOffer(p.kind, q.category) || !(await PV.approvedCountries(p))[q.country]) continue;
    await mail.send({ to: p.email, subject: `A client question in ${q.country} (${q.ref})`, lines: [`An anonymous client has asked a question about ${PV.CATEGORIES[q.category].toLowerCase()} in ${q.country}. Answer it from your account; VentureOS reviews answers before the client sees them.`], link: { label: 'Open questions', url: `${config.baseUrl}/provide/questions` } });
  }
  res.redirect('/my/questions');
});
r.post('/my/questions/:ref/close', requirePerson, async (req, res) => { await db.query(`UPDATE qa_questions SET status = 'closed' WHERE ref = $1 AND person_id = $2`, [req.params.ref.toUpperCase(), req.person.id]); res.redirect('/my/questions'); });

r.get('/provide/questions', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  if (!p || p.status !== 'approved') return res.redirect('/provide');
  const ok = await PV.approvedCountries(p);
  const qs = (await db.many(`SELECT id, ref, country, category, body, created_at FROM qa_questions WHERE status = 'open' ORDER BY created_at DESC`)).filter((q) => ok[q.country] && PV.kindMayOffer(p.kind, q.category));
  const mine = Object.fromEntries((await db.many('SELECT * FROM qa_answers WHERE provider_id = $1', [p.id])).map((a) => [a.question_id, a]));
  res.render('provide/questions', { title: 'Client questions', qs, mine, PV, error: req.query.e || null });
});
r.post('/provide/questions/:ref/answer', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  if (!p || p.status !== 'approved') return res.redirect('/provide');
  const q = await db.one(`SELECT * FROM qa_questions WHERE ref = $1 AND status = 'open'`, [req.params.ref.toUpperCase()]);
  const ok = await PV.approvedCountries(p);
  if (!q || !ok[q.country] || !PV.kindMayOffer(p.kind, q.category)) return wrapErr(res, '/provide/questions', PV.err(403, 'You cannot answer that question.'));
  if (t(req.body.body, 6000).length < 10) return wrapErr(res, '/provide/questions', PV.err(400, 'Write your answer.'));
  const n = await db.one('SELECT count(*)::int AS n FROM qa_answers WHERE question_id = $1', [q.id]);
  await db.query(`INSERT INTO qa_answers (question_id, provider_id, label, body) VALUES ($1,$2,$3,$4) ON CONFLICT (question_id, provider_id) DO UPDATE SET body = EXCLUDED.body, review = 'pending', note = NULL`, [q.id, p.id, `Adviser ${n.n + 1}`, t(req.body.body, 6000)]);
  for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) await mail.send({ to: a.email, subject: `Answer to review (${q.ref})`, lines: ['A provider has answered a client question. Check it before the client sees it.'], link: { label: 'Open questions', url: `${config.baseUrl}/staff/questions` } });
  res.redirect('/provide/questions');
});

r.get('/staff/questions', requireStaff(...ALL_STAFF), async (req, res) => {
  const qs = await db.many(`SELECT q.*, p.name AS person_name, p.email AS person_email FROM qa_questions q JOIN people p ON p.id = q.person_id ORDER BY q.created_at DESC`);
  for (const q of qs) q.answers = await db.many(`SELECT a.*, pr.org_name FROM qa_answers a JOIN providers pr ON pr.id = a.provider_id WHERE a.question_id = $1 ORDER BY a.created_at`, [q.id]);
  res.render('staff/questions', { title: 'Anonymous questions', qs, PV, canRun: STAFF.includes(req.staff) });
});
r.post('/staff/questions/answers/:id', requireStaff(...STAFF), async (req, res) => {
  const to = req.body.to === 'rejected' ? 'rejected' : 'approved';
  if (to === 'rejected' && !t(req.body.note, 1000)) throw PV.err(400, 'Say why the answer is returned.');
  const a = await db.one(`UPDATE qa_answers SET review = $2, note = $3 WHERE id = $1 RETURNING *`, [req.params.id, to, t(req.body.note, 1000) || null]);
  if (!a) throw PV.err(404, 'Not found.');
  await audit(req.person.id, null, `qa.answer.${to}`, { id: a.id });
  if (to === 'approved') {
    const q = await db.one('SELECT q.*, p.email FROM qa_questions q JOIN people p ON p.id = q.person_id WHERE q.id = $1', [a.question_id]);
    await mail.send({ to: q.email, subject: `Your question ${q.ref} has an answer`, lines: [`${a.label} has answered your question. The provider does not know who you are, and you do not know who the provider is.`], link: { label: 'Read the answer', url: `${config.baseUrl}/my/questions` } });
  }
  res.redirect('/staff/questions');
});

// ═══ Matchmaking and invitations (vetted businesses only) ═══
r.get('/my/match', requirePerson, async (req, res) => {
  const profile = await db.one('SELECT * FROM match_profiles WHERE person_id = $1', [req.person.id]);
  let intros = [];
  if (profile) {
    intros = await db.many(`SELECT i.*, o.org_name, o.sector, o.country AS o_country, o.offering, o.seeking, op.email AS o_email, op.name AS o_name
      FROM introductions i JOIN match_profiles o ON o.id = CASE WHEN i.a_id = $1 THEN i.b_id ELSE i.a_id END JOIN people op ON op.id = o.person_id
      WHERE i.a_id = $1 OR i.b_id = $1 ORDER BY i.created_at DESC`, [profile.id]);
    for (const i of intros) { i.mine = i.a_id === profile.id ? i.a_reply : i.b_reply; i.theirs = i.a_id === profile.id ? i.b_reply : i.a_reply; i.both = i.a_reply === 'accepted' && i.b_reply === 'accepted'; }
  }
  res.render('my/match', { title: 'Matchmaking', profile, intros, PV, error: req.query.e || null });
});
r.post('/my/match', requirePerson, async (req, res) => {
  const b = req.body || {};
  if (!t(b.org_name, 160) || !PV.COUNTRIES.concat(['Europe', 'Other']).includes(b.country)) return wrapErr(res, '/my/match', PV.err(400, 'Give your business name and choose the country.'));
  await db.query(`INSERT INTO match_profiles (person_id, org_name, country, sector, offering, seeking) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (person_id) DO UPDATE SET org_name = EXCLUDED.org_name, country = EXCLUDED.country, sector = EXCLUDED.sector, offering = EXCLUDED.offering, seeking = EXCLUDED.seeking`,
  [req.person.id, t(b.org_name, 160), b.country, t(b.sector, 120) || null, t(b.offering, 1500) || null, t(b.seeking, 1500) || null]);
  res.redirect('/my/match');
});
r.post('/my/match/:id/reply', requirePerson, async (req, res) => {
  const me = await db.one('SELECT * FROM match_profiles WHERE person_id = $1', [req.person.id]);
  const to = req.body.to === 'declined' ? 'declined' : 'accepted';
  if (!me) throw PV.err(404, 'No profile.');
  await db.query(`UPDATE introductions SET a_reply = CASE WHEN a_id = $2 THEN $3 ELSE a_reply END, b_reply = CASE WHEN b_id = $2 THEN $3 ELSE b_reply END WHERE id = $1 AND (a_id = $2 OR b_id = $2)`, [req.params.id, me.id, to]);
  res.redirect('/my/match');
});
r.get('/staff/match', requireStaff(...ALL_STAFF), async (req, res) => {
  res.render('staff/match', { title: 'Matchmaking', profiles: await db.many(`SELECT m.*, p.email, p.name FROM match_profiles m JOIN people p ON p.id = m.person_id ORDER BY m.vetted, m.created_at DESC`),
    intros: await db.many(`SELECT i.*, a.org_name AS a_name, b.org_name AS b_name FROM introductions i JOIN match_profiles a ON a.id = i.a_id JOIN match_profiles b ON b.id = i.b_id ORDER BY i.created_at DESC`), canRun: STAFF.includes(req.staff), error: req.query.e || null });
});
r.post('/staff/match/:id/vet', requireStaff(...STAFF), async (req, res) => {
  await db.query('UPDATE match_profiles SET vetted = $2, vetted_by = $3 WHERE id = $1', [req.params.id, req.body.vetted === 'yes', req.person.id]);
  await audit(req.person.id, null, 'match.vet', { id: req.params.id, vetted: req.body.vetted });
  res.redirect('/staff/match');
});
r.post('/staff/match/introductions', requireStaff(...STAFF), async (req, res) => {
  const { a_id: a, b_id: b } = req.body;
  const ps = await db.many(`SELECT m.*, p.email FROM match_profiles m JOIN people p ON p.id = m.person_id WHERE m.id = ANY($1)`, [[a, b]]);
  if (a === b || ps.length !== 2) return wrapErr(res, '/staff/match', PV.err(400, 'Choose two different businesses.'));
  if (ps.some((x) => !x.vetted)) return wrapErr(res, '/staff/match', PV.err(400, 'Both businesses must be vetted first.'));
  await db.query(`INSERT INTO introductions (a_id, b_id, kind, message, created_by) VALUES ($1,$2,$3,$4,$5)`, [a, b, req.body.kind === 'invitation' ? 'invitation' : 'introduction', t(req.body.message, 1500) || null, req.person.id]);
  for (const x of ps) await mail.send({ to: x.email, subject: 'VentureOS has a business introduction for you', lines: ['We think an introduction could be useful. Open it and say whether you would like to be put in touch. Contact details are shared only if both sides accept.'], link: { label: 'Open matchmaking', url: `${config.baseUrl}/my/match` } });
  res.redirect('/staff/match');
});

// ═══ Europe: Dutch Startup Visa and entry into European markets ═══
const ROUTES = { startup_visa: 'Dutch Startup Visa', market_entry: 'Entering European markets', other: 'Something else' };
r.get('/enter-europe', (req, res) => res.render('public/europe', { title: 'From Africa to Europe', ROUTES, error: null, b: {}, done: req.query.done || null }));
r.post('/enter-europe', async (req, res) => {
  const b = req.body || {};
  const bad = (m) => res.status(400).render('public/europe', { title: 'From Africa to Europe', ROUTES, error: m, b, done: null });
  if (b.website) return bad('Could not send.');
  if (!t(b.name, 120) || !/^\S+@\S+\.\S+$/.test(t(b.email, 200)) || !ROUTES[b.route] || t(b.question, 4000).length < 15) return bad('Give your name, a valid email, the route and your question.');
  if (b.consent !== 'on') return bad('Please agree that we may contact you about this question.');
  const n = await db.one(`SELECT nextval('europe_seq') AS n`);
  const c = await db.one(`INSERT INTO europe_cases (ref, name, email, company, route, home_country, idea, readiness, question) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [`EU-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`, t(b.name, 120), t(b.email, 200).toLowerCase(), t(b.company, 160) || null, b.route, t(b.home_country, 80) || null, t(b.idea, 3000) || null, t(b.readiness, 1500) || null, t(b.question, 4000)]);
  await mail.send({ to: c.email, subject: `We have your question (${c.ref})`, lines: [`Dear ${c.name},`, `Your question about ${ROUTES[c.route].toLowerCase()} is with the ScaleGate team. We aim to answer within ten working days. Reference: ${c.ref}.`] });
  for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) await mail.send({ to: a.email, subject: `Europe question ${c.ref}`, lines: [`${c.name}: ${ROUTES[c.route]}.`], link: { label: 'Open', url: `${config.baseUrl}/staff/europe/${c.ref}` } });
  res.redirect('/enter-europe?done=' + c.ref);
});
r.get('/staff/europe', requireStaff(...STAFF), async (req, res) => res.render('staff/europe', { title: 'Europe questions', list: await db.many(`SELECT * FROM europe_cases ORDER BY (status = 'new') DESC, created_at DESC`), ROUTES }));
r.get('/staff/europe/:ref', requireStaff(...STAFF), async (req, res) => {
  const c = await db.one('SELECT * FROM europe_cases WHERE ref = $1', [req.params.ref.toUpperCase()]);
  if (!c) throw PV.err(404, 'Not found.');
  res.render('staff/europe-case', { title: c.ref, c, ROUTES });
});
r.post('/staff/europe/:ref/answer', requireStaff(...STAFF), async (req, res) => {
  const c = await db.one('SELECT * FROM europe_cases WHERE ref = $1', [req.params.ref.toUpperCase()]);
  if (!c) throw PV.err(404, 'Not found.');
  const answer = t(req.body.answer, 6000);
  if (answer.length < 10) throw PV.err(400, 'Write the answer.');
  const invite = req.body.invite === 'on';
  const link = ({ startup_visa: `${config.baseUrl}/my/new?kind=programme&programme=startup_visa` })[c.route];
  await db.query(`UPDATE europe_cases SET answer = $2, status = $3, answered_by = $4, answered_at = now() WHERE id = $1`, [c.id, answer, invite && link ? 'invited' : 'answered', req.person.id]);
  await mail.send({ to: c.email, replyTo: mail.officer(req.person), subject: `Your question ${c.ref}`, lines: [`Dear ${c.name},`, answer, ...(invite && link ? ['If you would like to apply, start here:'] : [])], ...(invite && link ? { link: { label: 'Start the Startup Visa application', url: link } } : {}) });
  res.redirect(`/staff/europe/${c.ref}`);
});

// ═══ OxiEvents link: OxiEvents creates events and pushes them here; VentureOS lists them and returns the sign-ups ═══
function oxiAuth(req, res, next) {
  const token = process.env.VENTUREOS_OXIEVENTS_TOKEN;
  if (!token) return res.status(503).json({ error: 'The OxiEvents link is not set up.' });
  const given = String((req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const a = Buffer.from(given), b = Buffer.from(token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Not authorised.' });
  next();
}
r.post('/api/oxievents/events', express.json({ limit: '200kb' }), oxiAuth, async (req, res) => {
  const b = req.body || {};
  const start = new Date(b.starts_at);
  if (!t(b.id, 120) || !t(b.title, 200) || Number.isNaN(start.getTime())) return res.status(400).json({ error: 'id, title and starts_at are required.' });
  const kind = ['investment', 'meetup', 'demo_day', 'other'].includes(b.kind) ? b.kind : 'other';
  const status = ['scheduled', 'cancelled', 'held'].includes(b.status) ? b.status : 'scheduled';
  const e = await db.one(`INSERT INTO events (external_id, source, title, kind, starts_at, duration_min, venue, online_link, summary, capacity, pitch_slots, submissions_open, registration_open, public, status)
    VALUES ($1,'oxievents',$2,$3,$4,$5,$6,$7,$8,$9,0,false,$10,$11,$12)
    ON CONFLICT (external_id) DO UPDATE SET title = EXCLUDED.title, kind = EXCLUDED.kind, starts_at = EXCLUDED.starts_at, duration_min = EXCLUDED.duration_min, venue = EXCLUDED.venue, online_link = EXCLUDED.online_link,
      summary = EXCLUDED.summary, capacity = EXCLUDED.capacity, registration_open = EXCLUDED.registration_open, public = EXCLUDED.public, status = EXCLUDED.status, updated_at = now() RETURNING id`,
  [t(b.id, 120), t(b.title, 200), kind, start, Math.min(1440, Math.max(15, parseInt(b.duration_min, 10) || 120)), t(b.venue, 300) || null, t(b.online_link, 500) || null, t(b.summary, 4000), Number.isFinite(+b.capacity) && +b.capacity > 0 ? +b.capacity : null, b.registration_open !== false, b.public !== false, status]);
  res.json({ ok: true, id: e.id });
});
r.get('/api/oxievents/events/:id/registrations', oxiAuth, async (req, res) => {
  const e = await db.one('SELECT id FROM events WHERE external_id = $1', [req.params.id]);
  if (!e) return res.status(404).json({ error: 'Unknown event.' });
  res.json({ registrations: await db.many(`SELECT name, email, phone, organisation, role, interests, created_at FROM event_registrations WHERE event_id = $1 AND NOT cancelled ORDER BY created_at`, [e.id]) });
});

module.exports = r;
