'use strict';
/* The concierge: a visitor's visit plan (client), VentureOS control of it (staff), and the partner location's side. */
const express = require('express');
const { db } = require('../db');
const { requirePerson, requireStaff } = require('../auth');
const V = require('../domain/visits');
const P = require('../domain/portal');

const r = express.Router();
const STAFF = ['admin', 'officer'];

async function locationsOf(person) { return db.many('SELECT l.* FROM location_users u JOIN locations l ON l.id = u.location_id WHERE u.person_id = $1 AND l.active', [person.id]); }
async function ownVisit(req) {
  const v = await V.byRef(req.params.ref);
  if (!v || v.person_id !== req.person.id) throw V.err(404, 'That visit was not found.');
  return v;
}
async function render(res, view, v, extra = {}) {
  res.render(view, { title: `Visit ${v.ref}`, v, items: await V.itemsOf(v.id), log: await V.logOf(v.id), V, P, ...extra });
}
async function item(req) {
  const it = await db.one('SELECT * FROM visit_items WHERE id = $1 AND visit_id = (SELECT id FROM visits WHERE ref = $2)', [req.params.id, String(req.params.ref).toUpperCase()]);
  if (!it) throw V.err(404, 'That item was not found.');
  return it;
}

// ── The visitor ──
r.get('/my/visits', requirePerson, async (req, res) => {
  const list = await db.many(`SELECT v.*, l.name AS location_name FROM visits v JOIN locations l ON l.id = v.location_id WHERE v.person_id = $1 ORDER BY v.arrive_on DESC`, [req.person.id]);
  res.render('my/visits', { title: 'Your visits', list, V });
});
r.get('/my/visits/new', requirePerson, async (req, res) => {
  res.render('my/visit-new', { title: 'Plan a visit', locations: await db.many('SELECT * FROM locations WHERE active ORDER BY name'), V, error: null, b: {} });
});
r.post('/my/visits', requirePerson, async (req, res) => {
  try { const v = await V.create(req.person, req.body || {}); res.redirect(`/my/visits/${v.ref}`); } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.status(e.status).render('my/visit-new', { title: 'Plan a visit', locations: await db.many('SELECT * FROM locations WHERE active ORDER BY name'), V, error: e.message, b: req.body || {} });
  }
});
r.get('/my/visits/:ref', requirePerson, async (req, res) => { const v = await ownVisit(req); await render(res, 'my/visit', v, { error: req.query.e || null }); });
r.post('/my/visits/:ref/items', requirePerson, async (req, res) => {
  const v = await ownVisit(req);
  if (!['space', 'meeting'].includes(req.body.kind)) throw V.err(400, 'You can ask for a space or a meeting. VentureOS arranges partner appointments and legal sessions.');
  try { await V.addItem(v, req.person, req.body); res.redirect(`/my/visits/${v.ref}`); } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.redirect(`/my/visits/${v.ref}?e=${encodeURIComponent(e.message)}`);
  }
});
r.post('/my/visits/:ref/send', requirePerson, async (req, res) => { const v = await ownVisit(req); await V.submit(v, req.person); res.redirect(`/my/visits/${v.ref}`); });
r.post('/my/visits/:ref/cancel', requirePerson, async (req, res) => { const v = await ownVisit(req); await V.cancelVisit(v, req.person); res.redirect(`/my/visits/${v.ref}`); });
r.post('/my/visits/:ref/items/:id/cancel', requirePerson, async (req, res) => {
  const v = await ownVisit(req); const it = await item(req);
  await V.move(it, 'cancelled', req.person, { isOwner: true }, req.body.note);
  res.redirect(`/my/visits/${v.ref}`);
});

