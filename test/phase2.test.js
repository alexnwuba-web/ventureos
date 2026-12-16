'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, mail, request } = require('./helpers');

let app, admin, lawyer, visitor, lamora;
const when = (days, hh = '10:00') => { const d = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10); return { d, t: `${d}T${hh}` }; };
before(async () => {
  await reset(); app = createApp();
  admin = await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  lawyer = await signIn(app, 'ada@lawfirm.ng', 'Ada Okafor');
  visitor = await signIn(app, 'marie@fromages.example', 'Marie Dupont');
  lamora = await signIn(app, 'desk@lamora.test', 'Lamora Desk');
});
after(end);

test('the catalogue is public, says ScaleGate gives no legal advice, and covers the five countries', async () => {
  const r = await request(app).get('/services').expect(200);
  assert.match(r.text, /does not give legal or investment advice/);
  const c = await request(app).get('/services?country=Cameroon').expect(200);
  assert.match(c.text, /Cameroon/);
});

test('a provider registers, uploads a licence, and only sees services after ScaleGate approves it', async () => {
  await lawyer.post('/provide').type('form').send({ kind: 'law_firm', org_name: 'Okafor & Co', languages: ['en'], terms: 'on' }).expect(302);
  const p = await db.one('SELECT * FROM providers');
  assert.match(p.ref, /^PV-\d\d-0001$/); assert.equal(p.status, 'applied');
  assert.ok(mail.outbox.some((m) => m.to === 'admin@scalegate.test' && /Provider registration/.test(m.subject)));
  // a licence needs its expiry date
  await lawyer.post('/provide/credentials').field('country', 'Nigeria').field('kind', 'licence').attach('file', Buffer.from('%PDF-1.4 licence'), 'licence.pdf').expect(302).expect('Location', /e=/);
  await lawyer.post('/provide/credentials').field('country', 'Nigeria').field('kind', 'licence').field('reg_number', 'SCN 123').field('expires_on', when(300).d).attach('file', Buffer.from('%PDF-1.4 licence'), 'licence.pdf').expect(302).expect('Location', /n=credential/);
  const cred = await db.one('SELECT * FROM provider_credentials');
  assert.equal(cred.status, 'submitted');
  // not yet offering legal advice
  const svc = await db.one(`SELECT * FROM services WHERE country = 'Nigeria' AND category = 'legal_advice' LIMIT 1`);
  let r = await lawyer.post('/provide/offers').type('form').send({ service_id: svc.id, fee: '150000' }).expect(302);
  assert.match(r.headers.location, /e=/);
  assert.equal((await db.many('SELECT * FROM provider_offers')).length, 0);
  // the lawyer cannot open the staff pages
  await lawyer.get('/staff/providers').expect(403);
  // staff review
  await admin.post(`/staff/providers/${p.id}/status`).type('form').send({ to: 'approved' }).expect(302);
  await admin.post(`/staff/providers/${p.id}/credentials/${cred.id}`).type('form').send({ to: 'rejected' }).expect(400);
  await admin.post(`/staff/providers/${p.id}/credentials/${cred.id}`).type('form').send({ to: 'approved' }).expect(302);
  await admin.get(`/staff/providers/${p.id}/credentials/${cred.id}/file`).expect(200);
  r = await lawyer.post('/provide/offers').type('form').send({ service_id: svc.id, fee: '150000', currency: 'NGN' }).expect(302);
  assert.match(r.headers.location, /n=offer/);
  assert.equal((await db.many('SELECT * FROM provider_offers WHERE active')).length, 1);
  // Ghana has no approved credential
  const gh = await db.one(`SELECT * FROM services WHERE country = 'Ghana' AND category = 'legal_advice' LIMIT 1`);
  r = await lawyer.post('/provide/offers').type('form').send({ service_id: gh.id, fee: '1000' }).expect(302);
  assert.match(r.headers.location, /e=/);
});

test('clients see one price with the platform fee included; an expired licence hides the offer', async () => {
  await admin.post('/staff/catalogue/fees').type('form').send({ fee_legal_advice: '10' }).expect(302);
  assert.doesNotMatch((await request(app).get('/services?country=Nigeria').expect(200)).text, /165,000/); // charges are not on the public list
  const svc = await db.one(`SELECT id FROM services WHERE country = 'Nigeria' AND category = 'legal_advice' AND review = 'approved' LIMIT 1`);
  const ask = await request(app).post('/offers/book').type('form').send({ name: 'Visitor', email: 'visitor@example.com', priority: 'Set up in Nigeria', consent: 'on', service: svc.id }).expect(302);
  let r = await request(app).get(ask.headers.location).expect(200);
  assert.match(r.text, /165,000/);
  await db.query(`UPDATE provider_credentials SET expires_on = current_date - 1`);
  r = await request(app).get(ask.headers.location).expect(200);
  assert.doesNotMatch(r.text, /165,000/);
  await db.query(`UPDATE provider_credentials SET expires_on = current_date + 100`);
});

test('a provider can propose a service; it stays hidden until ScaleGate approves it', async () => {
  const p = await db.one('SELECT * FROM providers');
  await lawyer.post('/provide/services').type('form').send({ country: 'Nigeria', category: 'legal_advice', title: 'Shareholder agreement review', fee: '80000' }).expect(302);
  const s = await db.one(`SELECT * FROM services WHERE proposed_by = $1`, [p.id]);
  assert.equal(s.review, 'pending');
  assert.doesNotMatch((await request(app).get('/services?country=Nigeria')).text, /Shareholder agreement review/);
  await admin.post(`/staff/catalogue/services/${s.id}`).type('form').send({ action: 'approve' }).expect(302);
  assert.match((await request(app).get('/services?country=Nigeria')).text, /Shareholder agreement review/);
  // an accountant cannot offer legal advice
  assert.equal(require('../src/domain/providers').kindMayOffer('accounting', 'legal_advice'), false);
});

