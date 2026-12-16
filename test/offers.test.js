'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, mail, request } = require('./helpers');
const O = require('../src/domain/offers');

let app, admin, founder, other;
before(async () => {
  await reset(); app = createApp();
  admin = await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  founder = await signIn(app, 'ada@founder.example', 'Ada Founder');
  other = await signIn(app, 'bola@founder.example', 'Bola Other');
});
after(end);

const book = (over = {}) => ({ name: 'Ada Founder', email: 'ada@founder.example', company: 'Ada Foods', country: 'Nigeria', stage: 'Selling steadily', priority: 'Sell cassava flour to European importers', consent: 'on', ...over });

test('the public Europe page describes the services and shows no charges', async () => {
  const r = await request(app).get('/offers').expect(200);
  for (const s of ['Market Entry Sprint', 'Zero to Gate', 'Gate to Scale', 'Startup Visa route', 'Grant Scout', 'Grant Lead', 'Our guarantee', 'Tell us what you need']) assert.ok(r.text.includes(s), s);
  for (const s of ['€', '990', '1,490', '2,490', '650', 'success fee', 'Success fee']) assert.ok(!r.text.includes(s), 'should not show ' + s);
  assert.doesNotMatch((await request(app).get('/').expect(200)).text, /€\s?\d/);
  assert.doesNotMatch((await request(app).get('/services').expect(200)).text, /From \d|No charge/);
});

let proposal;
test('the interest form takes chosen services, then shows a private page with only their charges', async () => {
  const svc = await db.many(`SELECT id, country, category FROM services WHERE country = 'Ghana' AND category IN ('company_setup','product_registration')`);
  const form = (await request(app).get('/offers/book').expect(200)).text;
  assert.match(form, /Going into Europe/); assert.match(form, /Setting up in Africa/); assert.match(form, /Cameroon/); assert.doesNotMatch(form, /€/);
  assert.match((await request(app).post('/offers/book').type('form').send(book({ consent: undefined }))).text, /agree that we may contact you/);
  assert.equal((await request(app).post('/offers/book').type('form').send(book({ website: 'spam' }))).status, 400);
  const r = await request(app).post('/offers/book').type('form').send(book({ offer: ['eu_gate_to_scale', 'grant_lead'], service: [svc[0].id, svc[1].id, 'not-a-real-id'] })).expect(302);
  assert.match(r.headers.location, /^\/offers\/proposal\/[0-9a-f]{64}$/);
  proposal = r.headers.location;
  const q = await db.one('SELECT * FROM offer_requests');
  assert.match(q.ref, /^OR-\d\d-0001$/); assert.equal(q.status, 'new'); assert.equal(q.track, 'not_sure'); assert.equal(q.offer_code, 'eu_gate_to_scale');
  assert.equal((await db.one('SELECT count(*)::int n FROM offer_request_items')).n, 4);
  const page = await request(app).get(proposal).expect(200);
  for (const s of ['Gate to Scale', '€1,490', 'Grant Lead', '€1,000', 'cap', '20,000', 'Ghana', 'Company registration', 'Product registration', 'Quote on request']) assert.ok(page.text.includes(s), s);
  for (const s of ['Zero to Gate', 'Grant Scout', 'Nigeria', 'Cameroon']) assert.ok(!page.text.includes(s), 'should not list ' + s);
  assert.match(page.headers['x-robots-tag'], /noindex/);
  assert.ok(mail.outbox.some((m) => m.to === 'ada@founder.example' && /We have your request/.test(m.subject) && m.text.includes(proposal)));
  assert.ok(mail.outbox.some((m) => m.to === 'admin@scalegate.test' && /Request OR-/.test(m.subject)));
  assert.equal((await request(app).get('/offers/proposal/' + 'a'.repeat(64))).status, 404);
  assert.equal((await founder.get('/staff/requests')).status, 403);
  assert.match((await admin.get('/staff/requests/' + q.ref)).text, /Product registration/);
});

