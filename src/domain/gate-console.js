'use strict';
/*
 * What a member sees of VentureOS inside their MemberGate console: the "my account" features, as a short feed. MemberGate
 * calls GET /api/gate/v1/console?person=<MemberGate account id>[&email=<confirmed email>] with the module key and shows
 * the items; each `path` is a VentureOS page that MemberGate opens signed in. Only the person's own items are returned,
 * and never anything staff keep to themselves (internal notes, scores, who reviews what).
 */
const { db } = require('../db');
const V = require('../lib/view');

const LINKS = [
  { label: 'Start an application', path: '/my/new', summary: 'Residency, equity, debt or a grant' },
  { label: 'ScaleGate offers', path: '/offers', summary: 'Market entry, the Startup Visa route and Grant Advisory' },
  { label: 'Services', path: '/services', summary: 'Legal, setup and advisory services from partner providers' },
  { label: 'Ask a provider', path: '/my/questions', summary: 'An anonymous question to a licensed partner' },
  { label: 'Service briefs', path: '/my/briefs', summary: 'The services you need, cleared and quoted' },
  { label: 'Plan a visit', path: '/my/visits/new', summary: 'Stay, workspace and meetings, arranged for you' },
  { label: 'Matchmaking', path: '/my/match', summary: 'Introductions to vetted businesses' },
  { label: 'Enter Africa', path: '/enter-africa', summary: 'Ask about doing business in an African country' },
  { label: 'Enter Europe', path: '/enter-europe', summary: 'Dutch Startup Visa and market entry' },
  { label: 'Events', path: '/events', summary: 'Investment presentations and meetups' },
  { label: 'My details', path: '/my/profile', summary: 'Your name, phone and country' },
];

const MATCH_STATUS = (i) => (i.both ? 'connected' : i.mine === 'declined' ? 'declined' : i.theirs === 'declined' ? 'closed' : !i.mine ? 'reply needed' : 'waiting for them');

/** The person for a MemberGate account: linked already, or (when MemberGate vouches for the email) found by email. */
async function personFor(membergateId, email) {
  let p = await db.one('SELECT * FROM people WHERE membergate_id = $1', [membergateId]);
  if (!p && email) p = await db.one('SELECT * FROM people WHERE lower(email) = lower($1) AND membergate_id IS NULL', [email]);
  return p;
}