test('the visit plan: request, partner location confirms, VentureOS arranges and controls meetings, all recorded', async () => {
  const a = when(10), b = when(14);
  await request(app).get('/my/visits').expect(302);
  await visitor.post('/my/visits').type('form').send({ location_id: (await db.one('SELECT id FROM locations')).id, arrive_on: a.d, depart_on: b.d, guests: '2', rooms: '1', meal_plan: 'half_board', purpose: 'Market entry' }).expect(302);
  const v = await db.one('SELECT * FROM visits');
  assert.match(v.ref, /^VP-\d\d-0001$/); assert.equal(v.status, 'draft');
  await visitor.post('/my/visits').type('form').send({ location_id: v.location_id, arrive_on: b.d, depart_on: a.d }).expect(400);
  await visitor.post(`/my/visits/${v.ref}/items`).type('form').send({ kind: 'space', space: 'meeting_room', starts_at: `${a.d}T14:00`, ends_at: `${a.d}T16:00` }).expect(302);
  await visitor.post(`/my/visits/${v.ref}/items`).type('form').send({ kind: 'legal_session', title: 'x', starts_at: `${a.d}T14:00` }).expect(400);
  await visitor.post(`/my/visits/${v.ref}/send`).expect(302);
  assert.equal((await db.one('SELECT status FROM visits')).status, 'requested');
  // another person cannot see it
  await lawyer.get(`/my/visits/${v.ref}`).expect(404);
  // a person who is not set up as a location user cannot use the location side
  await lamora.get('/location').expect(403);
  await admin.post(`/staff/locations/${v.location_id}/users`).type('form').send({ email: 'desk@lamora.test', name: 'Lamora Desk' }).expect(302);
  await lamora.get('/location').expect(200);
  const stay = await db.one(`SELECT * FROM visit_items WHERE kind = 'stay'`);
  const space = await db.one(`SELECT * FROM visit_items WHERE kind = 'space'`);
  await lamora.post(`/location/visits/${v.ref}/items/${stay.id}`).type('form').send({ to: 'confirmed' }).expect(302);
  await lamora.post(`/location/visits/${v.ref}/items/${space.id}`).type('form').send({ to: 'declined' }).expect(302).expect('Location', /e=/);   // note needed
  await lamora.post(`/location/visits/${v.ref}/items/${space.id}`).type('form').send({ to: 'confirmed' }).expect(302);
  assert.equal((await db.one('SELECT status FROM visits')).status, 'confirmed');
  // VentureOS arranges a legal session and a meeting; the location cannot touch them
  await admin.post(`/staff/visits/${v.ref}/items`).type('form').send({ kind: 'legal_session', title: 'Company setup with Okafor & Co', starts_at: `${a.d}T10:00` }).expect(302);
  const legal = await db.one(`SELECT * FROM visit_items WHERE kind = 'legal_session'`);
  assert.equal(legal.status, 'confirmed');
  await lamora.post(`/location/visits/${v.ref}/items/${legal.id}`).type('form').send({ to: 'cancelled' }).expect(302).expect('Location', /e=/);
  // the visitor asks for a meeting; VentureOS redirects it with a reason
  await visitor.post(`/my/visits/${v.ref}/items`).type('form').send({ kind: 'meeting', title: 'Meet the Minister', starts_at: `${a.d}T09:00` }).expect(302);
  assert.equal((await db.one('SELECT status FROM visits')).status, 'requested');
  const mtg = await db.one(`SELECT * FROM visit_items WHERE kind = 'meeting'`);
  await admin.post(`/staff/visits/${v.ref}/items/${mtg.id}`).type('form').send({ to: 'redirected' }).expect(302).expect('Location', /e=/);
  await admin.post(`/staff/visits/${v.ref}/items/${mtg.id}`).type('form').send({ to: 'redirected', note: 'Better with the ministry desk officer; we will set that up.' }).expect(302);
  assert.ok(mail.outbox.some((m) => m.to === 'marie@fromages.example' && /redirected/.test(m.subject)));
  assert.equal((await db.one('SELECT status FROM visits')).status, 'confirmed');
  // arrival and departure are tracked
  await lamora.post(`/location/visits/${v.ref}/items/${stay.id}`).type('form').send({ to: 'arrived' }).expect(302);
  assert.equal((await db.one('SELECT status FROM visits')).status, 'in_progress');
  await lamora.post(`/location/visits/${v.ref}/items/${stay.id}`).type('form').send({ to: 'departed' }).expect(302);
  assert.equal((await db.one('SELECT status FROM visits')).status, 'completed');
  const log = await db.many('SELECT action FROM visit_log ORDER BY id');
  for (const k of ['visit.created', 'visit.requested', 'item.confirmed', 'item.arranged', 'item.redirected', 'item.arrived', 'item.departed', 'visit.completed']) assert.ok(log.some((l) => l.action === k), k);
  assert.match((await visitor.get(`/my/visits/${v.ref}`).expect(200)).text, /Meet the Minister/);
  await admin.get(`/staff/visits/${v.ref}`).expect(200);
  await admin.get('/staff/visits').expect(200);
});
