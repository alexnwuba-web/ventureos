'use strict';
/*
 * The concierge and one visit plan. A visitor asks on VentureOS for a stay, spaces (working space, meeting rooms,
 * conference rooms, lounges) and meetings. The partner location (Lamora in Lagos first) confirms the stay and the spaces;
 * VentureOS approves, dismisses or redirects the meetings, partner appointments and legal sessions it arranges, because
 * the providers have already been paid for their services. Every change is recorded in the visit log.
 */
const { db } = require('../db');
const P = require('./portal');
const mail = require('../lib/mail');
const config = require('../config');

const err = (status, message) => Object.assign(new Error(message), { status });

const MEAL_PLANS = { none: 'No meals', breakfast: 'Breakfast', half_board: 'Half board (breakfast and dinner)', full_board: 'Full board (all meals)' };
const SPACES = { working: 'Working space', meeting_room: 'Meeting room', conference: 'Conference room', lounge: 'Lounge' };
const KINDS = { stay: 'Stay', space: 'Space', meeting: 'Meeting', partner_appointment: 'Partner appointment', legal_session: 'Legal session' };
const LOCATION_KINDS = ['stay', 'space'];           // delivered by the partner location
const ARRANGED_KINDS = ['meeting', 'partner_appointment', 'legal_session'];   // controlled by VentureOS
const STATUS = {
  requested: ['Requested', 'amber'], confirmed: ['Confirmed', 'green'], declined: ['Declined', 'red'], dismissed: ['Dismissed', 'red'], redirected: ['Redirected', 'blue'],
  arrived: ['Arrived', 'green'], delivered: ['Delivered', 'green'], departed: ['Departed', 'muted'], cancelled: ['Cancelled', 'muted'],
};
const VISIT_STATUS = { draft: ['Draft', 'muted'], requested: ['Requested', 'amber'], confirmed: ['Confirmed', 'green'], in_progress: ['In progress', 'blue'], completed: ['Completed', 'muted'], cancelled: ['Cancelled', 'muted'] };
const NEXT = {
  requested: ['confirmed', 'declined', 'dismissed', 'redirected', 'cancelled'],
  confirmed: ['arrived', 'delivered', 'dismissed', 'redirected', 'cancelled'],
  arrived: ['departed', 'delivered'],
};
const NEEDS_NOTE = ['declined', 'dismissed', 'redirected'];

async function log(visitId, itemId, actorId, action, detail = null, q = db) {
  await q.query('INSERT INTO visit_log (visit_id, item_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5)', [visitId, itemId || null, actorId || null, action, detail]);
}

async function byRef(ref) {
  return db.one(`SELECT v.*, l.name AS location_name, l.city AS location_city, l.slug AS location_slug, p.name AS person_name, p.email AS person_email
    FROM visits v JOIN locations l ON l.id = v.location_id JOIN people p ON p.id = v.person_id WHERE v.ref = $1`, [String(ref || '').toUpperCase()]);
}
const itemsOf = (visitId) => db.many('SELECT * FROM visit_items WHERE visit_id = $1 ORDER BY (kind = \'stay\') DESC, starts_at NULLS LAST, created_at', [visitId]);
const logOf = (visitId) => db.many(`SELECT g.*, p.name AS actor_name, p.email AS actor_email, i.title AS item_title FROM visit_log g LEFT JOIN people p ON p.id = g.actor_id LEFT JOIN visit_items i ON i.id = g.item_id
  WHERE g.visit_id = $1 ORDER BY g.at, g.id`, [visitId]);

const dateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

