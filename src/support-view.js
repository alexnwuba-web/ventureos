'use strict';
/*
 * Support view on VentureOS (December 2026). What a member does in VentureOS is private between them and ScaleGate: their
 * group's officers cannot see it. Oxi's own staff can, as an Oxi admin does for every Oxi product: Oxi Admin → View as a
 * user, then "Open as them" on VentureOS. The hand-off from Membergate carries the view (the token's `sv`). VentureOS then
 * shows the member's own pages:
 *  - in a session of its own (cookie vos_sv): the admin's own VentureOS sign-in is never replaced or ended;
 *  - READ-ONLY, always: every change is refused with a clear page (there is no assist view here: applications, documents
 *    and answers are the member's own);
 *  - with the red bar on every page (the same bar as on Oxi, Membergate and Oxi Events);
 *  - ending with the view: the session belongs to the view's Membergate session (fam) and expires when the view does.
 *    "End support view" ends it everywhere (through Membergate's sign-out).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./config');
const { db } = require('./db');

const COOKIE = 'vos_sv';
const HARMLESS = /^\/(lang|oxi-lang|support-view)(\/|$)/;
const TAG = '<script src="/support-view/banner.js" defer></script>';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mac = (s) => crypto.createHmac('sha256', config.sessionSecret).update(`vos-support-view:${s}`).digest('base64url').slice(0, 32);

/** The view named in a hand-off token, cleaned (or null). Always read-only. */
function fromClaim(sv) {
  if (!sv || typeof sv !== 'object' || !/^[0-9a-f-]{36}$/i.test(String(sv.id || ''))) return null;
  const until = new Date(sv.until);
  if (!(until.getTime() > Date.now())) return null;
  return { id: String(sv.id), mode: 'view', until: until.toISOString(), by: String(sv.by || 'Oxi admin').slice(0, 160),
    reason: String(sv.reason || '').slice(0, 500), admin: /^https?:\/\/\S+$/.test(String(sv.admin || '')) ? String(sv.admin).slice(0, 300) : '' };
}

async function start(res, personId, fam, support) {
  const s = await db.one('INSERT INTO sessions (person_id, expires_at, fam, via_gate, support) VALUES ($1, $2, $3, true, $4) RETURNING id',
    [personId, support.until, /^[0-9a-f-]{36}$/i.test(String(fam || '')) ? String(fam) : null, JSON.stringify(support)]);
  const maxAge = Math.max(60e3, new Date(support.until).getTime() - Date.now());
  res.cookie(COOKIE, jwt.sign({ sid: s.id }, config.sessionSecret, { expiresIn: Math.ceil(maxAge / 1000) }), { httpOnly: true, sameSite: 'lax', secure: config.prod, path: '/', maxAge });
}

function sidFrom(req) {
  const raw = req.cookies && req.cookies[COOKIE];
  if (!raw) return null;
  try { return jwt.verify(raw, config.sessionSecret).sid || null; } catch { return null; }
}
function clear(res) { res.clearCookie(COOKIE, { path: '/' }); }

/** After auth.load: the bar on every page and the read-only guard. */
function guard() {
  return (req, res, next) => {
    const sv = req.support;
    if (!sv) return next();
    res.set('Cache-Control', 'no-store');
    const send = res.send.bind(res);
    res.send = (body) => {
      if (typeof body === 'string' && /<\/head>/i.test(body) && !body.includes('/support-view/banner.js')) body = body.replace(/<\/head>/i, TAG + '</head>');
      return send(body);
    };
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || HARMLESS.test(req.path) || req.path === '/signout') return next();
    const text = 'This is a read-only support view: nothing is saved. A member\'s applications, documents and answers are their own; guide them to do this themselves.';
    if (req.xhr || /json/.test(String(req.get('accept') || ''))) return res.status(403).json({ ok: false, error: text, supportView: true });
    return res.status(403).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Support view</title></head>
<body style="font:16px/1.5 system-ui,sans-serif;background:#F5F3EC;margin:0"><main style="max-width:620px;margin:8vh auto;padding:24px;background:#fff;border:1px solid #E0DCD0;border-radius:18px">
<h1 style="font-size:1.3rem">Not saved: support view of ${esc((req.person && (req.person.name || req.person.email)) || 'this person')}</h1><p>${esc(text)}</p>
<p><a href="${esc(req.get('referer') || '/')}">Go back</a></p></main></body></html>`);
  };
}

const BANNER = (() => { try { return fs.readFileSync(path.join(__dirname, 'lib', 'support-view-banner.js'), 'utf8'); } catch { return ''; } })();

function routes() {
  const r = require('express').Router();
  r.get('/support-view/banner.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'no-cache').send(BANNER));
  r.get('/support-view/state', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sv = req.support;
    if (!sv) return res.json({ active: false });
    const p = req.person || {};
    res.json({ active: true, mode: sv.mode, until: sv.until, person: { name: p.name || '', email: p.email || '', phone: p.phone || '' }, staff: sv.by, reason: sv.reason,
      token: mac(`end:${req.sid}`), admin: sv.admin || '', oxi: [], members: [] });
  });
  r.post('/support-view/end', async (req, res) => {
    const sv = req.support;
    if (!sv) { clear(res); return res.redirect('/'); }
    if (String((req.body || {}).token || '') !== mac(`end:${req.sid}`)) return res.status(403).send('This form expired. Refresh the page and try again.');
    await require('./auth').endSession(req, res);
    res.redirect(sv.admin ? `${sv.admin}?ended=1` : '/');
  });
  return r;
}

module.exports = { COOKIE, fromClaim, start, sidFrom, clear, guard, routes };
