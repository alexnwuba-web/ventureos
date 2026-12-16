'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, request } = require('./helpers');
const O = require('../src/domain/offers');

let app, admin, founder;
before(async () => {
  await reset(); app = createApp();
  admin = await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  founder = await signIn(app, 'hans@founder.example', 'Hans Founder');
});
after(end);

const book = (over = {}) => ({ name: 'Hans Founder', email: 'hans@founder.example', company: 'Hans Foods GmbH', country: 'Germany', stage: 'Selling steadily', priority: 'Sell our oat drinks to Nigerian retailers', consent: 'on', ...over });

test('the price list has the Nigeria tracks, in euro for foreign businesses and naira for Nigerian companies', async () => {
  const rows = await db.many(`SELECT code, track, kind, currency, price FROM offers WHERE track LIKE 'nigeria%' ORDER BY sort`);
  assert.deepEqual(rows.map((r) => r.code), ['ng_in_sprint', 'ng_in_launch', 'ng_in_growth', 'ng_in_scale', 'ng_setup', 'ng_home_sprint', 'ng_home_start', 'ng_home_grow', 'ng_home_scale']);
  assert.ok(rows.filter((r) => r.track === 'nigeria_in').every((r) => r.currency === 'EUR'));
  assert.ok(rows.filter((r) => r.track === 'nigeria_home').every((r) => r.currency === 'NGN'));
  assert.equal(O.money(750000, 'NGN', (n) => n.toLocaleString('en-US')), '₦750,000');
  assert.equal(O.money(1490, 'EUR', (n) => n.toLocaleString('en-US')), '€1,490');
});

test('the public page describes the Nigeria services and shows no charges', async () => {
  const r = await request(app).get('/offers').expect(200);
  for (const s of ['Into Nigeria', 'Nigeria Market Entry Sprint', 'Nigeria Launch', 'Nigeria Growth', 'Nigeria Scale', 'The Nigeria Set-up route', 'Growing in Nigeria', 'Nigeria Growth Sprint', 'Home Start', 'Home Grow', 'Home Scale', 'NAFDAC', 'Corporate Affairs Commission']) assert.ok(r.text.includes(s), s);
  for (const s of ['€', '₦', '350,000', '450,000', '750,000', '1,250,000', '990', '1,490', '2,490', '650', 'success fee', 'Success fee']) assert.ok(!r.text.includes(s), 'should not show ' + s);
  // the Europe packages are not mixed with the Nigeria ones
  assert.equal((r.text.match(/Most chosen/g) || []).length, 3);
});

let proposal;
test('the interest form offers the Nigeria services; the private page shows the right currency for each track and nothing else', async () => {
  const form = (await request(app).get('/offers/book').expect(200)).text;
  assert.match(form, /Going into Europe/); assert.match(form, /Into Nigeria/); assert.match(form, /Growing in Nigeria/);
  assert.doesNotMatch(form, /[€₦]/);
  const r = await request(app).post('/offers/book').type('form').send(book({ offer: ['ng_in_growth', 'ng_setup', 'ng_home_grow'] })).expect(302);
  proposal = r.headers.location;
  const q = await db.one('SELECT * FROM offer_requests');
  assert.equal(q.track, 'not_sure'); // Nigeria for foreign businesses and Nigeria for Nigerian companies are different tracks
  const page = (await request(app).get(proposal).expect(200)).text;
  for (const s of ['Into Nigeria', 'Growing in Nigeria', 'Nigeria Growth', '€1,490', 'from €650', 'Nigeria Market Entry Sprint', '€750 once', 'Home Grow', '₦750,000', 'Nigeria Growth Sprint', '₦350,000 once', 'funding application', 'licensed in Nigeria']) assert.ok(page.includes(s), s);
  for (const s of ['Zero to Gate', 'Gate to Scale', 'The Startup Visa route', 'Home Start', 'Nigeria Scale', 'EU Market Entry Sprint']) assert.ok(!page.includes(s), 'should not list ' + s);
  const one = await request(app).post('/offers/book').type('form').send(book({ email: 'two@founder.example', offer: ['ng_in_launch', 'ng_setup'] })).expect(302);
  assert.equal((await db.one('SELECT track FROM offer_requests WHERE email = $1', ['two@founder.example'])).track, 'nigeria_in');
  assert.ok(one.headers.location.startsWith('/offers/proposal/'));
});

