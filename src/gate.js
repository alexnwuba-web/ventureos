'use strict';
/*
 * The join to MemberGate.
 *
 * When a group on MemberGate switches the VentureOS module on, each member's console has a VentureOS tab and every link
 * in it opens VentureOS here, already signed in. MemberGate signs a two-minute token (HS256, GATE_MODULE_SECRET,
 * audience "oxi-ventureos") and sends the person to /gate/enter?token=…&next=…. The token carries the MemberGate account
 * (sub, email, name, phone, email_verified), the group they came from (unit, with its look) and their rights there.
 *
 *  - The person is matched to a VentureOS person by their MemberGate account, or else by their email, but only when
 *    MemberGate has confirmed that email: an unconfirmed email never reaches someone else's applications.
 *  - A session started this way has no staff rights, whoever the person is: ScaleGate staff sign in on VentureOS itself.
 *  - It lives only as long as the MemberGate sign-in it came from (fam): asked at most every 15 seconds (an outage keeps
 *    people signed in), and signing out here signs out on MemberGate and every Oxi site.
 *  - A token is used once. Group officers' rights in the token are ignored and not kept: what a member does in VentureOS is
 *    private to them and ScaleGate. Group officers cannot see it; Oxi's own staff can, through a read-only support view
 *    (token claim sv, ./support-view.js), which never creates or changes anything.
 */
const jwt = require('jsonwebtoken');
const config = require('./config');
const { db } = require('./db');

const DAYS = 14;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function verify(token) {
  if (!config.gate.secret) throw Object.assign(new Error('The link to MemberGate is not set up.'), { status: 503 });
  let p;
  try { p = jwt.verify(String(token || ''), config.gate.secret, { algorithms: ['HS256'], audience: config.gate.audience, issuer: 'membergate', maxAge: '5m' }); } catch {
    throw Object.assign(new Error('That link is not valid or has expired. Open VentureOS again from your group on MemberGate.'), { status: 400 });
  }
  if (!p.sub || !UUID.test(String(p.sub)) || !p.email || !p.jti) throw Object.assign(new Error('That link is incomplete.'), { status: 400 });
  return p;
}

/** For a support view: the person already in VentureOS (never created, never changed); null when they have not used VentureOS. */
async function lookup(p, q = db) {
  const used = await q.one('INSERT INTO used_tokens (jti) VALUES ($1) ON CONFLICT DO NOTHING RETURNING jti', [String(p.jti)]);
  if (!used) throw Object.assign(new Error('That link has already been used. Open the view again from Oxi Admin.'), { status: 400 });
  let person = await q.one('SELECT * FROM people WHERE membergate_id = $1', [p.sub]);
  if (!person && p.email_verified) person = await q.one('SELECT * FROM people WHERE lower(email) = lower($1) AND membergate_id IS NULL', [String(p.email).trim()]);
  return person;
}

