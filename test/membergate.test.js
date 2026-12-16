'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, request } = require('./helpers');
const gate = require('../src/gate');
const crypto = require('crypto');

let app;
const ACC = crypto.randomUUID(), FAM = crypto.randomUUID(), UNIT = crypto.randomUUID();
const unit = { id: UNIT, slug: 'asrti', name: 'ASRTI', kind: 'group', brand: '#0a4', accent: '#fc0', country: 'NG', portal_url: 'https://membergate.org/g/asrti' };
const claims = (over = {}) => ({ sub: ACC, email: 'ada@example.ng', name: 'Ada Eze', email_verified: true, staff: null, unit, perms: [], membership: { id: crypto.randomUUID(), number: 'ASRTI-1', status: 'active' }, fam: FAM, ...over });
const KEY = { authorization: 'Bearer dev-gate-key' };

before(async () => { await reset(); app = createApp(); });
after(end);

const enter = (agent, c, next = '/my') => agent.get(`/gate/enter?token=${encodeURIComponent(gate.devToken(c))}&next=${encodeURIComponent(next)}`);

test('a member arrives from MemberGate signed in, in the group\'s look, and a link works once', async () => {
  const a = request.agent(app);
  const tok = gate.devToken(claims());
  const r = await a.get(`/gate/enter?token=${encodeURIComponent(tok)}&next=/my/new`).expect(302);
  assert.equal(r.headers.location, '/my/new');
  const page = await a.get('/my').expect(200);
  assert.match(page.text, /You came from <b>ASRTI<\/b> on MemberGate/);
  assert.match(page.text, /Back to ASRTI/);
  const again = await request(app).get(`/gate/enter?token=${encodeURIComponent(tok)}`).expect(400);
  assert.match(again.text, /already been used/);
  const p = await db.one('SELECT * FROM people WHERE membergate_id = $1', [ACC]);
  assert.equal(p.email, 'ada@example.ng'); assert.equal(p.name, 'Ada Eze');
});

test('bad, expired or foreign tokens are refused', async () => {
  await request(app).get('/gate/enter?token=nonsense').expect(400);
  const jwt = require('jsonwebtoken');
  const wrongKey = jwt.sign({ jti: 'x1', sub: ACC, email: 'a@b.co' }, 'other-secret', { audience: 'oxi-ventureos', issuer: 'membergate' });
  await request(app).get(`/gate/enter?token=${wrongKey}`).expect(400);
  const wrongAud = jwt.sign({ jti: 'x2', sub: ACC, email: 'a@b.co' }, 'dev-gate-secret', { audience: 'oxi-events', issuer: 'membergate' });
  await request(app).get(`/gate/enter?token=${wrongAud}`).expect(400);
});

test('an existing founder is matched by a confirmed email, never by an unconfirmed one', async () => {
  const tola = await signIn(app, 'tola@example.ng', 'Tola Founder');
  const before = await db.one('SELECT * FROM people WHERE email = $1', ['tola@example.ng']);
  assert.equal(before.membergate_id, null);
  const acc = crypto.randomUUID();
  const a = request.agent(app);
  const r = await enter(a, claims({ sub: acc, email: 'tola@example.ng', email_verified: false, jti: crypto.randomUUID() })).expect(403);
  assert.match(r.text, /confirm your email/i);
  assert.equal((await db.one('SELECT membergate_id FROM people WHERE email = $1', ['tola@example.ng'])).membergate_id, null);
  await enter(a, claims({ sub: acc, email: 'tola@example.ng', email_verified: true })).expect(302);
  assert.equal((await db.one('SELECT membergate_id FROM people WHERE email = $1', ['tola@example.ng'])).membergate_id, acc);
  assert.equal(await db.one('SELECT count(*)::int AS n FROM people WHERE email = $1', ['tola@example.ng']).then((x) => x.n), 1);
  assert.ok(tola);
});

test('a session from MemberGate never has staff rights, even for ScaleGate staff', async () => {
  await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  const a = request.agent(app);
  await enter(a, claims({ sub: crypto.randomUUID(), email: 'admin@scalegate.test', email_verified: true, staff: 'owner' })).expect(302);
  const r = await a.get('/staff').expect(403);
  assert.match(r.text, /staff/i);
  // ...and the staff pages cannot be a hand-off target
  const t = await enter(a, claims({ sub: crypto.randomUUID(), email: 'zed@example.ng' }), '/staff').expect(302);
  assert.equal(t.headers.location, '/my');
});