let ref;
test('staff scope a Nigeria package with its sprint and the Set-up route; the terms and checklists follow the track', async () => {
  const q = await db.one(`SELECT ref FROM offer_requests WHERE email = 'hans@founder.example'`);
  const r = await admin.post(`/staff/requests/${q.ref}/scope`).type('form').send({ offer_code: 'ng_in_growth', with_sprint: 'on', with_route: 'on', started_on: '2026-02-02' }).expect(302);
  ref = /engagements\/(EN-\d\d-\d{4})/.exec(r.headers.location)[1];
  const e = await db.one('SELECT * FROM engagements WHERE ref = $1', [ref]);
  assert.equal(e.currency, 'EUR'); assert.equal(e.status, 'sprint'); assert.equal(e.with_route, 'ng_setup');
  assert.equal(Number(e.sprint_fee), 750); assert.equal(Number(e.monthly_fee), 1490 + 650);
  assert.equal(e.meetings_min, 2); assert.equal(e.meetings_max, 4); assert.equal(Number(e.success_pct), 10);
  const items = await db.many('SELECT group_key, label FROM engagement_items WHERE engagement_id = $1', [e.id]);
  assert.equal(items.filter((i) => i.group_key === 'sprint').length, 4);
  assert.ok(items.filter((i) => i.group_key === 'sprint').every((i) => /Nigerian|Nigeria|Naira/.test(i.label)));
  assert.equal(items.filter((i) => i.group_key === 'route').length, O.NG_SETUP_ITEMS.length);
  assert.equal(items.filter((i) => i.group_key === 'visa').length, 0);
  const page = (await admin.get(`/staff/engagements/${ref}`).expect(200)).text;
  assert.match(page, /Nigeria Growth \+ Nigeria Set-up route/); assert.match(page, /Nigeria Set-up route/); assert.match(page, /Log a buyer meeting/); assert.match(page, /€750 in month 1/);
});

test('meetings and the guarantee work for a Nigeria package; the founder sees only the ones that count', async () => {
  const post = (b) => admin.post(`/staff/engagements/${ref}/meetings`).type('form').send(b).expect(302);
  await post({ buyer: 'Lagos Retail Ltd', buyer_kind: 'distributor', held_on: '2026-02-10', minutes: '45', decision_maker: 'on', fits_profile: 'yes', founder_present: 'yes' });
  await post({ buyer: 'Short Call Ltd', held_on: '2026-02-11', minutes: '10', decision_maker: 'on', fits_profile: 'yes', founder_present: 'yes' });
  const e = await O.byRef(ref); const d = await O.detail(e);
  assert.equal(d.stats.qualified, 1); assert.equal(d.stats.min, 2);
  const mine = (await founder.get(`/my/engagements/${ref}`).expect(200)).text;
  assert.match(mine, /Lagos Retail Ltd/); assert.doesNotMatch(mine, /Short Call Ltd/);
  assert.match(mine, /Nigeria Set-up route/); assert.match(mine, /€2,140 a month/);
  await admin.post(`/staff/engagements/${ref}/deals`).type('form').send({ buyer: 'Lagos Retail Ltd', first_year_revenue: '40000', brought: 'yes' }).expect(302);
  assert.equal((await O.detail(await O.byRef(ref))).fees.deals, 4000);
});