/** Saves who the token says the person is and which group they came from; returns { person, unit }. */
async function absorb(p, q = db) {
  const used = await q.one('INSERT INTO used_tokens (jti) VALUES ($1) ON CONFLICT DO NOTHING RETURNING jti', [String(p.jti)]);
  if (!used) throw Object.assign(new Error('That link has already been used. Open VentureOS again from your group.'), { status: 400 });
  const email = String(p.email).trim().toLowerCase();
  const name = String(p.name || '').trim().slice(0, 200);
  let person = await q.one('SELECT * FROM people WHERE membergate_id = $1', [p.sub]);
  if (!person) {
    const byEmail = await q.one('SELECT * FROM people WHERE lower(email) = $1', [email]);
    if (byEmail && byEmail.membergate_id && byEmail.membergate_id !== p.sub) {
      throw Object.assign(new Error('This email already belongs to another MemberGate account. Sign in to VentureOS with your email code instead.'), { status: 409 });
    }
    if (byEmail && !p.email_verified) {
      throw Object.assign(new Error('Please confirm your email address on MemberGate first (look for the confirmation email), then open VentureOS again. Until then we cannot show you applications made with this address.'), { status: 403 });
    }
    person = byEmail
      ? await q.one('UPDATE people SET membergate_id = $2, last_seen_at = now(), name = CASE WHEN name = \'\' THEN $3 ELSE name END, phone = COALESCE(phone, $4) WHERE id = $1 RETURNING *', [byEmail.id, p.sub, name, p.phone || null])
      : await q.one('INSERT INTO people (email, name, phone, membergate_id, last_seen_at) VALUES ($1,$2,$3,$4, now()) RETURNING *', [email, name, p.phone || null, p.sub]);
  } else {
    person = await q.one('UPDATE people SET last_seen_at = now(), name = CASE WHEN name = \'\' THEN $2 ELSE name END, phone = COALESCE(phone, $3) WHERE id = $1 RETURNING *', [person.id, name, p.phone || null]);
  }
  let unit = null;
  const u = p.unit;
  if (u && UUID.test(String(u.id || '')) && u.slug) {
    // A slug MemberGate has since given to another group (after a rename) is freed for it.
    await q.query(`UPDATE units SET slug = slug || '-' || left(id::text, 6) WHERE slug = $2 AND id <> $1`, [u.id, u.slug]);
    unit = await q.one(`INSERT INTO units (id, slug, name, kind, logo_url, brand, accent, theme, country, portal_url, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
      ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name, kind = EXCLUDED.kind, logo_url = EXCLUDED.logo_url, brand = EXCLUDED.brand,
        accent = EXCLUDED.accent, theme = EXCLUDED.theme, country = EXCLUDED.country, portal_url = EXCLUDED.portal_url, updated_at = now() RETURNING *`,
    [u.id, String(u.slug).slice(0, 80), String(u.name || u.slug).slice(0, 200), u.kind || 'group', safeUrl(u.logo_url), colour(u.brand), colour(u.accent), u.theme || null, u.country || 'NG', safeUrl(u.portal_url)]);
  }
  return { person, unit };
}

const safeUrl = (s) => (typeof s === 'string' && /^https?:\/\//i.test(s) ? s.slice(0, 500) : null);
const colour = (s) => (typeof s === 'string' && /^#[0-9a-f]{3,8}$/i.test(s.trim()) ? s.trim() : null);

async function startSession(res, personId, { fam = null, unitId = null } = {}) {
  const s = await db.one(`INSERT INTO sessions (person_id, expires_at, fam, via_gate, unit_id) VALUES ($1, now() + make_interval(days => $2), $3, true, $4) RETURNING id`,
    [personId, DAYS, UUID.test(String(fam || '')) ? String(fam) : null, unitId]);
  require('./auth').setCookie(res, s.id, DAYS);
}

/** Calls MemberGate's module API with our key. */
async function membergate(method, path, body) {
  if (!config.gate.key) return null;
  const r = await fetch(config.gate.url + path, {
    method, headers: { authorization: 'Bearer ' + config.gate.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error('MemberGate answered ' + r.status);
  return r.json();
}

/** Is the MemberGate sign-in behind a session still live? Asked at most every 15 seconds; if MemberGate cannot be
 * reached the session carries on. */
const LIVE_MS = 15e3;
const liveSeen = new Map();
async function famLive(fam) {
  const hit = liveSeen.get(fam);
  if (hit && Date.now() - hit.at < LIVE_MS) return hit.live;
  let live = true;
  try { const j = await membergate('GET', '/api/modules/v1/sessions/live?fams=' + encodeURIComponent(fam)); if (j) live = (j.live || []).includes(fam); } catch { live = true; }
  if (liveSeen.size > 5000) liveSeen.clear();
  liveSeen.set(fam, { at: Date.now(), live });
  return live;
}

/** Ends a gate session everywhere: here, on MemberGate and on every Oxi site. */
async function signOutEverywhere(fam) {
  await db.query('DELETE FROM sessions WHERE fam = $1', [fam]);
  liveSeen.delete(fam);
  await membergate('POST', '/api/modules/v1/signout', { fam }).catch(() => {});
}

/** For development and tests: a token as MemberGate would sign it. */
function devToken(claims) {
  return jwt.sign({ jti: require('crypto').randomUUID(), ...claims }, config.gate.secret, { algorithm: 'HS256', audience: config.gate.audience, issuer: 'membergate', expiresIn: '2m' });
}

module.exports = { verify, lookup, absorb, startSession, famLive, liveSeen, signOutEverywhere, membergate, devToken };
