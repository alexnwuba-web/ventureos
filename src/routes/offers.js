'use strict';
/* ScaleGate offers: the public price list and "book a call", the founder's engagement page, and the staff tools
   (requests, scoping, engagements, deliverables, buyer meetings, grant files, price list). */
const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { db } = require('../db');
const { requirePerson, requireStaff } = auth;
const { audit } = require('../lib/audit');
const mail = require('../lib/mail');
const O = require('../domain/offers');

const r = express.Router();
const STAFF = ['admin', 'officer'];
const ALL_STAFF = ['admin', 'officer', 'committee'];
const t = (v, n) => String(v ?? '').trim().slice(0, n);
const back = (res, to, e) => res.redirect(`${to}${to.includes('?') ? '&' : '?'}e=${encodeURIComponent(e.message)}`);
const guard = (res, to, e) => { if (!e.status || e.status >= 500) throw e; return back(res, to, e); };
const bool = (v) => v === 'on' || v === 'yes' || v === 'true';

// ═══ Public: the offers and "book a call" ═══
r.get('/offers', async (req, res) => {
  const all = await O.list();
  const by = (track) => all.filter((o) => o.track === track);
  const market = (track) => ({ sprint: all.find((o) => o.track === track && o.kind === 'sprint'), packages: all.filter((o) => o.track === track && o.kind === 'package') });
  res.render('public/offers', { title: 'ScaleGate offers', ...market('europe'), visa: by('visa')[0], grants: all.filter((o) => ['scout', 'cowrite', 'lead'].includes(o.kind)), project: all.find((o) => o.kind === 'project'),
    nigeriaIn: { ...market('nigeria_in'), route: all.find((o) => o.code === 'ng_setup') }, nigeriaHome: market('nigeria_home'), O });
});