test('an African service with an approved partner offer shows its price with the platform fee; no choice means no charges page', async () => {
  const prov = await db.one(`INSERT INTO people (email, name) VALUES ('law@gh.example','Law Firm') RETURNING id`);
  const p = await db.one(`INSERT INTO providers (ref, person_id, kind, org_name, languages, status, terms_at) VALUES ('PV-26-0001',$1,'accounting','Accra Setup Ltd','{en}','approved', now()) RETURNING id`, [prov.id]);
  await db.query(`INSERT INTO provider_credentials (provider_id, country, kind, filename, stored_name, status) VALUES ($1,'Ghana','registration','r.pdf','r.pdf','approved')`, [p.id]);
  const s = await db.one(`SELECT id FROM services WHERE country = 'Ghana' AND category = 'accounting'`);
  await db.query(`INSERT INTO provider_offers (provider_id, service_id, fee, currency, active) VALUES ($1,$2,1000,'GHS',true)`, [p.id, s.id]);
  const r = await request(app).post('/offers/book').type('form').send(book({ email: 'kofi@example.gh', service: s.id, offer: undefined })).expect(302);
  const page = (await request(app).get(r.headers.location)).text;
  assert.match(page, /from GHS 1,000/); assert.match(page, /1 partner/);
  const none = await request(app).post('/offers/book').type('form').send(book({ email: 'none@example.gh', offer: undefined })).expect(302);
  assert.match(none.headers.location, /\/offers\/book\?done=OR-/);
});

let ref;
test('staff scope a request into an engagement that copies the price list, with the sprint and visa checklists', async () => {
  const q = await db.one(`SELECT ref FROM offer_requests ORDER BY created_at LIMIT 1`);
  const r = await admin.post(`/staff/requests/${q.ref}/scope`).type('form').send({ offer_code: 'eu_gate_to_scale', with_sprint: 'on', with_visa: 'on', started_on: '2026-01-05', monthly_fee: '2000', terms_note: 'Combined price agreed in a call' }).expect(302);
  ref = /engagements\/(EN-\d\d-\d{4})/.exec(r.headers.location)[1];
  const e = await db.one('SELECT * FROM engagements WHERE ref = $1', [ref]);
  assert.equal(e.status, 'sprint'); assert.equal(Number(e.sprint_fee), 750); assert.equal(Number(e.monthly_fee), 2000);
  assert.equal(e.meetings_min, 2); assert.equal(e.meetings_max, 4); assert.equal(Number(e.success_pct), 10); assert.equal(e.with_visa, true);
  assert.equal((await db.one(`SELECT count(*)::int n FROM engagement_items WHERE engagement_id = $1 AND group_key = 'sprint'`, [e.id])).n, 4);
  assert.ok((await db.one(`SELECT count(*)::int n FROM engagement_items WHERE engagement_id = $1 AND group_key = 'visa'`, [e.id])).n >= 5);
  assert.equal((await db.one(`SELECT status FROM offer_requests WHERE ref = $1`, [q.ref])).status, 'scoped');
  // a later price change does not touch the signed terms
  await admin.post('/staff/offers/eu_gate_to_scale').type('form').send({ price: '1600', success_pct: '12', meetings_min: '3', meetings_max: '5', active: 'yes' }).expect(302);
  const again = await db.one('SELECT * FROM engagements WHERE ref = $1', [ref]);
  assert.equal(again.meetings_min, 2); assert.equal(Number(again.success_pct), 10);
});

