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

test('nothing is read back into MemberGate: there is no feed, and a member\'s pages are private', async () => {
  // The old console feed does not exist, with or without the module key.
  await request(app).get(`/api/gate/v1/console?person=${ACC}`).set(KEY).expect(404);
  await request(app).get(`/api/gate/v1/console?person=${ACC}`).expect(404);
  // The hand-off keeps nobody's officer rights.
  const cols = await db.many(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'unit_people'`);
  assert.equal(cols.length, 0);
});

const SV = (over = {}) => ({ id: crypto.randomUUID(), mode: 'assist', until: new Date(Date.now() + 3e5).toISOString(), by: 'Support Agent', reason: 'helping with an application', admin: 'https://admin.oxi-group.com/admin/support-view/abc', ...over });

test('an Oxi admin\'s support view shows a member\'s VentureOS read-only, with the bar, and changes nothing', async () => {
  const acc = crypto.randomUUID();
  // Not opened for a member who has not used VentureOS: nothing is created.
  const none = await enter(request.agent(app), claims({ sub: acc, email: 'nobody@example.ng', sv: SV() })).expect(404);
  assert.match(none.text, /not used VentureOS yet/);
  assert.equal(await db.one('SELECT count(*)::int AS n FROM people WHERE email = $1', ['nobody@example.ng']).then((x) => x.n), 0);

  // A member who has applied.
  await enter(request.agent(app), claims({ sub: acc, email: 'seen@example.ng', name: 'Seen Founder' })).expect(302);
  const member = await db.one('SELECT * FROM people WHERE membergate_id = $1', [acc]);
  const v = await db.one(`INSERT INTO ventures (owner_id, name, pillar) VALUES ($1,'Seen Looms','make') RETURNING *`, [member.id]);
  const app1 = await db.one(`INSERT INTO applications (ref, venture_id, applicant_id, kinds, status) VALUES ('VOS-T-SEEN',$1,$2,'{equity}','submitted') RETURNING *`, [v.id, member.id]);

  const a = request.agent(app);
  const r = await enter(a, claims({ sub: acc, email: 'seen@example.ng', sv: SV({ mode: 'assist' }) }), `/my/a/${app1.ref}`).expect(302);
  assert.equal(r.headers.location, `/my/a/${app1.ref}`);
  const page = await a.get(`/my/a/${app1.ref}`).expect(200);
  assert.match(page.text, /Seen Looms/); assert.match(page.text, /\/support-view\/banner\.js/, 'the red bar is on the page');
  const st = (await a.get('/support-view/state').expect(200)).body;
  assert.equal(st.active, true); assert.equal(st.mode, 'view', 'always read-only, even if assist was asked for');
  assert.equal(st.person.email, 'seen@example.ng');
  // Every change is refused, and nothing is saved.
  const before = await db.one('SELECT status, updated_at FROM applications WHERE id = $1', [app1.id]);
  const w = await a.post(`/my/a/${app1.ref}/withdraw`).type('form').send({}).expect(403);
  assert.match(w.text, /read-only support view/);
  await a.post('/my/profile').type('form').send({ name: 'Changed' }).expect(403);
  assert.equal((await db.one('SELECT status FROM applications WHERE id = $1', [app1.id])).status, before.status);
  assert.equal((await db.one('SELECT name FROM people WHERE id = $1', [member.id])).name, 'Seen Founder');
  // No staff pages in a support view.
  await a.get('/staff').expect(403);
});

test('a support view is refused once it has expired, and cannot be a hand-off target for staff pages', async () => {
  const old = SV({ until: new Date(Date.now() - 1000).toISOString() });
  const r = await enter(request.agent(app), claims({ sub: ACC, sv: old })).expect(400);
  assert.match(r.text, /support view has ended/i);
  const a = request.agent(app);
  const t = await enter(a, claims({ sub: ACC, sv: SV() }), '/staff').expect(302);
  assert.equal(t.headers.location, '/my');
});

test('ending the support view signs the view out everywhere and goes back to Oxi Admin, leaving the admin\'s own sign-in alone', async () => {
  const calls = [];
  const orig = global.fetch;
  global.fetch = async (url, o) => { calls.push([String(url), o && o.method]); return { ok: true, json: async () => ({ live: [FAM], ok: true }) }; };
  try {
    const a = request.agent(app);
    await enter(a, claims({ sub: ACC, sv: SV() })).expect(302);
    const st = (await a.get('/support-view/state')).body;
    const e = await a.post('/support-view/end').type('form').send({ token: st.token }).expect(302);
    assert.match(e.headers.location, /^https:\/\/admin\.oxi-group\.com\/admin\/support-view\/abc\?ended=1$/);
    assert.ok(calls.some(([u, m]) => /\/api\/modules\/v1\/signout$/.test(u) && m === 'POST'));
    assert.equal((await a.get('/support-view/state')).body.active, false);
  } finally { global.fetch = orig; }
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