const PV = require('../domain/providers');
const bookView = async (res, status, b, error, done) => res.status(status).render('public/offer-book', { title: 'Tell us what you need', offers: await O.list(), services: await PV.catalogue(), PV, O, b, error, done });
r.get('/offers/book', async (req, res) => {
  const b = {};
  if (req.query.offer) b.offer = [t(req.query.offer, 40)];
  if (req.query.service) b.service = [t(req.query.service, 40)];
  await bookView(res, 200, b, null, req.query.done || null);
});
const ids = (v) => [...new Set([].concat(v || []).map((x) => t(x, 60)).filter(Boolean))].slice(0, 80);
r.post('/offers/book', async (req, res) => {
  const b = req.body || {};
  if (b.website) return bookView(res, 400, b, 'Could not send.', null);
  if (!t(b.name, 120) || !/^\S+@\S+\.\S+$/.test(t(b.email, 200)) || t(b.priority, 3000).length < 10) return bookView(res, 400, b, 'Give your name, a valid email and what you want to achieve.', null);
  if (!bool(b.consent)) return bookView(res, 400, b, 'Please agree that we may contact you about this request.', null);
  const offers = (await O.list()).filter((o) => ids(b.offer).includes(o.code));
  const services = (await PV.catalogue()).filter((s) => ids(b.service).includes(s.id));
  const tracks = new Set([...offers.map((o) => o.track), ...(services.length ? ['africa'] : [])]);
  const track = tracks.size === 1 ? [...tracks][0] : 'not_sure';
  const ref = await O.nextRef('offer_request_seq', 'OR');
  const q = await db.one(`INSERT INTO offer_requests (ref, name, email, phone, company, country, track, offer_code, stage, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ref, t(b.name, 120), t(b.email, 200).toLowerCase(), t(b.phone, 40) || null, t(b.company, 160) || null, t(b.country, 80) || null, track, (offers.find((o) => o.kind !== 'sprint') || {}).code || null, O.STAGES.includes(b.stage) ? b.stage : null, t(b.priority, 3000)]);
  for (const o of offers) await db.query('INSERT INTO offer_request_items (request_id, offer_code) VALUES ($1,$2)', [q.id, o.code]);
  for (const s of services) await db.query('INSERT INTO offer_request_items (request_id, service_id) VALUES ($1,$2)', [q.id, s.id]);
  const chosen = offers.length + services.length > 0;
  const url = `${config.baseUrl}/offers/proposal/${q.token}`;
  await mail.send({ to: q.email, subject: `We have your request (${q.ref})`, lines: [`Dear ${q.name},`, chosen ? 'Thank you. The charges for the services you chose are on your private page. The ScaleGate team will review the fit and come back to you to agree the right pathway and scope.' : 'Thank you. The ScaleGate team will review the fit and come back to you to agree the right pathway and scope, and send you the charges.', `Reference: ${q.ref}.`], ...(chosen ? { link: { label: 'See the charges', url } } : {}) });
  for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) await mail.send({ to: a.email, subject: `Request ${q.ref}: ${O.TRACKS[q.track]}`, lines: [`${q.name}${q.company ? ' (' + q.company + ')' : ''} chose ${offers.length + services.length} service${offers.length + services.length === 1 ? '' : 's'}: ${t(q.priority, 300)}`], link: { label: 'Open the request', url: `${config.baseUrl}/staff/requests/${q.ref}` } });
  res.redirect(chosen ? `/offers/proposal/${q.token}` : '/offers/book?done=' + q.ref);
});
/** The private page with the charges for what the visitor chose. Anyone with the address can read it; nothing else is on it. */
r.get('/offers/proposal/:token', async (req, res) => {
  const q = await db.one('SELECT * FROM offer_requests WHERE token = $1', [t(req.params.token, 80)]);
  if (!q) throw O.err(404, 'That page was not found.');
  const offers = await db.many('SELECT o.* FROM offer_request_items i JOIN offers o ON o.code = i.offer_code WHERE i.request_id = $1 ORDER BY o.sort', [q.id]);
  const picked = new Set((await db.many('SELECT service_id FROM offer_request_items WHERE request_id = $1 AND service_id IS NOT NULL', [q.id])).map((x) => x.service_id));
  const services = (await PV.catalogue()).filter((s) => picked.has(s.id));
  res.set('X-Robots-Tag', 'noindex');
  const sprints = {};
  for (const [track, code] of Object.entries(O.SPRINT_FOR)) sprints[track] = await O.byCode(code);
  res.render('public/offer-proposal', { title: 'Your charges', q, offers, services, sprints, PV, O });
});

// ═══ The founder's page ═══
r.get('/my/engagements', requirePerson, async (req, res) => {
  const list = await db.many(`SELECT e.*, o.name AS offer_name FROM engagements e JOIN offers o ON o.code = e.offer_code WHERE e.person_id = $1 AND e.status <> 'cancelled' ORDER BY e.created_at DESC`, [req.person.id]);
  res.render('my/engagements', { title: 'Your ScaleGate work', list, O });
});
r.get('/my/engagements/:ref', requirePerson, async (req, res) => {
  const e = await O.byRef(req.params.ref);
  if (!e || e.person_id !== req.person.id || e.status === 'cancelled') throw O.err(404, 'That page was not found.');
  const d = await O.detail(e);
  // Founders do not see staff notes or which meetings fell short, only what counts.
  d.meetings = d.meetings.filter(O.qualified);
  res.render('my/engagement', { title: e.offer_name, e, d, O });
});

// ═══ Staff: requests ═══
r.get('/staff/requests', requireStaff(...STAFF), async (req, res) => {
  res.render('staff/requests', { title: 'Call requests', list: await db.many(`SELECT * FROM offer_requests ORDER BY (status IN ('new','reviewing')) DESC, created_at DESC`), O });
});
r.get('/staff/requests/:ref', requireStaff(...STAFF), async (req, res) => {
  const q = await db.one('SELECT * FROM offer_requests WHERE ref = $1', [req.params.ref.toUpperCase()]);
  if (!q) throw O.err(404, 'Not found.');
  res.render('staff/request', { title: q.ref, q, offers: (await O.list()).filter((o) => o.kind !== 'sprint'), engagements: await db.many('SELECT ref, offer_code, status FROM engagements WHERE request_id = $1', [q.id]), O,
    chosen: await db.many(`SELECT o.name AS label, 'Europe' AS place FROM offer_request_items i JOIN offers o ON o.code = i.offer_code WHERE i.request_id = $1 UNION ALL SELECT s.title, s.country FROM offer_request_items i JOIN services s ON s.id = i.service_id WHERE i.request_id = $1`, [q.id]), proposalUrl: `${config.baseUrl}/offers/proposal/${q.token}`, error: req.query.e || null });
});
r.post('/staff/requests/:ref/review', requireStaff(...STAFF), async (req, res) => {
  const status = ['reviewing', 'declined', 'closed'].includes(req.body.status) ? req.body.status : 'reviewing';
  const q = await db.one(`UPDATE offer_requests SET status = $2, fit_note = $3, updated_at = now() WHERE ref = $1 RETURNING *`, [req.params.ref.toUpperCase(), status, t(req.body.fit_note, 3000) || null]);
  if (!q) throw O.err(404, 'Not found.');
  await audit(req.person.id, null, 'offer.request.' + status, { ref: q.ref });
  res.redirect(`/staff/requests/${q.ref}`);
});
r.post('/staff/requests/:ref/scope', requireStaff(...STAFF), async (req, res) => {
  const q = await db.one('SELECT * FROM offer_requests WHERE ref = $1', [req.params.ref.toUpperCase()]);
  if (!q) throw O.err(404, 'Not found.');
  const b = req.body || {};
  try {
    const person = await auth.personFor(q.email, q.name);
    const e = await O.create({ person, offerCode: b.offer_code, withVisa: bool(b.with_visa), withRoute: bool(b.with_route), withSprint: bool(b.with_sprint), request: q, company: q.company, startedOn: b.started_on, termMonths: b.term_months, monthlyFee: O.num(b.monthly_fee), termsNote: t(b.terms_note, 2000) || null, actor: req.person });
    await db.query(`UPDATE offer_requests SET status = 'scoped', person_id = $2, updated_at = now() WHERE id = $1`, [q.id, person.id]);
    await audit(req.person.id, null, 'engagement.scoped', { ref: e.ref, request: q.ref });
    res.redirect(`/staff/engagements/${e.ref}`);
  } catch (e) { guard(res, `/staff/requests/${q.ref}`, e); }
});

// ═══ Staff: engagements ═══
r.get('/staff/engagements', requireStaff(...ALL_STAFF), async (req, res) => {
  const list = await db.many(`SELECT e.*, o.name AS offer_name, o.track, p.name AS person_name FROM engagements e JOIN offers o ON o.code = e.offer_code JOIN people p ON p.id = e.person_id
    ORDER BY (e.status IN ('active','sprint')) DESC, e.created_at DESC`);
  res.render('staff/engagements', { title: 'Engagements', list, O });
});
async function load(req) { const e = await O.byRef(req.params.ref); if (!e) throw O.err(404, 'Not found.'); return e; }
const home = (e) => `/staff/engagements/${e.ref}`;

r.get('/staff/engagements/:ref', requireStaff(...ALL_STAFF), async (req, res) => {
  const e = await load(req);
  const d = await O.detail(e);
  res.render('staff/engagement', { title: e.ref, e, d, O, canRun: STAFF.includes(req.staff), error: req.query.e || null, projectSetup: e.track === 'grant' || O.isMarket(e.track) ? await O.projectSetupFor(e) : 0 });
});
r.post('/staff/engagements/:ref/terms', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req); const b = req.body || {};
  const status = Object.keys(O.STATUS).includes(b.status) ? b.status : e.status;
  const started = O.day(b.started_on) || (e.started_on ? e.started_on : null);
  await db.query(`UPDATE engagements SET status = $2, started_on = $3, term_months = $4, monthly_fee = $5, terms_note = $6, updated_at = now() WHERE id = $1`,
    [e.id, status, started, O.num(b.term_months), O.num(b.monthly_fee), t(b.terms_note, 2000) || null]);
  await audit(req.person.id, null, 'engagement.terms', { ref: e.ref, status });
  if (status !== e.status && status === 'active') await mail.send({ to: e.person_email, subject: `Your ScaleGate work has started (${e.ref})`, lines: [`Dear ${e.person_name},`, 'Your agreed work with ScaleGate is now under way. You can follow the documents, buyer meetings and grant files on VentureOS.'], link: { label: 'Open your page', url: `${config.baseUrl}/my/engagements/${e.ref}` } });
  res.redirect(home(e));
});
r.post('/staff/engagements/:ref/items/:id', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req);
  await db.query(`UPDATE engagement_items SET done_at = CASE WHEN $3 THEN COALESCE(done_at, now()) ELSE NULL END, note = $4 WHERE id = $1 AND engagement_id = $2`, [req.params.id, e.id, bool(req.body.done), t(req.body.note, 500) || null]);
  res.redirect(home(e));
});
r.post('/staff/engagements/:ref/meetings', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req); const b = req.body || {};
  const mins = parseInt(b.minutes, 10);
  if (!(O.isMarket(e.track) && e.offer_kind === 'package')) return guard(res, home(e), O.err(400, 'Buyer meetings belong to the market entry packages.'));
  if (!t(b.buyer, 200) || !O.day(b.held_on) || !(mins > 0)) return guard(res, home(e), O.err(400, 'Give the buyer, the date and the length of the call in minutes.'));
  await db.query(`INSERT INTO engagement_meetings (engagement_id, held_on, buyer, buyer_kind, contact, minutes, decision_maker, fits_profile, founder_present, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [e.id, b.held_on, t(b.buyer, 200), ['buyer', 'distributor', 'importer', 'other'].includes(b.buyer_kind) ? b.buyer_kind : 'buyer', t(b.contact, 200) || null, mins, bool(b.decision_maker), b.fits_profile !== 'no', b.founder_present !== 'no', t(b.note, 1000) || null, req.person.id]);
  res.redirect(home(e));
});
r.post('/staff/engagements/:ref/meetings/:id/delete', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req);
  await db.query('DELETE FROM engagement_meetings WHERE id = $1 AND engagement_id = $2', [req.params.id, e.id]);
  res.redirect(home(e));
});
r.post('/staff/engagements/:ref/deals', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req); const b = req.body || {};
  const rev = O.num(b.first_year_revenue);
  if (!(O.isMarket(e.track) && e.offer_kind === 'package')) return guard(res, home(e), O.err(400, 'Revenue-share deals belong to the market entry packages.'));
  if (!t(b.buyer, 200) || rev === null || rev < 0) return guard(res, home(e), O.err(400, 'Give the buyer and the first-year revenue.'));
  await db.query(`INSERT INTO engagement_deals (engagement_id, buyer, signed_on, first_year_revenue, brought_by_scalegate, note) VALUES ($1,$2,$3,$4,$5,$6)`, [e.id, t(b.buyer, 200), O.day(b.signed_on), rev, b.brought !== 'no', t(b.note, 500) || null]);
  res.redirect(home(e));
});
r.post('/staff/engagements/:ref/grants', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req);
  try { await O.addGrantFile(e, req.body || {}); res.redirect(home(e)); } catch (x) { guard(res, home(e), x); }
});
r.post('/staff/engagements/:ref/grants/:id', requireStaff(...STAFF), async (req, res) => {
  const e = await load(req); const b = req.body || {};
  const f = await db.one('SELECT * FROM grant_files WHERE id = $1 AND engagement_id = $2', [req.params.id, e.id]);
  if (!f) throw O.err(404, 'Not found.');
  const step = O.GRANT_STEPS.some((s) => s[0] === b.step) ? b.step : f.step;
  const decision = ['pending', 'go', 'no_go'].includes(b.decision) ? b.decision : f.decision;
  let status = Object.keys(O.FILE_STATUS).includes(b.status) ? b.status : f.status;
  if (decision === 'no_go' && status === 'pipeline') status = 'withdrawn';
  if (['write', 'structure', 'submit', 'follow_up'].includes(step) && decision === 'pending') return guard(res, home(e), O.err(400, 'Record a go before work moves past the scan. The scan ends in a clear go or no-go.'));
  if (status === 'awarded' && !(O.num(b.amount_awarded) > 0)) return guard(res, home(e), O.err(400, 'Record the amount awarded.'));
  await db.query(`UPDATE grant_files SET step = $3, decision = $4, status = $5, amount_requested = COALESCE($6, amount_requested), amount_awarded = $7, award_type = $8, attributable = $9, funds_received_on = $10,
      setup_signature_invoiced_on = $11, setup_pack_invoiced_on = $12, note = $13, updated_at = now() WHERE id = $1 AND engagement_id = $2`,
  [f.id, e.id, step, decision, status, O.num(b.amount_requested), O.num(b.amount_awarded), ['cash', 'tax_credit', 'in_kind'].includes(b.award_type) ? b.award_type : f.award_type, b.attributable !== 'no', O.day(b.funds_received_on),
    O.day(b.setup_signature_invoiced_on), O.day(b.setup_pack_invoiced_on), t(b.note, 1000) || null]);
  await audit(req.person.id, null, 'grant.file.update', { ref: e.ref, file: f.id, step, decision, status });
  res.redirect(home(e));
});