async function feed(membergateId, email = null) {
  const out = { base_url: require('../config').baseUrl, known: false, applications: [], meetings: [], followups: [], visits: [], engagements: [], briefs: [], questions: [], matches: [], events: [], links: LINKS, counts: { to_do: 0 } };
  const p = await personFor(membergateId, email);
  if (!p) return out;
  out.known = true;

  const apps = await db.many(`SELECT a.ref, a.status, a.kinds, v.name AS venture_name,
      (SELECT count(*) FROM meetings m WHERE m.application_id = a.id AND m.status = 'proposed' AND m.starts_at > now())::int AS awaiting,
      (SELECT count(*) FROM document_requests r WHERE r.application_id = a.id AND r.status = 'open')::int AS requests,
      (SELECT count(*) FROM actions x WHERE x.application_id = a.id AND x.owner = 'founder' AND x.done_at IS NULL)::int AS actions
    FROM applications a JOIN ventures v ON v.id = a.venture_id WHERE a.applicant_id = $1 ORDER BY a.created_at DESC LIMIT 10`, [p.id]);
  for (const a of apps) {
    out.applications.push({ ref: a.ref, venture: a.venture_name, kinds: (a.kinds || []).map(V.kindLabel).join(', '), status: V.status(a.status).founder,
      awaiting: a.awaiting, open_items: a.requests + a.actions, path: `/my/a/${a.ref}` });
    out.counts.to_do += a.awaiting + a.requests + a.actions;
  }

  for (const m of await db.many(`SELECT m.title, m.starts_at, m.status, a.ref FROM meetings m JOIN applications a ON a.id = m.application_id
      WHERE a.applicant_id = $1 AND m.status IN ('proposed','accepted') AND m.starts_at > now() ORDER BY m.starts_at LIMIT 6`, [p.id])) {
    out.meetings.push({ title: m.title, starts_at: m.starts_at, needs_answer: m.status === 'proposed', path: `/my/a/${m.ref}/meetings` });
  }
  for (const x of await db.many(`SELECT x.body AS title, a.ref FROM actions x JOIN applications a ON a.id = x.application_id
      WHERE a.applicant_id = $1 AND x.owner = 'founder' AND x.done_at IS NULL ORDER BY x.due_on NULLS LAST, x.created_at LIMIT 6`, [p.id])) {
    out.followups.push({ title: x.title, kind: 'action', path: `/my/a/${x.ref}/followups` });
  }
  for (const r of await db.many(`SELECT r.title, a.ref FROM document_requests r JOIN applications a ON a.id = r.application_id
      WHERE a.applicant_id = $1 AND r.status = 'open' ORDER BY r.due_on NULLS LAST, r.created_at LIMIT 6`, [p.id])) {
    out.followups.push({ title: r.title, kind: 'document', path: `/my/a/${r.ref}/followups` });
  }

  for (const v of await db.many(`SELECT v.ref, v.status, v.arrive_on, v.depart_on, l.name AS place FROM visits v JOIN locations l ON l.id = v.location_id
      WHERE v.person_id = $1 AND v.status NOT IN ('cancelled','completed') ORDER BY v.arrive_on LIMIT 5`, [p.id])) {
    out.visits.push({ title: `${v.place}, ${V.date(v.arrive_on)} to ${V.date(v.depart_on)}`, status: v.status.replace('_', ' '), path: `/my/visits/${v.ref}` });
  }
  for (const e of await db.many(`SELECT e.ref, e.status, o.name FROM engagements e JOIN offers o ON o.code = e.offer_code WHERE e.person_id = $1 AND e.status NOT IN ('cancelled','completed') ORDER BY e.created_at DESC LIMIT 5`, [p.id])) {
    out.engagements.push({ title: `${e.name} · ${e.ref}`, status: e.status.replace('_', ' '), path: `/my/engagements/${e.ref}` });
  }
  for (const b of await db.many(`SELECT ref, country, status FROM briefs WHERE person_id = $1 AND status NOT IN ('closed','rejected') ORDER BY created_at DESC LIMIT 5`, [p.id])) {
    out.briefs.push({ title: `Service brief ${b.ref} · ${b.country}`, status: b.status.replace('_', ' '), path: `/my/briefs/${b.ref}` });
  }
  for (const q of await db.many(`SELECT q.ref, q.country, q.category, q.status, (SELECT count(*) FROM qa_answers a WHERE a.question_id = q.id AND a.review = 'approved')::int AS answers
      FROM qa_questions q WHERE q.person_id = $1 AND q.status = 'open' ORDER BY q.created_at DESC LIMIT 5`, [p.id])) {
    out.questions.push({ title: `${q.category.replace(/_/g, ' ')} · ${q.country}`, status: q.answers ? `${q.answers} answer${q.answers === 1 ? '' : 's'}` : 'waiting for an answer', path: '/my/questions' });
  }
  const profile = await db.one('SELECT id FROM match_profiles WHERE person_id = $1', [p.id]);
  if (profile) {
    for (const i of await db.many(`SELECT i.kind, i.a_id, i.a_reply, i.b_reply, o.org_name FROM introductions i
        JOIN match_profiles o ON o.id = CASE WHEN i.a_id = $1 THEN i.b_id ELSE i.a_id END WHERE i.a_id = $1 OR i.b_id = $1 ORDER BY i.created_at DESC LIMIT 5`, [profile.id])) {
      const mine = i.a_id === profile.id ? i.a_reply : i.b_reply, theirs = i.a_id === profile.id ? i.b_reply : i.a_reply;
      const m = { mine, theirs, both: mine === 'accepted' && theirs === 'accepted' };
      out.matches.push({ title: `${i.kind === 'invitation' ? 'Invitation' : 'Introduction'}: ${i.org_name}`, status: MATCH_STATUS(m), path: '/my/match' });
      if (!mine) out.counts.to_do++;
    }
  }

  const going = await db.many(`SELECT e.id FROM event_registrations x JOIN events e ON e.id = x.event_id
    WHERE (x.person_id = $1 OR lower(x.email) = lower($2)) AND NOT x.cancelled AND e.starts_at > now() AND e.status = 'scheduled'`, [p.id, p.email]);
  const goingIds = new Set(going.map((g) => g.id));
  for (const e of await db.many(`SELECT id, title, starts_at FROM events WHERE status = 'scheduled' AND public AND starts_at > now() ORDER BY starts_at LIMIT 6`)) {
    out.events.push({ title: e.title, starts_at: e.starts_at, mine: goingIds.has(e.id), path: `/events/${e.id}` });
  }
  return out;
}

module.exports = { feed, LINKS };
