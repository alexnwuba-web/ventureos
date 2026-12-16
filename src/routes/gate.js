'use strict';
/*
 * MemberGate's side of the VentureOS module (see ../gate.js). MemberGate only opens the door: nothing from VentureOS is
 * read back into MemberGate, and no group officer or Oxi admin can see a member's VentureOS pages.
 *   GET /gate/enter?token=…&next=…                          the signed hand-off from a member's console (or an officer's)
 */
const express = require('express');
const gate = require('../gate');
const { db } = require('../db');

const r = express.Router();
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

module.exports = r;