test('the console feed needs the module key and shows only the member\'s own items', async () => {
  await request(app).get(`/api/gate/v1/console?person=${ACC}`).expect(401);
  await request(app).get(`/api/gate/v1/console?person=${ACC}`).set({ authorization: 'Bearer wrong' }).expect(401);
  await request(app).get('/api/gate/v1/console?person=nope').set(KEY).expect(400);
  const empty = await request(app).get(`/api/gate/v1/console?person=${crypto.randomUUID()}`).set(KEY).expect(200);
  assert.equal(empty.body.known, false); assert.deepEqual(empty.body.applications, []); assert.ok(empty.body.links.length >= 8);

  const ada = await db.one('SELECT * FROM people WHERE membergate_id = $1', [ACC]);
  const other = await db.one('SELECT * FROM people WHERE email = $1', ['tola@example.ng']);
  const mk = async (owner, name) => {
    const v = await db.one(`INSERT INTO ventures (owner_id, name, pillar) VALUES ($1,$2,'make') RETURNING *`, [owner.id, name]);
    return db.one(`INSERT INTO applications (ref, venture_id, applicant_id, kinds, status) VALUES ($1,$2,$3,'{equity}','submitted') RETURNING *`, ['VOS-T-' + name.slice(0, 3), v.id, owner.id]);
  };
  const mine = await mk(ada, 'Adaptive Looms'), theirs = await mk(other, 'Tola Farms');
  await db.query(`INSERT INTO meetings (application_id, title, starts_at, status) VALUES ($1,'First meeting', now() + interval '3 days','proposed'), ($2,'Their meeting', now() + interval '3 days','proposed')`, [mine.id, theirs.id]);
  await db.query(`INSERT INTO document_requests (application_id, title) VALUES ($1,'Tax returns'), ($2,'Other tax returns')`, [mine.id, theirs.id]);
  await db.query(`INSERT INTO actions (application_id, body, owner) VALUES ($1,'Send the cap table','founder')`, [mine.id]);

  const f = (await request(app).get(`/api/gate/v1/console?person=${ACC}`).set(KEY).expect(200)).body;
  assert.equal(f.known, true);
  assert.deepEqual(f.applications.map((x) => x.venture), ['Adaptive Looms']);
  assert.equal(f.applications[0].path, `/my/a/${mine.ref}`);
  assert.equal(f.meetings.length, 1); assert.equal(f.meetings[0].needs_answer, true);
  assert.deepEqual(f.followups.map((x) => x.title).sort(), ['Send the cap table', 'Tax returns']);
  assert.equal(f.counts.to_do, 3);
  assert.ok(!JSON.stringify(f).includes('Tola'));
  assert.ok(!/internal|score/i.test(JSON.stringify(f)));
});

test('the feed finds a founder who has not yet opened VentureOS from MemberGate by a confirmed email', async () => {
  const acc = crypto.randomUUID();
  const none = (await request(app).get(`/api/gate/v1/console?person=${acc}`).set(KEY)).body;
  assert.equal(none.known, false);
  const via = (await request(app).get(`/api/gate/v1/console?person=${acc}&email=sam@example.ng`).set(KEY)).body;
  assert.equal(via.known, false);
  await signIn(app, 'sam@example.ng', 'Sam Founder');
  const found = (await request(app).get(`/api/gate/v1/console?person=${acc}&email=sam@example.ng`).set(KEY)).body;
  assert.equal(found.known, true);
});

test('signing out of VentureOS ends the MemberGate sign-in and returns to the group', async () => {
  const calls = [];
  const orig = global.fetch;
  global.fetch = async (url, o) => { calls.push([String(url), o && o.method]); return { ok: true, json: async () => ({ live: [FAM], ok: true }) }; };
  try {
    const a = request.agent(app);
    await enter(a, claims({ sub: crypto.randomUUID(), email: 'out@example.ng' })).expect(302);
    const r = await a.post('/signout').expect(302);
    assert.equal(r.headers.location, 'https://membergate.org/g/asrti');
    assert.ok(calls.some(([u, m]) => /\/api\/modules\/v1\/signout$/.test(u) && m === 'POST'));
    await a.get('/my').expect(302);
  } finally { global.fetch = orig; }
});

test('a session ends when its MemberGate sign-in has ended there', async () => {
  const fam = crypto.randomUUID();
  const orig = global.fetch;
  let live = [fam];
  global.fetch = async () => ({ ok: true, json: async () => ({ live }) });
  try {
    gate.liveSeen.clear();
    const a = request.agent(app);
    await enter(a, claims({ sub: crypto.randomUUID(), email: 'live@example.ng', fam })).expect(302);
    await a.get('/my').expect(200);
    live = []; gate.liveSeen.clear();
    await a.get('/my').expect(302);
  } finally { global.fetch = orig; }
});
