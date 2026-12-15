'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, mail, request } = require('./helpers');

let app, admin, committee, lawyer, client, other;
const pdf = Buffer.from('%PDF-1.4 x');
const future = () => new Date(Date.now() + 300 * 864e5).toISOString().slice(0, 10);
before(async () => {
  await reset(); app = createApp();
  admin = await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  committee = await signIn(app, 'com@scalegate.test', 'Com Member');
  await db.query(`UPDATE people SET staff_role = 'committee', staff_active = true WHERE email = 'com@scalegate.test'`);
  lawyer = await signIn(app, 'ada@lawfirm.ng', 'Ada Okafor');
  client = await signIn(app, 'marie@fromages.example', 'Marie Dupont');
  other = await signIn(app, 'jean@biz.example', 'Jean Biz');
  // an approved lawyer with a licence for Nigeria, offering company registration and legal advice
  await lawyer.post('/provide').type('form').send({ kind: 'law_firm', org_name: 'Okafor & Co', languages: ['en'], terms: 'on' }).expect(302);
  const p = await db.one('SELECT * FROM providers');
  await lawyer.post('/provide/credentials').field('country', 'Nigeria').field('kind', 'licence').field('expires_on', future()).attach('file', pdf, 'l.pdf').expect(302);
  await admin.post(`/staff/providers/${p.id}/status`).type('form').send({ to: 'approved' }).expect(302);
  await admin.post(`/staff/providers/${p.id}/credentials/${(await db.one('SELECT id FROM provider_credentials')).id}`).type('form').send({ to: 'approved' }).expect(302);
  const svc = await db.one(`SELECT * FROM services WHERE country = 'Nigeria' AND category = 'company_setup' LIMIT 1`);
  await lawyer.post('/provide/offers').type('form').send({ service_id: svc.id, fee: '100000' }).expect(302);
});
after(end);

test('a brief is gated by six clearance steps, each by the right role, then released with quotes', async () => {
  await client.post('/my/briefs').type('form').send({ country: 'Nigeria', summary: 'We need to register a company and a food product.' }).expect(302);
  const b = await db.one('SELECT * FROM briefs');
  assert.match(b.ref, /^SB-\d\d-0001$/);
  await client.post(`/my/briefs/${b.ref}/send`).type('form').send({}).expect(302).expect('Location', /e=/);   // no services yet
  const svc = await db.one(`SELECT id FROM services WHERE country = 'Nigeria' AND category = 'company_setup' LIMIT 1`);
  await client.post(`/my/briefs/${b.ref}/items`).type('form').send({ service_id: svc.id }).expect(302);
  await other.get(`/my/briefs/${b.ref}`).expect(404);
  await client.post(`/my/briefs/${b.ref}/send`).type('form').send({}).expect(302);
  assert.equal((await db.one('SELECT status FROM briefs')).status, 'in_clearance');
  assert.equal((await db.many('SELECT * FROM clearance_steps')).length, 6);
  // the client cannot clear it; the committee cannot do step 1
  await client.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(403);
  await committee.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302).expect('Location', /e=/);
  for (let i = 0; i < 3; i++) await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302);
  await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302).expect('Location', /e=/);   // step 4 is the committee's
  await committee.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302);
  await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302);
  assert.equal((await db.one('SELECT status FROM briefs')).status, 'cleared');
  assert.equal((await db.many('SELECT * FROM brief_quotes')).length, 0);
  await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'approved' }).expect(302);
  assert.equal((await db.one('SELECT status FROM briefs')).status, 'released');
  const q = await db.one('SELECT * FROM brief_quotes');
  assert.equal(Number(q.price), 100000);
  await other.post(`/my/briefs/${b.ref}/quotes/${q.id}/accept`).type('form').send({}).expect(404);
  await client.post(`/my/briefs/${b.ref}/quotes/${q.id}/accept`).type('form').send({}).expect(302);
  assert.equal((await db.one('SELECT status FROM brief_quotes')).status, 'accepted');
  assert.ok(mail.outbox.some((m) => m.to === 'ada@lawfirm.ng' && /has chosen you/.test(m.subject)));
});

test('a rejected step stops the brief and tells the client why', async () => {
  await client.post('/my/briefs').type('form').send({ country: 'Nigeria', summary: 'Second brief that will not be cleared.' }).expect(302);
  const b = await db.one(`SELECT * FROM briefs WHERE ref LIKE '%0002'`);
  const svc = await db.one(`SELECT id FROM services WHERE country = 'Nigeria' LIMIT 1`);
  await client.post(`/my/briefs/${b.ref}/items`).type('form').send({ service_id: svc.id }).expect(302);
  await client.post(`/my/briefs/${b.ref}/send`).type('form').send({}).expect(302);
  await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'rejected' }).expect(302).expect('Location', /e=/);
  await admin.post(`/staff/briefs/${b.ref}/decide`).type('form').send({ to: 'rejected', note: 'Screening failed.' }).expect(302);
  assert.equal((await db.one('SELECT status FROM briefs WHERE id = $1', [b.id])).status, 'rejected');
  assert.ok(mail.outbox.some((m) => m.to === 'marie@fromages.example' && /Screening failed/.test(m.text)));
});

