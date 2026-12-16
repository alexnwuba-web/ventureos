'use strict';
/*
 * MemberGate's side of the VentureOS module (see ../gate.js).
 *   GET /gate/enter?token=…&next=…                          the signed hand-off from a member's console (or an officer's)
 *   GET /api/gate/v1/console?person=<id>[&email=<email>]    Bearer GATE_MODULE_KEY: the member's items, for their console
 */
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const gate = require('../gate');
const { db } = require('../db');
const { feed } = require('../domain/gate-console');

const r = express.Router();
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Only the person's own pages: never staff pages, never another host.
const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/staff') && !n.startsWith('/gate') ? n : '/my');

r.get('/gate/enter', async (req, res) => {
  const p = gate.verify(req.query.token);
  const { person, unit } = await db.tx((q) => gate.absorb(p, q));
  // Registrations made earlier with the same confirmed email become this person's.
  if (p.email_verified) await db.query('UPDATE event_registrations SET person_id = $1 WHERE person_id IS NULL AND lower(email) = lower($2)', [person.id, person.email]);
  await gate.startSession(res, person.id, { fam: p.fam, unitId: unit ? unit.id : null });
  res.redirect(person.name ? safeNext(req.query.next) : `/my/profile?next=${encodeURIComponent(safeNext(req.query.next))}`);
});

r.get('/api/gate/v1/console', async (req, res) => {
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!config.gate.key || !got || !same(got, config.gate.key)) return res.status(401).json({ error: 'Module key required' });
  const person = String(req.query.person || '');
  if (!/^[0-9a-f-]{36}$/i.test(person)) return res.status(400).json({ error: 'person required' });
  res.set('Cache-Control', 'no-store').json(await feed(person, req.query.email ? String(req.query.email) : null));
});

module.exports = r;