test('a Nigerian company at home is priced in naira, with its own sprint, meetings and funding files', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'hans@founder.example'`);
  const c = await O.create({ person: p, offerCode: 'ng_home_grow', withSprint: true, startedOn: '2026-03-02', company: 'Kano Foods Ltd' });
  const e = await O.byRef(c.ref);
  assert.equal(e.currency, 'NGN'); assert.equal(Number(e.sprint_fee), 350000); assert.equal(Number(e.monthly_fee), 750000); assert.equal(e.meetings_min, 2);
  const items = await db.many(`SELECT label FROM engagement_items WHERE engagement_id = $1 AND group_key = 'sprint'`, [e.id]);
  assert.equal(items.length, 4); assert.ok(items.some((i) => /Compliance checklist/.test(i.label)));
  const f = await O.addGrantFile(e, { name: 'Development funder call' });
  assert.equal(Number(f.fee_pct), 10); assert.equal(f.fee_cap, null);
  assert.equal(O.successFee({ ...f, status: 'awarded', amount_awarded: 20000000, funds_received_on: '2026-09-01' }).fee, 2000000);
  const page = (await admin.get(`/staff/engagements/${c.ref}`).expect(200)).text;
  assert.match(page, /₦350,000 in month 1/); assert.match(page, /Monthly fee \(NGN\)/); assert.doesNotMatch(page, /€/);
  const mine = (await founder.get(`/my/engagements/${c.ref}`).expect(200)).text;
  assert.match(mine, /₦750,000 a month/); assert.doesNotMatch(mine, /€/);
});

test('the Set-up route on its own has its checklist and no meetings, deals or funding files', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'hans@founder.example'`);
  const c = await O.create({ person: p, offerCode: 'ng_setup', startedOn: '2026-04-01' });
  const e = await O.byRef(c.ref); const d = await O.detail(e);
  assert.equal(d.stats, null); assert.equal(d.items.filter((i) => i.group_key === 'route').length, O.NG_SETUP_ITEMS.length);
  const page = (await admin.get(`/staff/engagements/${c.ref}`).expect(200)).text;
  assert.doesNotMatch(page, /Log a buyer meeting/); assert.doesNotMatch(page, /Add a grant file/);
  const r = await admin.post(`/staff/engagements/${c.ref}/meetings`).type('form').send({ buyer: 'X', held_on: '2026-04-02', minutes: '45' }).expect(302);
  assert.match(r.headers.location, /Buyer%20meetings%20belong/);
  const done = await db.one(`SELECT id FROM engagement_items WHERE engagement_id = $1 AND group_key = 'route' ORDER BY sort LIMIT 1`, [e.id]);
  await admin.post(`/staff/engagements/${c.ref}/items/${done.id}`).type('form').send({ done: 'on', note: 'CAC certificate received' }).expect(302);
  assert.match((await founder.get(`/my/engagements/${c.ref}`).expect(200)).text, /CAC certificate received|Done/);
});

test('the route and the sprints go only with the packages they belong to', async () => {
  const p = await db.one(`SELECT * FROM people WHERE email = 'hans@founder.example'`);
  await assert.rejects(O.create({ person: p, offerCode: 'ng_home_grow', withRoute: true }), /Nigeria Set-up route can be combined only/);
  await assert.rejects(O.create({ person: p, offerCode: 'eu_gate_to_scale', withRoute: true }), /Nigeria Set-up route can be combined only/);
  await assert.rejects(O.create({ person: p, offerCode: 'ng_in_growth', withVisa: true }), /Startup Visa route can be combined only/);
  await assert.rejects(O.create({ person: p, offerCode: 'ng_setup', withSprint: true }), /sprint belongs/);
  await assert.rejects(O.create({ person: p, offerCode: 'ng_in_sprint' }), /Choose a package/);
  await assert.rejects(O.create({ person: p, offerCode: 'ng_home_sprint' }), /Choose a package/);
  // the Europe sprint still belongs to the Europe packages only, and uses its own checklist
  const eu = await O.create({ person: p, offerCode: 'eu_gate_to_scale', withSprint: true });
  assert.ok((await db.many(`SELECT label FROM engagement_items WHERE engagement_id = $1 AND group_key = 'sprint'`, [eu.id])).some((i) => /EU buyer list/.test(i.label)));
});

test('administrators can change Nigeria prices; engagements keep the terms they were scoped with', async () => {
  await admin.post('/staff/offers/ng_home_grow').type('form').send({ price: '800000', success_pct: '10', meetings_min: '2', meetings_max: '4', active: 'yes' }).expect(302);
  assert.equal(Number((await db.one(`SELECT price FROM offers WHERE code = 'ng_home_grow'`)).price), 800000);
  assert.equal(Number((await db.one(`SELECT monthly_fee FROM engagements WHERE offer_code = 'ng_home_grow' LIMIT 1`)).monthly_fee), 750000);
  assert.match((await admin.get('/staff/offers').expect(200)).text, /Nigeria: growing at home/);
});
