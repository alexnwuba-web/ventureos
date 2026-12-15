'use strict';
/* Providers register and submit credentials; ScaleGate reviews them and manages the catalogue; clients browse the services. */
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { requirePerson, requireStaff } = require('../auth');
const { upload, keep, discard } = require('../lib/upload');
const { audit } = require('../lib/audit');
const mail = require('../lib/mail');
const PV = require('../domain/providers');

const r = express.Router();
const STAFF = ['admin', 'officer'];
const t = (v, n) => String(v ?? '').trim().slice(0, n);

// Whether this person is a provider shows a link in the menu.
r.use(async (req, res, next) => {
  res.locals.isProvider = false;
  if (req.person) { try { res.locals.isProvider = !!(await PV.byPerson(req.person.id)); } catch { /* menu only */ } }
  next();
});

// ── The public catalogue ──
r.get('/services', async (req, res) => {
  const country = PV.COUNTRIES.includes(req.query.country) ? req.query.country : '';
  const services = await PV.catalogue(country);
  res.render('public/services', { title: 'Services for setting up in Africa', services, country, PV });
});

// ── Providers ──
r.get('/provide', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  if (!p) return res.render('provide/apply', { title: 'Register as a provider', PV, error: null, b: {} });
  const credentials = await PV.credentialsOf(p.id);
  const approved = await PV.approvedCountries(p);
  const services = (await db.many(`SELECT * FROM services WHERE status = 'active' AND review = 'approved' ORDER BY country, sort, title`))
    .filter((s) => approved[s.country] && PV.kindMayOffer(p.kind, s.category));
  const offers = await db.many('SELECT * FROM provider_offers WHERE provider_id = $1', [p.id]);
  const proposed = await db.many(`SELECT * FROM services WHERE proposed_by = $1 ORDER BY created_at DESC`, [p.id]);
  res.render('provide/home', { title: 'Your provider account', p, credentials, approved, services, offers: Object.fromEntries(offers.map((o) => [o.service_id, o])), proposed, PV, fees: await PV.platformFees(), notice: req.query.n || null, error: req.query.e || null });
});

r.post('/provide', requirePerson, async (req, res) => {
  try {
    const p = await PV.apply(req.person, req.body || {});
    for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) {
      await mail.send({ to: a.email, subject: `Provider registration: ${p.org_name}`, lines: [`${p.org_name} (${PV.KINDS[p.kind]}) has registered as a provider. Review its credentials before approving it.`],
        link: { label: 'Open providers', url: `${config.baseUrl}/staff/providers/${p.id}` } });
    }
    await audit(req.person.id, null, 'provider.applied', { ref: p.ref });
    res.redirect('/provide?n=applied');
  } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.status(e.status).render('provide/apply', { title: 'Register as a provider', PV, error: e.message, b: req.body || {} });
  }
});