// ── VentureOS staff ──
r.get('/staff/visits', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const list = await db.many(`SELECT v.*, l.name AS location_name, p.name AS person_name, p.email AS person_email,
      (SELECT count(*) FROM visit_items i WHERE i.visit_id = v.id AND i.status = 'requested')::int AS open
    FROM visits v JOIN locations l ON l.id = v.location_id JOIN people p ON p.id = v.person_id WHERE v.status <> 'draft'
    ORDER BY (v.status IN ('requested')) DESC, v.arrive_on`);
  res.render('staff/visits', { title: 'Visits', list, V, isAdmin: req.staff === 'admin', locations: await db.many('SELECT * FROM locations WHERE active ORDER BY name'), staffAt: await db.many('SELECT u.location_id, p.email, p.name FROM location_users u JOIN people p ON p.id = u.person_id') });
});
r.get('/staff/visits/:ref', requireStaff(...STAFF, 'committee'), async (req, res) => {
  const v = await V.byRef(req.params.ref);
  if (!v) throw V.err(404, 'That visit was not found.');
  await render(res, 'staff/visit', v, { canRun: STAFF.includes(req.staff), error: req.query.e || null });
});
r.post('/staff/visits/:ref/items', requireStaff(...STAFF), async (req, res) => {
  const v = await V.byRef(req.params.ref);
  if (!v) throw V.err(404, 'That visit was not found.');
  try { await V.addItem(v, req.person, req.body, { arranged: true }); res.redirect(`/staff/visits/${v.ref}`); } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.redirect(`/staff/visits/${v.ref}?e=${encodeURIComponent(e.message)}`);
  }
});
r.post('/staff/visits/:ref/items/:id', requireStaff(...STAFF), async (req, res) => {
  const it = await item(req);
  try { await V.move(it, req.body.to, req.person, { isStaff: true }, req.body.note); res.redirect(`/staff/visits/${String(req.params.ref).toUpperCase()}`); } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.redirect(`/staff/visits/${String(req.params.ref).toUpperCase()}?e=${encodeURIComponent(e.message)}`);
  }
});
r.post('/staff/locations/:id/users', requireStaff('admin'), async (req, res) => {
  const auth = require('../auth');
  if (!auth.validEmail(req.body.email)) throw V.err(400, 'Give a valid email address.');
  const p = await auth.personFor(auth.normEmail(req.body.email), String(req.body.name || '').trim() || null);
  await db.query('INSERT INTO location_users (location_id, person_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.id, p.id]);
  res.redirect('/staff/visits');
});

// ── The partner location ──
async function locationUser(req, res, next) {
  const locs = await locationsOf(req.person);
  if (!locs.length) return res.status(403).render('public/message', { title: 'Not allowed', message: 'You are not set up as a partner location user.', back: '/' });
  req.locations = locs; next();
}
r.get('/location', requirePerson, locationUser, async (req, res) => {
  const ids = req.locations.map((l) => l.id);
  const list = await db.many(`SELECT v.*, p.name AS person_name, p.email AS person_email, l.name AS location_name FROM visits v JOIN people p ON p.id = v.person_id JOIN locations l ON l.id = v.location_id
    WHERE v.location_id = ANY($1) AND v.status NOT IN ('draft','cancelled','completed') ORDER BY v.arrive_on`, [ids]);
  res.render('location/home', { title: req.locations.map((l) => l.name).join(', '), list, locations: req.locations, V });
});
r.get('/location/visits/:ref', requirePerson, locationUser, async (req, res) => {
  const v = await V.byRef(req.params.ref);
  if (!v || !req.locations.some((l) => l.id === v.location_id)) throw V.err(404, 'That visit was not found.');
  const all = await V.itemsOf(v.id);
  res.render('location/visit', { title: `Visit ${v.ref}`, v, items: all, V, P, error: req.query.e || null });
});
r.post('/location/visits/:ref/items/:id', requirePerson, locationUser, async (req, res) => {
  const v = await V.byRef(req.params.ref);
  if (!v || !req.locations.some((l) => l.id === v.location_id)) throw V.err(404, 'That visit was not found.');
  const it = await item(req);
  try { await V.move(it, req.body.to, req.person, { isLocation: true }, req.body.note); res.redirect(`/location/visits/${v.ref}`); } catch (e) {
    if (!e.status || e.status >= 500) throw e;
    res.redirect(`/location/visits/${v.ref}?e=${encodeURIComponent(e.message)}`);
  }
});

module.exports = r;