test('the Startup Visa route cannot be added to a grant tier, and the sprint belongs to packages only', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'ada@founder.example'`);
  await assert.rejects(O.create({ person: p, offerCode: 'grant_lead', withVisa: true }), /combined only with a market entry package/);
  await assert.rejects(O.create({ person: p, offerCode: 'grant_lead', withSprint: true }), /sprint belongs/);
  await assert.rejects(O.create({ person: p, offerCode: 'eu_sprint' }), /Choose a package/);
});

test('a meeting counts only when it is 30+ minutes, with a decision maker, a profile fit and the founder in it', () => {
  const ok = { minutes: 30, decision_maker: true, fits_profile: true, founder_present: true };
  assert.equal(O.qualified(ok), true);
  assert.equal(O.qualified({ ...ok, minutes: 29 }), false);
  assert.equal(O.qualified({ ...ok, decision_maker: false }), false);
  assert.equal(O.qualified({ ...ok, fits_profile: false }), false);
  assert.equal(O.qualified({ ...ok, founder_present: false }), false);
  assert.deepEqual(O.whyNot({ ...ok, minutes: 10, decision_maker: false }), ['under 30 minutes', 'no decision maker']);
});

test('the guarantee: a month that falls short is owed, and surplus elsewhere counts', async () => {
  const e = { started_on: '2026-01-05', term_months: 6, meetings_min: 2, meetings_max: 4 };
  const q = (d) => ({ held_on: d, minutes: 45, decision_maker: true, fits_profile: true, founder_present: true });
  const now = new Date('2026-03-10T09:00:00Z'); // January and February have fully passed
  assert.equal(O.meetingStats(e, [q('2026-01-10'), q('2026-02-10')], now).owed, 2);                 // 2 of 4 delivered
  assert.equal(O.meetingStats(e, [q('2026-01-10'), q('2026-01-12'), q('2026-01-20'), q('2026-02-02')], now).owed, 0); // surplus in January covers February
  const s = O.meetingStats(e, [q('2026-03-01'), { ...q('2026-03-02'), minutes: 20 }], now);
  assert.equal(s.thisMonth, 1); assert.equal(s.total, 2); assert.equal(s.owed, 3); // 4 due for Jan and Feb, 1 delivered
});

test('staff log meetings; the founder sees only the ones that count, and never another founder\'s page', async () => {
  const post = (b) => admin.post(`/staff/engagements/${ref}/meetings`).type('form').send(b).expect(302);
  await post({ buyer: 'Bio Importers GmbH', buyer_kind: 'importer', held_on: '2026-01-12', minutes: '40', decision_maker: 'on', fits_profile: 'yes', founder_present: 'yes' });
  await post({ buyer: 'Quick Call BV', held_on: '2026-01-13', minutes: '10', decision_maker: 'on', fits_profile: 'yes', founder_present: 'yes' });
  const staff = await admin.get(`/staff/engagements/${ref}`).expect(200);
  assert.match(staff.text, /Qualified/); assert.match(staff.text, /under 30 minutes/);
  await admin.post(`/staff/engagements/${ref}/terms`).type('form').send({ status: 'active', term_months: '6', monthly_fee: '2000', terms_note: 'x' }).expect(302);
  assert.ok(mail.outbox.some((m) => m.to === 'ada@founder.example' && /has started/.test(m.subject)));
  const mine = await founder.get(`/my/engagements/${ref}`).expect(200);
  assert.match(mine.text, /Bio Importers GmbH/); assert.doesNotMatch(mine.text, /Quick Call BV/);
  assert.equal((await other.get(`/my/engagements/${ref}`)).status, 404);
  assert.match((await founder.get('/my/engagements')).text, /Gate to Scale/);
});

test('shared success on deals ScaleGate brings is 10% of first-year revenue', async () => {
  await admin.post(`/staff/engagements/${ref}/deals`).type('form').send({ buyer: 'Bio Importers GmbH', first_year_revenue: '80000', brought: 'yes' }).expect(302);
  await admin.post(`/staff/engagements/${ref}/deals`).type('form').send({ buyer: 'Own customer', first_year_revenue: '50000', brought: 'no' }).expect(302);
  const e = await O.byRef(ref); const d = await O.detail(e);
  assert.equal(d.fees.deals, 8000);
});

test('grant files: go/no-go first, the fee follows the tier, caps limit the fee and not the grant', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'ada@founder.example'`);
  const cw = await O.create({ person: p, offerCode: 'grant_cowrite' });
  const f = await O.addGrantFile(await O.byRef(cw.ref), { name: 'RVO call' });
  assert.equal(Number(f.fee_pct), 15); assert.equal(Number(f.fee_cap), 15000);
  const upd = (id, b) => admin.post(`/staff/engagements/${cw.ref}/grants/${id}`).type('form').send(b);
  assert.match((await upd(f.id, { step: 'write', decision: 'pending' })).headers.location, /go%20before|Record%20a%20go/);
  await upd(f.id, { step: 'write', decision: 'go', status: 'awarded', amount_awarded: '200000', award_type: 'cash' }).expect(302);
  let row = await db.one('SELECT * FROM grant_files WHERE id = $1', [f.id]);
  assert.deepEqual([O.successFee(row).fee, O.successFee(row).capped, O.successFee(row).due], [15000, true, false]); // 15% of 200,000 = 30,000, capped
  await upd(f.id, { step: 'follow_up', decision: 'go', status: 'awarded', amount_awarded: '40000', award_type: 'cash', funds_received_on: '2026-05-01' }).expect(302);
  row = await db.one('SELECT * FROM grant_files WHERE id = $1', [f.id]);
  assert.deepEqual([O.successFee(row).fee, O.successFee(row).due], [6000, true]);
  assert.equal(O.successFee({ ...row, award_type: 'tax_credit' }).fee, 0);
  assert.equal(O.successFee({ ...row, attributable: false }).fee, 0);
  // an award needs an amount
  assert.match((await upd(f.id, { step: 'follow_up', decision: 'go', status: 'awarded' })).headers.location, /amount/);
});