async function create(person, b) {
  const loc = await db.one('SELECT * FROM locations WHERE id::text = $1 AND active', [String(b.location_id || '')]);
  if (!loc) throw err(400, 'Choose where you will stay.');
  if (!dateOk(b.arrive_on) || !dateOk(b.depart_on) || b.depart_on < b.arrive_on) throw err(400, 'Give your arrival date, and a departure date on or after it.');
  if (b.arrive_on < new Date().toISOString().slice(0, 10)) throw err(400, 'The arrival date has already passed.');
  const guests = Math.min(50, Math.max(1, parseInt(b.guests, 10) || 1));
  const rooms = Math.min(30, Math.max(0, parseInt(b.rooms, 10) || 0));
  const meal = MEAL_PLANS[b.meal_plan] ? b.meal_plan : 'none';
  return db.tx(async (q) => {
    const n = await q.one(`SELECT nextval('visit_seq') AS n`);
    const ref = `VP-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`;
    const v = await q.one(`INSERT INTO visits (ref, person_id, location_id, purpose, arrive_on, depart_on, guests, rooms, meal_plan, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [ref, person.id, loc.id, String(b.purpose || '').trim().slice(0, 300) || null, b.arrive_on, b.depart_on, guests, rooms, meal, String(b.notes || '').trim().slice(0, 2000) || null]);
    await q.query(`INSERT INTO visit_items (visit_id, kind, title, starts_at, ends_at, details, created_by) VALUES ($1,'stay',$2,$3,$4,$5,$6)`,
      [v.id, `Stay at ${loc.name}`, `${b.arrive_on}T12:00:00+01:00`, `${b.depart_on}T12:00:00+01:00`, `${guests} guest${guests === 1 ? '' : 's'}, ${rooms} room${rooms === 1 ? '' : 's'}, ${MEAL_PLANS[meal].toLowerCase()}`, person.id]);
    await log(v.id, null, person.id, 'visit.created', `${loc.name}, ${b.arrive_on} to ${b.depart_on}`, q);
    return v;
  });
}

async function addItem(visit, actor, b, { arranged = false } = {}) {
  if (['completed', 'cancelled'].includes(visit.status)) throw err(409, 'This visit is closed.');
  const starts = P.lagos(b.starts_at);
  const ends = b.ends_at ? P.lagos(b.ends_at) : null;
  if (!starts) throw err(400, 'Choose the date and time.');
  if (ends && ends <= starts) throw err(400, 'The end must be after the start.');
  const kind = b.kind;
  let title = String(b.title || '').trim().slice(0, 200);
  let space = null;
  if (kind === 'space') {
    if (!SPACES[b.space]) throw err(400, 'Choose the kind of space.');
    space = b.space; title = title || SPACES[b.space];
  } else if (ARRANGED_KINDS.includes(kind)) {
    if (!title) throw err(400, 'Say what the meeting or appointment is.');
  } else throw err(400, 'Choose what to add.');
  const status = arranged ? 'confirmed' : 'requested';
  const item = await db.one(`INSERT INTO visit_items (visit_id, kind, title, starts_at, ends_at, space, details, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [visit.id, kind, title, starts, ends, space, String(b.details || '').trim().slice(0, 1500) || null, status, actor.id]);
  await log(visit.id, item.id, actor.id, arranged ? 'item.arranged' : 'item.requested', `${KINDS[kind]}: ${title}`);
  if (visit.status === 'confirmed' && !arranged) await db.query(`UPDATE visits SET status = 'requested', updated_at = now() WHERE id = $1`, [visit.id]);
  return item;
}

/** Who may move this item to this status: a client cancels; the partner location handles stays and spaces; ScaleGate staff handle everything. */
function mayMove(item, to, { isOwner, isLocation, isStaff }) {
  if (!(NEXT[item.status] || []).includes(to)) return false;
  if (to === 'arrived' || to === 'departed') { if (item.kind !== 'stay') return false; }
  if (to === 'delivered' && item.kind === 'stay') return false;
  if (isStaff) return true;
  if (isLocation && LOCATION_KINDS.includes(item.kind)) return ['confirmed', 'declined', 'arrived', 'departed', 'delivered'].includes(to);
  if (isOwner) return to === 'cancelled';
  return false;
}

async function recompute(visitId) {
  const v = await db.one('SELECT * FROM visits WHERE id = $1', [visitId]);
  if (!v || ['draft', 'cancelled', 'completed'].includes(v.status)) return v;
  const items = await itemsOf(v.id);
  const stay = items.find((i) => i.kind === 'stay');
  let to = v.status;
  if (stay && stay.status === 'departed') to = 'completed';
  else if (stay && stay.status === 'arrived') to = 'in_progress';
  else if (stay && stay.status === 'cancelled') to = 'cancelled';
  else {
    const open = items.filter((i) => i.status === 'requested');
    to = open.length ? 'requested' : 'confirmed';
  }
  if (to !== v.status) { await db.query('UPDATE visits SET status = $2, updated_at = now() WHERE id = $1', [v.id, to]); await log(v.id, null, null, 'visit.' + to); }
  return { ...v, status: to };
}

async function move(item, to, actor, perms, note) {
  const visit = await db.one('SELECT v.*, p.email AS person_email, p.name AS person_name, l.name AS location_name FROM visits v JOIN people p ON p.id = v.person_id JOIN locations l ON l.id = v.location_id WHERE v.id = $1', [item.visit_id]);
  if (visit.status === 'draft') throw err(409, 'The visit has not been sent yet.');
  if (!mayMove(item, to, perms)) throw err(403, 'You cannot make that change.');
  const n = String(note || '').trim().slice(0, 1500);
  if (NEEDS_NOTE.includes(to) && !n) throw err(400, 'Say why, so the visitor can be told.');
  await db.query('UPDATE visit_items SET status = $2, note = COALESCE(NULLIF($3, \'\'), note), updated_at = now() WHERE id = $1', [item.id, to, n]);
  await log(visit.id, item.id, actor.id, 'item.' + to, n || null);
  await recompute(visit.id);
  if (actor.id !== visit.person_id && ['confirmed', 'declined', 'dismissed', 'redirected'].includes(to)) {
    const verb = { confirmed: 'confirmed', declined: 'declined', dismissed: 'not going ahead', redirected: 'redirected' }[to];
    await mail.send({ to: visit.person_email, subject: `${item.title}: ${verb} (${visit.ref})`,
      lines: [`Dear ${visit.person_name || 'visitor'},`, `${item.title} on your visit ${visit.ref} is ${verb}.`, ...(n ? [`Note: ${n}`] : [])],
      link: { label: 'Open your visit plan', url: `${config.baseUrl}/my/visits/${visit.ref}` } });
  }
}

async function submit(visit, actor) {
  if (visit.status !== 'draft') throw err(409, 'This visit has already been sent.');
  await db.query(`UPDATE visits SET status = 'requested', updated_at = now() WHERE id = $1`, [visit.id]);
  await log(visit.id, null, actor.id, 'visit.requested');
  const to = [
    ...(await db.many('SELECT p.email FROM location_users u JOIN people p ON p.id = u.person_id WHERE u.location_id = $1', [visit.location_id])),
    ...(await db.many(`SELECT email FROM people WHERE staff_role IN ('admin','officer')`)),
  ];
  for (const t of [...new Set(to.map((x) => x.email))]) {
    await mail.send({ to: t, subject: `Visit request ${visit.ref}: ${visit.person_name || visit.person_email}, ${visit.location_name}`,
      lines: [`${visit.person_name || visit.person_email} asks for a stay at ${visit.location_name}, ${visit.arrive_on} to ${visit.depart_on}, ${visit.guests} guest(s), ${MEAL_PLANS[visit.meal_plan].toLowerCase()}.`, visit.purpose || ''],
      link: { label: 'Open the visit', url: `${config.baseUrl}/staff/visits/${visit.ref}` } });
  }
}

async function cancelVisit(visit, actor) {
  if (['completed', 'cancelled'].includes(visit.status)) throw err(409, 'This visit is already closed.');
  await db.query(`UPDATE visit_items SET status = 'cancelled', updated_at = now() WHERE visit_id = $1 AND status IN ('requested','confirmed')`, [visit.id]);
  await db.query(`UPDATE visits SET status = 'cancelled', updated_at = now() WHERE id = $1`, [visit.id]);
  await log(visit.id, null, actor.id, 'visit.cancelled');
}

module.exports = { MEAL_PLANS, SPACES, KINDS, LOCATION_KINDS, ARRANGED_KINDS, STATUS, VISIT_STATUS, NEXT, byRef, itemsOf, logOf, create, addItem, mayMove, move, recompute, submit, cancelVisit, log, err };