// ═══ Staff: the price list ═══
r.get('/staff/offers', requireStaff(...ALL_STAFF), async (req, res) => {
  res.render('staff/offers', { title: 'Offers and prices', list: await db.many('SELECT * FROM offers ORDER BY sort'), O, isAdmin: req.staff === 'admin', saved: req.query.saved || null, error: req.query.e || null });
});
r.post('/staff/offers/:code', requireStaff('admin'), async (req, res) => {
  const o = await O.byCode(req.params.code);
  if (!o) throw O.err(404, 'Not found.');
  const b = req.body || {};
  const price = O.num(b.price), pct = O.num(b.success_pct), cap = O.num(b.success_cap), setup = O.num(b.setup_fee);
  if ([price, pct, cap, setup].some((x) => x !== null && x < 0) || (pct !== null && pct > 100)) return back(res, '/staff/offers', O.err(400, 'Prices and fees cannot be negative, and a percentage cannot be over 100.'));
  await db.query('UPDATE offers SET price = $2, setup_fee = COALESCE($3, setup_fee), success_pct = $4, success_cap = $5, meetings_min = $6, meetings_max = $7, active = $8, updated_at = now() WHERE code = $1',
    [o.code, price, setup, pct, cap, O.num(b.meetings_min), O.num(b.meetings_max), b.active !== 'no']);
  await audit(req.person.id, null, 'offer.updated', { code: o.code, price, pct, cap });
  res.redirect('/staff/offers?saved=' + o.code);
});

module.exports = r;