test('Grant Scout is mapping only; Co-Write cannot lead a large file; Lead keeps 2 live applications', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'bola@founder.example'`);
  const sc = await O.create({ person: p, offerCode: 'grant_scout' });
  const f = await O.addGrantFile(await O.byRef(sc.ref), { name: 'Map only' });
  assert.equal(f.fee_pct, null); assert.equal(O.successFee({ ...f, status: 'awarded', amount_awarded: 100000 }).fee, 0);
  await assert.rejects(O.addGrantFile(await O.byRef(sc.ref), { name: 'Big', kind: 'project' }), /mapping only/);
  const cw = await O.create({ person: p, offerCode: 'grant_cowrite' });
  await assert.rejects(O.addGrantFile(await O.byRef(cw.ref), { name: 'Big', kind: 'project' }), /Co-Write/);
  const ld = await O.create({ person: p, offerCode: 'grant_lead', termMonths: 6 });
  for (const n of ['A', 'B', 'C']) { const g = await O.addGrantFile(await O.byRef(ld.ref), { name: n }); await db.query(`UPDATE grant_files SET decision = 'go' WHERE id = $1`, [g.id]); }
  const d = await O.detail(await O.byRef(ld.ref));
  assert.equal(d.live, 3);
  assert.match((await admin.get(`/staff/engagements/${ld.ref}`)).text, /3 live applications; this tier covers up to 2/);
});

test('a Grant Lead of 6+ months includes one Grant Project with no setup; a short Lead or a second project pays the setup; the project fee is 4% capped at 40,000', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'bola@founder.example'`);
  const six = await O.byRef((await O.create({ person: p, offerCode: 'grant_lead', termMonths: 6 })).ref);
  const proj = await O.addGrantFile(six, { name: 'Horizon call', kind: 'project' });
  assert.equal(Number(proj.setup_fee), 0); assert.equal(Number(proj.fee_pct), 4); assert.equal(Number(proj.fee_cap), 40000);
  assert.equal(Number((await O.addGrantFile(six, { name: 'EIC call', kind: 'project' })).setup_fee), 5000);
  const short = await O.byRef((await O.create({ person: p, offerCode: 'grant_lead', termMonths: 3 })).ref);
  assert.equal(Number((await O.addGrantFile(short, { name: 'Horizon', kind: 'project' })).setup_fee), 5000);
  const alone = await O.byRef((await O.create({ person: p, offerCode: 'grant_project' })).ref);
  assert.equal(Number((await O.addGrantFile(alone, { name: 'EIC', kind: 'project' })).setup_fee), 5000);
  await assert.rejects(O.addGrantFile(alone, { name: 'More', kind: 'application' }), /one named large file/);
  assert.equal(O.successFee({ ...proj, status: 'awarded', amount_awarded: 5000000, funds_received_on: '2026-06-01' }).fee, 40000); // 4% = 200,000, capped
});

test('only an administrator changes prices, and bad values are refused', async () => {
  assert.equal((await founder.post('/staff/offers/grant_scout').type('form').send({ price: '1' })).status, 403);
  const r = await admin.post('/staff/offers/grant_scout').type('form').send({ price: '-5', active: 'yes' }).expect(302);
  assert.match(r.headers.location, /negative/);
  await admin.post('/staff/offers/grant_scout').type('form').send({ price: '300', active: 'yes' }).expect(302);
  assert.equal(Number((await db.one(`SELECT price FROM offers WHERE code = 'grant_scout'`)).price), 300);
  assert.match((await request(app).get('/offers/proposal/' + (await db.one('SELECT token FROM offer_requests ORDER BY created_at LIMIT 1')).token)).text, /€300|€1,000/);
});
