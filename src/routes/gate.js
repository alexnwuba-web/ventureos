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
  // A support view from Oxi Admin: read-only pages of a member who already uses VentureOS, in a session of its own.
  if (p.sv) {
    const SV = require('../support-view');
    const support = SV.fromClaim(p.sv);
    if (!support) return res.status(400).render('public/message', { title: 'Support view ended', message: 'This support view has ended. Open the member again from Oxi Admin → View as a user.', back: '/' });
    const who = await gate.lookup(p);
    if (!who) return res.status(404).render('public/message', { title: 'Nothing to see yet', message: 'This member has not used VentureOS yet, so there is nothing to show.', back: '/' });
    await SV.start(res, who.id, p.fam, support);
    return res.redirect(safeNext(req.query.next));
  }
  const { person, unit } = await db.tx((q) => gate.absorb(p, q));
  // Registrations made earlier with the same confirmed email become this person's.
  if (p.email_verified) await db.query('UPDATE event_registrations SET person_id = $1 WHERE person_id IS NULL AND lower(email) = lower($2)', [person.id, person.email]);
  await gate.startSession(res, person.id, { fam: p.fam, unitId: unit ? unit.id : null });
  res.redirect(person.name ? safeNext(req.query.next) : `/my/profile?next=${encodeURIComponent(safeNext(req.query.next))}`);
});

module.exports = r;
