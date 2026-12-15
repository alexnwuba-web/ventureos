'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db, end, reset, createApp, signIn, mail, request } = require('./helpers');

let app, admin, founder;
before(async () => {
  await reset(); app = createApp();
  admin = await signIn(app, 'admin@scalegate.test', 'Alex Admin');
  founder = await signIn(app, 'tola@example.ng', 'Tola Founder');
});
after(end);

const question = (over = {}) => ({ lang: 'en', name: 'Marie Dupont', company: 'Fromages SA', email: 'marie@fromages.example', country: 'Benin', sector: 'Dairy',
  company_stage: 'exploring', timing: 'six', objective: 'Sell to hotels in Cotonou', question: 'What do we need to register a food product?', consent: 'on', ...over });

test('the Enter Africa form shows the five countries in English and in French', async () => {
  const en = await request(app).get('/enter-africa').expect(200);
  assert.match(en.text, /Ask about entering Africa/); assert.match(en.text, /Cameroon/); assert.match(en.text, /OHADA/);
  const fr = await request(app).get('/enter-africa?lang=fr').expect(200);
  assert.match(fr.text, /Poser une question sur l(?:'|&#39;)entrée en Afrique/); assert.match(fr.text, /Bénin/); assert.match(fr.text, /Gambie/);
});

test('a question is saved, confirmed in the chosen language and sent to staff', async () => {
  const bad = await request(app).post('/enter-africa').type('form').send(question({ consent: undefined })).expect(400);
  assert.match(bad.text, /agree that we may contact you/);
  assert.equal((await request(app).post('/enter-africa').type('form').send(question({ website: 'spam' }))).status, 400);
  await request(app).post('/enter-africa').type('form').send(question({ lang: 'fr', answer_lang: 'fr' })).expect(302);
  const c = await db.one('SELECT * FROM africa_cases');
  assert.match(c.ref, /^EA-\d\d-0001$/); assert.equal(c.lang, 'fr'); assert.equal(c.status, 'new');
  const ack = mail.outbox.filter((m) => m.to === 'marie@fromages.example').pop();
  assert.match(ack.subject, /Votre question/); assert.match(ack.text, /dix jours ouvrables/);
  assert.ok(mail.outbox.some((m) => m.to === 'admin@scalegate.test' && /Enter Africa question/.test(m.subject)));
});

test('another African country is accepted; an unknown choice is not', async () => {
  await request(app).post('/enter-africa').type('form').send(question({ country: 'other', other_country: 'Senegal', email: 'a@b.example' })).expect(302);
  assert.equal((await db.one(`SELECT country FROM africa_cases WHERE email = 'a@b.example'`)).country, 'Senegal');
  await request(app).post('/enter-africa').type('form').send(question({ country: 'Mars', email: 'c@d.example' })).expect(400);
});

test('staff answer, add to the library, and invite the company to apply', async () => {
  const c = await db.one(`SELECT * FROM africa_cases WHERE email = 'marie@fromages.example'`);
  await request(app).get('/staff/africa').expect(302);
  await founder.get('/staff/africa').expect(403);
  assert.match((await admin.get('/staff/africa').expect(200)).text, /Fromages SA/);
  assert.match((await admin.get(`/staff/africa/${c.ref}`).expect(200)).text, /Answer in French/);
  await founder.post(`/staff/africa/${c.ref}/answer`).type('form').send({ answer: 'Bonjour, voici la réponse.' }).expect(403);
  await admin.post(`/staff/africa/${c.ref}/answer`).type('form').send({ answer: 'Bonjour, voici la procédure.', library: 'on' }).expect(400);
  await admin.post(`/staff/africa/${c.ref}/answer`).type('form').send({ answer: 'Bonjour, voici la procédure.', library: 'on', library_question: 'Comment enregistrer un produit alimentaire au Bénin ?', library_answer: 'Il faut s\'adresser à l\'autorité compétente.' }).expect(302);
  const m = mail.outbox.filter((x) => x.to === 'marie@fromages.example').pop();
  assert.match(m.subject, /Notre réponse/); assert.match(m.text, /conseil juridique/);
  assert.match((await request(app).get('/enter-africa?lang=fr').expect(200)).text, /Comment enregistrer un produit alimentaire/);
  assert.doesNotMatch((await request(app).get('/enter-africa?lang=fr')).text, /Fromages/); // the library does not name the company
  await admin.post(`/staff/africa/${c.ref}/invite`).type('form').send({}).expect(302);
  assert.match(mail.outbox.filter((x) => x.to === 'marie@fromages.example').pop().text, /scale_in_africa/);
  assert.equal((await db.one('SELECT status FROM africa_cases WHERE id = $1', [c.id])).status, 'invited');
});

test('the funding kinds are shown as capital and investment readiness', async () => {
  const home = (await request(app).get('/').expect(200)).text;
  assert.match(home, /Capital and investment readiness/); assert.match(home, /Ask about entering Africa/);
  const page = (await founder.get('/my/new').expect(200)).text;
  assert.match(page, /Capital and investment readiness/); assert.match(page, /Equity investment/); assert.match(page, /ask a question first/);
});

test('scoping: pathway, priorities and terms are recorded before work starts', async () => {
  const r = await founder.post('/my/new').type('form').send({ venture_name: 'Cold Hub', 'kinds[]': 'equity' }).expect(302);
  const ref = /(VOS-\d\d-\d{4})/.exec(r.headers.location)[1];
  await db.query(`UPDATE applications SET status = 'screening', submitted_at = now() WHERE ref = $1`, [ref]);
  assert.match((await admin.get(`/staff/a/${ref}`).expect(200)).text, /Not yet complete/);
  await founder.post(`/staff/a/${ref}/scoping`).type('form').send({ pathway: 'scalegate_joins' }).expect(403);
  await admin.post(`/staff/a/${ref}/scoping`).type('form').send({ pathway: 'scalegate_joins', complete: 'on' }).expect(400);
  await admin.post(`/staff/a/${ref}/scoping`).type('form').send({ pathway: 'scalegate_joins', priorities: 'EU buyer list first', terms: 'Six months, fixed fee', complete: 'on' }).expect(302);
  const page = (await admin.get(`/staff/a/${ref}`).expect(200)).text;
  assert.match(page, /Complete<\/b>/); assert.match(page, /Six months, fixed fee/);
});