test('questions are anonymous both ways and answers are reviewed before the client sees them', async () => {
  await client.post('/my/questions').type('form').send({ country: 'Nigeria', category: 'legal_advice', body: 'Can a foreign-owned company hold land in Lagos?' }).expect(302);
  const mailToLawyer = mail.outbox.filter((m) => m.to === 'ada@lawfirm.ng').pop();
  assert.doesNotMatch(mailToLawyer.text, /marie|Fromages|Dupont/i);
  const lq = await lawyer.get('/provide/questions').expect(200);
  assert.match(lq.text, /hold land in Lagos/); assert.doesNotMatch(lq.text, /Dupont|marie@/);
  await lawyer.post('/provide/questions/QA-26-0001/answer').type('form').send({ body: 'Yes, subject to the Land Use Act consent requirements.' }).expect(302);
  assert.doesNotMatch((await client.get('/my/questions')).text, /Land Use Act/);
  const a = await db.one('SELECT * FROM qa_answers');
  await lawyer.post(`/staff/questions/answers/${a.id}`).type('form').send({ to: 'approved' }).expect(403);
  assert.match((await admin.get('/staff/questions')).text, /Okafor/);
  await admin.post(`/staff/questions/answers/${a.id}`).type('form').send({ to: 'approved' }).expect(302);
  const seen = (await client.get('/my/questions')).text;
  assert.match(seen, /Land Use Act/); assert.match(seen, /Adviser 1/); assert.doesNotMatch(seen, /Okafor/);
  // an accountant-type or unlicensed provider does not get the question
  await other.get('/provide/questions').expect(302);
});

test('matchmaking needs vetting, and contact is shared only when both accept', async () => {
  await client.post('/my/match').type('form').send({ org_name: 'Fromages SA', country: 'Europe', offering: 'Cheese', seeking: 'Distributors' }).expect(302);
  await other.post('/my/match').type('form').send({ org_name: 'Biz Ltd', country: 'Nigeria', offering: 'Distribution' }).expect(302);
  const [a, b] = await db.many('SELECT * FROM match_profiles ORDER BY created_at');
  await admin.post('/staff/match/introductions').type('form').send({ a_id: a.id, b_id: b.id }).expect(302).expect('Location', /e=/);
  await admin.post(`/staff/match/${a.id}/vet`).type('form').send({ vetted: 'yes' }).expect(302);
  await admin.post(`/staff/match/${b.id}/vet`).type('form').send({ vetted: 'yes' }).expect(302);
  await admin.post('/staff/match/introductions').type('form').send({ a_id: a.id, b_id: b.id, message: 'You fit.' }).expect(302);
  const i = await db.one('SELECT * FROM introductions');
  await client.post(`/my/match/${i.id}/reply`).type('form').send({ to: 'accepted' }).expect(302);
  assert.doesNotMatch((await client.get('/my/match')).text, /jean@biz/);
  await other.post(`/my/match/${i.id}/reply`).type('form').send({ to: 'accepted' }).expect(302);
  assert.match((await client.get('/my/match')).text, /jean@biz\.example/);
});

test('the Europe form saves a question and invites to the Startup Visa', async () => {
  await request(app).get('/enter-europe').expect(200);
  await request(app).post('/enter-europe').type('form').send({ name: 'Tunde', email: 'tunde@x.ng', route: 'startup_visa', question: 'How do I get a Startup Visa for my fintech?' }).expect(400);
  await request(app).post('/enter-europe').type('form').send({ name: 'Tunde', email: 'tunde@x.ng', route: 'startup_visa', question: 'How do I get a Startup Visa for my fintech?', consent: 'on' }).expect(302);
  await admin.post('/staff/europe/EU-26-0001/answer').type('form').send({ answer: 'You need a facilitator and a plan.', invite: 'on' }).expect(302);
  assert.equal((await db.one('SELECT status FROM europe_cases')).status, 'invited');
  assert.ok(mail.outbox.some((m) => m.to === 'tunde@x.ng' && /programme=startup_visa/.test(m.text)));
});

test('OxiEvents pushes events with a token and reads the sign-ups back', async () => {
  const ev = { id: 'ox-1', title: 'Market entry day', starts_at: '2027-05-20T09:00:00+01:00', kind: 'meetup', summary: 'Hackathon planning' };
  await request(app).post('/api/oxievents/events').send(ev).expect(503);
  process.env.VENTUREOS_OXIEVENTS_TOKEN = 'secret-token';
  await request(app).post('/api/oxievents/events').send(ev).expect(401);
  await request(app).post('/api/oxievents/events').set('Authorization', 'Bearer secret-token').send(ev).expect(200);
  await request(app).post('/api/oxievents/events').set('Authorization', 'Bearer secret-token').send({ ...ev, title: 'Market entry day 2' }).expect(200);
  const e = await db.one('SELECT * FROM events WHERE external_id = $1', ['ox-1']);
  assert.equal(e.title, 'Market entry day 2'); assert.equal(e.source, 'oxievents');
  assert.equal((await db.many('SELECT * FROM events')).length, 1);
  await db.query(`INSERT INTO event_registrations (event_id, name, email) VALUES ($1,'Ngozi','n@x.ng')`, [e.id]);
  const r = await request(app).get('/api/oxievents/events/ox-1/registrations').set('Authorization', 'Bearer secret-token').expect(200);
  assert.equal(r.body.registrations[0].email, 'n@x.ng');
  delete process.env.VENTUREOS_OXIEVENTS_TOKEN;
});

test('an admin can add partner location staff from the Visits page', async () => {
  const page = await admin.get('/staff/visits').expect(200);
  assert.match(page.text, /Partner location staff/); assert.match(page.text, /Lamora/);
  const loc = await db.one('SELECT id FROM locations');
  await admin.post(`/staff/locations/${loc.id}/users`).type('form').send({ email: 'desk@lamora.test', name: 'Desk' }).expect(302);
  assert.match((await admin.get('/staff/visits')).text, /Desk/);
  await client.get('/staff/visits').expect(403);
});