r.post('/provide/credentials', requirePerson, upload.single('file'), async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  const back = (q) => res.redirect(`/provide?${q}`);
  if (!p) { discard(req.file); return back('e=' + encodeURIComponent('Register first.')); }
  const b = req.body || {};
  if (!req.file) return back('e=' + encodeURIComponent('Choose the file to upload.'));
  if (!PV.COUNTRIES.includes(b.country) || !PV.CRED_KINDS[b.kind]) { discard(req.file); return back('e=' + encodeURIComponent('Choose the country and the kind of document.')); }
  const expires = /^\d{4}-\d{2}-\d{2}$/.test(b.expires_on || '') ? b.expires_on : null;
  if (['licence', 'registration', 'insurance'].includes(b.kind) && !expires) { discard(req.file); return back('e=' + encodeURIComponent('Give the date the licence, registration or insurance expires.')); }
  const stored = keep(req.file, `credentials/${p.id}`);
  await db.query(`INSERT INTO provider_credentials (provider_id, country, kind, reg_number, regulator, expires_on, filename, stored_name, mime, size) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [p.id, b.country, b.kind, t(b.reg_number, 120) || null, t(b.regulator, 160) || null, expires, req.file.originalname.slice(0, 200), stored, req.file.mimetype, req.file.size]);
  await audit(req.person.id, null, 'provider.credential', { ref: p.ref, country: b.country, kind: b.kind });
  back('n=credential');
});

async function sendCredential(req, res, cred) {
  const file = path.join(config.uploadsDir, 'credentials', cred.provider_id, cred.stored_name);
  if (!fs.existsSync(file)) throw PV.err(404, 'The file is missing from storage.');
  res.set('Content-Type', cred.mime || 'application/octet-stream');
  res.set('Content-Disposition', `${/pdf|image/.test(cred.mime || '') ? 'inline' : 'attachment'}; filename="${cred.filename.replace(/[^\w.\- ]/g, '_')}"`);
  res.sendFile(file);
}
r.get('/provide/credentials/:id/file', requirePerson, async (req, res) => {
  const cred = await db.one('SELECT c.* FROM provider_credentials c JOIN providers p ON p.id = c.provider_id WHERE c.id = $1 AND p.person_id = $2', [req.params.id, req.person.id]);
  if (!cred) throw PV.err(404, 'That document was not found.');
  await sendCredential(req, res, cred);
});
r.post('/provide/credentials/:id/withdraw', requirePerson, async (req, res) => {
  await db.query(`UPDATE provider_credentials c SET status = 'withdrawn' FROM providers p WHERE c.provider_id = p.id AND p.person_id = $2 AND c.id = $1`, [req.params.id, req.person.id]);
  res.redirect('/provide');
});

r.post('/provide/offers', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  const bad = (m) => res.redirect('/provide?e=' + encodeURIComponent(m));
  if (!p) return bad('Register first.');
  const s = await db.one(`SELECT * FROM services WHERE id = $1 AND status = 'active' AND review = 'approved'`, [req.body.service_id]);
  if (!s) return bad('That service was not found.');
  const why = await PV.whyNot(p, s);
  if (why) return bad(why);
  const free = req.body.free === 'on';
  const fee = Number(String(req.body.fee || '').replace(/[,\s]/g, ''));
  if (!free && !(fee > 0)) return bad('Give your fee, or tick that you give it at no charge.');
  const currency = PV.CURRENCIES.includes(req.body.currency) ? req.body.currency : 'NGN';
  await db.query(`INSERT INTO provider_offers (provider_id, service_id, fee, currency, free, note, active) VALUES ($1,$2,$3,$4,$5,$6,true)
    ON CONFLICT (provider_id, service_id) DO UPDATE SET fee = EXCLUDED.fee, currency = EXCLUDED.currency, free = EXCLUDED.free, note = EXCLUDED.note, active = true, updated_at = now()`,
  [p.id, s.id, free ? 0 : fee, currency, free, t(req.body.note, 500) || null]);
  await audit(req.person.id, null, 'provider.offer', { ref: p.ref, service: s.title, country: s.country });
  res.redirect('/provide?n=offer');
});
r.post('/provide/offers/:serviceId/remove', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  if (p) await db.query('UPDATE provider_offers SET active = false, updated_at = now() WHERE provider_id = $1 AND service_id = $2', [p.id, req.params.serviceId]);
  res.redirect('/provide');
});

// A provider proposes an extra service; ScaleGate approves it before clients see it.
r.post('/provide/services', requirePerson, async (req, res) => {
  const p = await PV.byPerson(req.person.id);
  const bad = (m) => res.redirect('/provide?e=' + encodeURIComponent(m));
  if (!p || p.status !== 'approved') return bad('Your registration has not been approved yet.');
  const b = req.body || {};
  const category = PV.CATEGORIES[b.category] ? b.category : 'other';
  if (!PV.kindMayOffer(p.kind, category)) return bad('Your kind of provider cannot offer that category.');
  const approved = await PV.approvedCountries(p);
  if (!approved[b.country]) return bad(`Your credentials for ${b.country || 'that country'} are not approved.`);
  const fee = Number(String(b.fee || '').replace(/[,\s]/g, ''));
  if (!t(b.title, 160) || !(fee > 0)) return bad('Give the service a title and your fee.');
  const s = await db.one(`INSERT INTO services (category, country, title, description, deliverable, source, proposed_by, review, status) VALUES ($1,$2,$3,$4,$5,'provider',$6,'pending','active') RETURNING *`,
    [category, b.country, t(b.title, 160), t(b.description, 2000) || null, t(b.deliverable, 500) || null, p.id]);
  await db.query(`INSERT INTO provider_offers (provider_id, service_id, fee, currency) VALUES ($1,$2,$3,$4)`, [p.id, s.id, fee, PV.CURRENCIES.includes(b.currency) ? b.currency : 'NGN']);
  for (const a of await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)) {
    await mail.send({ to: a.email, subject: `Proposed service: ${s.title}`, lines: [`${p.org_name} proposes a service in ${s.country}: ${s.title}. Approve it for the catalogue, or decline it.`], link: { label: 'Open the catalogue', url: `${config.baseUrl}/staff/catalogue` } });
  }
  res.redirect('/provide?n=proposed');
});

// ── Staff: providers ──
r.get('/staff/providers', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const list = await db.many(`SELECT p.*, pe.email,
      (SELECT count(*) FROM provider_credentials c WHERE c.provider_id = p.id AND c.status = 'submitted')::int AS waiting,
      (SELECT count(*) FROM provider_credentials c WHERE c.provider_id = p.id AND c.status = 'approved' AND (c.expires_on IS NULL OR c.expires_on >= current_date))::int AS valid
    FROM providers p JOIN people pe ON pe.id = p.person_id ORDER BY (p.status = 'applied') DESC, p.created_at DESC`);
  res.render('staff/providers', { title: 'Providers', list, PV });
});
r.get('/staff/providers/:id', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const p = await PV.get(req.params.id);
  if (!p) throw PV.err(404, 'That provider was not found.');
  res.render('staff/provider', { title: p.org_name, p, credentials: await PV.credentialsOf(p.id), approved: await PV.approvedCountries(p), PV, canRun: STAFF.includes(req.staff),
    offers: await db.many(`SELECT o.*, s.title, s.country, s.category FROM provider_offers o JOIN services s ON s.id = o.service_id WHERE o.provider_id = $1 ORDER BY s.country, s.title`, [p.id]) });
});
r.post('/staff/providers/:id/status', requireStaff(...STAFF), async (req, res) => {
  const p = await PV.get(req.params.id);
  if (!p) throw PV.err(404, 'That provider was not found.');
  const to = ['approved', 'suspended', 'rejected', 'applied'].includes(req.body.to) ? req.body.to : null;
  if (!to) throw PV.err(400, 'Unknown status.');
  await db.query('UPDATE providers SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now() WHERE id = $1', [p.id, to, req.person.id]);
  await audit(req.person.id, null, 'provider.status', { ref: p.ref, to });
  if (to === 'approved' || to === 'rejected') {
    await mail.send({ to: p.email, replyTo: mail.officer(req.person), subject: to === 'approved' ? 'Your VentureOS provider registration is approved' : 'Your VentureOS provider registration',
      lines: [`Dear ${p.contact_name || p.org_name},`, to === 'approved' ? 'Your registration is approved. Credentials are approved country by country; once one is approved you can add your fees for the services in that country.' : 'We are not able to approve your registration at this time.'],
      link: { label: 'Open your provider account', url: `${config.baseUrl}/provide` } });
  }
  res.redirect(`/staff/providers/${p.id}`);
});
r.post('/staff/providers/:id/credentials/:cid', requireStaff(...STAFF), async (req, res) => {
  const to = ['approved', 'rejected'].includes(req.body.to) ? req.body.to : null;
  if (!to) throw PV.err(400, 'Choose approve or reject.');
  const c = await db.one('SELECT * FROM provider_credentials WHERE id = $1 AND provider_id = $2', [req.params.cid, req.params.id]);
  if (!c) throw PV.err(404, 'That document was not found.');
  if (to === 'rejected' && !t(req.body.note, 1000)) throw PV.err(400, 'Say why the document is returned.');
  await db.query('UPDATE provider_credentials SET status = $2, note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1', [c.id, to, t(req.body.note, 1000) || null, req.person.id]);
  await audit(req.person.id, null, 'provider.credential.' + to, { provider: req.params.id, country: c.country, kind: c.kind });
  res.redirect(`/staff/providers/${req.params.id}`);
});
r.get('/staff/providers/:id/credentials/:cid/file', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const c = await db.one('SELECT * FROM provider_credentials WHERE id = $1 AND provider_id = $2', [req.params.cid, req.params.id]);
  if (!c) throw PV.err(404, 'That document was not found.');
  await audit(req.person.id, null, 'provider.credential.opened', { provider: req.params.id, id: c.id });
  await sendCredential(req, res, c);
});

// ── Staff: the catalogue ──
r.get('/staff/catalogue', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const country = PV.COUNTRIES.includes(req.query.country) ? req.query.country : '';
  const services = await db.many(`SELECT s.*, p.org_name AS proposer,
      (SELECT count(*) FROM provider_offers o WHERE o.service_id = s.id AND o.active)::int AS offers FROM services s LEFT JOIN providers p ON p.id = s.proposed_by
    ${country ? 'WHERE s.country = $1' : ''} ORDER BY (s.review = 'pending') DESC, s.country, s.sort, s.title`, country ? [country] : []);
  res.render('staff/catalogue', { title: 'Service catalogue', services, country, PV, fees: await PV.platformFees(), canRun: STAFF.includes(req.staff), isAdmin: req.staff === 'admin' });
});
r.post('/staff/catalogue/services', requireStaff(...STAFF), async (req, res) => {
  const b = req.body || {};
  if (!PV.CATEGORIES[b.category] || !PV.COUNTRIES.includes(b.country) || !t(b.title, 160)) throw PV.err(400, 'Choose the category and the country and give the service a title.');
  await db.query(`INSERT INTO services (category, country, title, description, deliverable) VALUES ($1,$2,$3,$4,$5)`, [b.category, b.country, t(b.title, 160), t(b.description, 2000) || null, t(b.deliverable, 500) || null]);
  res.redirect(`/staff/catalogue?country=${encodeURIComponent(b.country)}`);
});
r.post('/staff/catalogue/services/:id', requireStaff(...STAFF), async (req, res) => {
  const a = req.body.action;
  const map = { approve: ["review = 'approved'"], reject: ["review = 'rejected'", "status = 'retired'"], retire: ["status = 'retired'"], activate: ["status = 'active'"] };
  if (!map[a]) throw PV.err(400, 'Unknown action.');
  await db.query(`UPDATE services SET ${map[a].join(', ')} WHERE id = $1`, [req.params.id]);
  await audit(req.person.id, null, 'catalogue.' + a, { id: req.params.id });
  res.redirect('/staff/catalogue');
});
r.post('/staff/catalogue/fees', requireStaff('admin'), async (req, res) => {
  const fees = {};
  for (const k of Object.keys(PV.CATEGORIES)) { const v = Number(req.body[`fee_${k}`]); if (Number.isFinite(v) && v > 0 && v <= 100) fees[k] = v; }
  await db.query(`INSERT INTO settings (key, value) VALUES ('platform_fee', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(fees)]);
  await audit(req.person.id, null, 'catalogue.fees', fees);
  res.redirect('/staff/catalogue');
});

module.exports = r;
