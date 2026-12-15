'use strict';
/* Ask about entering Africa: the public form and library, and the staff console that answers the questions. */
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { requireStaff } = require('../auth');
const { audit } = require('../lib/audit');
const mail = require('../lib/mail');
const AF = require('../domain/africa');

const r = express.Router();
const err = (status, message) => Object.assign(new Error(message), { status });

async function libraryList() {
  return db.many(`SELECT country, library_question, library_answer, lang FROM africa_cases WHERE library AND library_question IS NOT NULL AND library_answer IS NOT NULL ORDER BY answered_at DESC LIMIT 60`);
}
const view = (req, extra = {}) => {
  const lang = AF.pickLang(req.query.lang || (req.body && req.body.lang) || (req.person && req.person.lang));
  return { title: AF.tr(lang).h1, lang, L: AF.tr(lang), AF, error: null, sent: null, b: {}, library: [], ...extra };
};

r.get('/enter-africa', async (req, res) => {
  const v = view(req, { sent: req.query.sent || null, library: await libraryList() });
  res.render('public/africa', v);
});

r.post('/enter-africa', async (req, res) => {
  const b = req.body || {};
  const lang = AF.pickLang(b.lang);
  const L = AF.tr(lang);
  const out = AF.clean(b, lang);
  if (out.error || b.website) {
    return res.status(400).render('public/africa', { ...view(req), lang, L, b, error: out.error || L.err_basic, library: await libraryList() });
  }
  const c = await AF.create(out.value);
  await audit(null, null, 'africa.asked', { ref: c.ref, country: c.country });
  const country = c.country;
  await mail.send({ to: c.email, subject: `${L.mail_subject} (${c.ref})`, lines: [`${L.mail_hi} ${c.name},`, L.mail_ack(c.ref, country), AF.tr(lang).disclaimer] });
  for (const s of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) {
    await mail.send({ to: s.email, subject: `Enter Africa question ${c.ref}: ${c.company}, ${country}`,
      lines: [`${c.name} (${c.role || '—'}), ${c.company}, asks about ${country}. Answer language: ${c.lang === 'fr' ? 'French' : 'English'}.`, c.question],
      link: { label: 'Open the question', url: `${config.baseUrl}/staff/africa/${c.ref}` } });
  }
  res.redirect(`/enter-africa?sent=${c.ref}&lang=${lang}`);
});

// ── Staff ──
const STAFF = ['admin', 'officer'];
r.get('/staff/africa', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const cases = await db.many(`SELECT * FROM africa_cases ORDER BY (status = 'new') DESC, created_at DESC LIMIT 400`);
  res.render('staff/africa', { title: 'Questions about entering Africa', cases, AF, canRun: STAFF.includes(req.staff) });
});

async function getCase(ref) {
  const c = await db.one('SELECT * FROM africa_cases WHERE ref = $1', [String(ref || '').toUpperCase()]);
  if (!c) throw err(404, 'That question was not found.');
  return c;
}

r.get('/staff/africa/:ref', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const c = await getCase(req.params.ref);
  res.render('staff/africa-case', { title: `${c.company} · ${c.ref}`, c, AF, canRun: STAFF.includes(req.staff), notice: req.query.n || null });
});

r.post('/staff/africa/:ref/answer', requireStaff(...STAFF), async (req, res) => {
  const c = await getCase(req.params.ref);
  const answer = String(req.body.answer || '').trim().slice(0, 8000);
  if (answer.length < 10) throw err(400, 'Write the answer the company will receive.');
  const toLibrary = req.body.library === 'on';
  const lq = String(req.body.library_question || '').trim().slice(0, 600);
  const la = String(req.body.library_answer || '').trim().slice(0, 4000);
  if (toLibrary && (!lq || !la)) throw err(400, 'To add this to the library, write the question and the answer without the company or person named.');
  await db.query(`UPDATE africa_cases SET answer = $2, answered_by = $3, answered_at = now(), status = CASE WHEN status = 'invited' THEN status ELSE 'answered' END,
    library = $4, library_question = $5, library_answer = $6, staff_note = $7, updated_at = now() WHERE id = $1`,
  [c.id, answer, req.person.id, toLibrary, toLibrary ? lq : null, toLibrary ? la : null, String(req.body.staff_note || '').trim().slice(0, 2000) || null]);
  const L = AF.tr(c.lang);
  await mail.send({ to: c.email, replyTo: mail.officer(req.person), subject: L.mail_answer_subject(c.ref),
    lines: [`${L.mail_hi} ${c.name},`, L.mail_answer_intro(c.ref, c.country), answer, L.mail_answer_note] });
  await audit(req.person.id, null, 'africa.answered', { ref: c.ref, library: toLibrary });
  res.redirect(`/staff/africa/${c.ref}?n=answered`);
});

r.post('/staff/africa/:ref/invite', requireStaff(...STAFF), async (req, res) => {
  const c = await getCase(req.params.ref);
  const L = AF.tr(c.lang);
  await mail.send({ to: c.email, replyTo: mail.officer(req.person), subject: L.mail_invite_subject,
    lines: [`${L.mail_hi} ${c.name},`, L.mail_invite(c.ref)],
    link: { label: L.mail_invite_link, url: `${config.baseUrl}/my/new?kind=programme&programme=scale_in_africa` } });
  await db.query(`UPDATE africa_cases SET status = 'invited', invited_at = now(), updated_at = now() WHERE id = $1`, [c.id]);
  await audit(req.person.id, null, 'africa.invited', { ref: c.ref });
  res.redirect(`/staff/africa/${c.ref}?n=invited`);
});

r.post('/staff/africa/:ref/close', requireStaff(...STAFF), async (req, res) => {
  const c = await getCase(req.params.ref);
  await db.query(`UPDATE africa_cases SET status = 'closed', updated_at = now() WHERE id = $1`, [c.id]);
  await audit(req.person.id, null, 'africa.closed', { ref: c.ref });
  res.redirect(`/staff/africa/${c.ref}`);
});

module.exports = r;
