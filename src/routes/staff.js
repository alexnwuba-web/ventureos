'use strict';
/*
 * The staff console. Admins see and run everything. Reviewers see only applications assigned to them, declare any
 * conflict first, and do not see other reviewers' scores until they have sent their own. The committee sees all
 * applications and records decisions. Finance keeps the innovator tab.
 */
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { requireStaff, normEmail, validEmail } = require('../auth');
const A = require('../domain/applications');
const Q = require('../domain/questions');
const D = require('../domain/documents');
const W = require('../domain/workflow');
const S = require('../domain/scoring');
const { analyse } = require('../domain/analysis');
const { audit } = require('../lib/audit');
const mail = require('../lib/mail');
// Every outcome letter, a decline included, points the founder to OxiAcademy.
const academyLine = (declined) => (declined
  ? 'This is not the end of the road. OxiAcademy, our learning partner, has courses and clinics to help you keep building, and you are welcome to apply to VentureOS again.'
  : 'OxiAcademy, our learning partner, has courses and clinics for founders, and supports programmes such as iDICE.')
  + (config.ecosystem.oxiacademy.url ? ` ${config.ecosystem.oxiacademy.url}` : '');
const P = require('../domain/portal');
const DSC = require('../domain/discussion');
const C = require('../domain/correspondence');

const r = express.Router();
r.use('/staff', requireStaff());
// The menu shows how many partner-discussion posts this person has not read.
r.use('/staff', async (req, res, next) => {
  try { res.locals.discussUnread = await DSC.unreadTotal(req.person, req.staff); } catch (e) { res.locals.discussUnread = 0; }
  next();
});

const err = (status, message) => Object.assign(new Error(message), { status });
const isAdmin = (req) => req.staff === 'admin';
const canRun = (req) => ['admin', 'officer'].includes(req.staff);

async function settings() {
  const out = {};
  for (const s of await db.many('SELECT key, value FROM settings')) out[s.key] = s.value;
  return out;
}

/** The application, if this staff member may see it. */
async function visible(req) {
  const app = await A.byRef(req.params.ref);
  if (!app || (app.vetoed && req.staff !== 'admin')) throw err(404, 'That application was not found.');
  if (req.staff === 'reviewer') {
    const asg = await db.one('SELECT * FROM assignments WHERE application_id = $1 AND reviewer_id = $2', [app.id, req.person.id]);
    if (!asg) throw err(403, 'This application is not assigned to you.');
    app.assignment = asg;
  } else {
    app.assignment = await db.one('SELECT * FROM assignments WHERE application_id = $1 AND reviewer_id = $2', [app.id, req.person.id]);
  }
  return app;
}

r.get('/staff', async (req, res) => {
  const where = ["a.status <> 'draft'"];
  const params = [];
  // Vetoed ventures leave the active list; only administrators can see them, on request.
  where.push(req.staff === 'admin' && req.query.vetoed === '1' ? 'a.vetoed' : 'NOT a.vetoed');
  if (req.staff === 'reviewer') { params.push(req.person.id); where.push(`EXISTS (SELECT 1 FROM assignments x WHERE x.application_id = a.id AND x.reviewer_id = $${params.length})`); }
  if (req.query.status) { params.push(req.query.status); where.push(`a.status = $${params.length}`); }
  if (req.query.kind) { params.push(req.query.kind); where.push(`$${params.length} = ANY(a.kinds)`); }
  if (req.query.pillar) { params.push(req.query.pillar); where.push(`v.pillar = $${params.length}`); }
  if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(v.name ILIKE $${params.length} OR a.ref ILIKE $${params.length} OR p.email ILIKE $${params.length})`); }
  const apps = await db.many(`SELECT a.*, v.name AS venture_name, v.pillar, v.country, p.name AS applicant_name,
      (SELECT count(*) FROM assignments x WHERE x.application_id = a.id)::int AS reviewers,
      (SELECT count(*) FROM reviews rv WHERE rv.application_id = a.id AND rv.submitted_at IS NOT NULL)::int AS reviews_done,
      (SELECT round(avg(rv.total), 1) FROM reviews rv WHERE rv.application_id = a.id AND rv.submitted_at IS NOT NULL) AS avg_score
    FROM applications a JOIN ventures v ON v.id = a.venture_id JOIN people p ON p.id = a.applicant_id
    WHERE ${where.join(' AND ')} ORDER BY a.submitted_at DESC NULLS LAST LIMIT 500`, params);
  const counts = req.staff === 'reviewer' ? [] : await db.many(`SELECT status, count(*)::int AS n FROM applications GROUP BY status`);
  const drafts = req.staff === 'reviewer' ? 0 : (await db.one(`SELECT count(*)::int AS n FROM applications WHERE status = 'draft'`)).n;
  const unread = await DSC.unreadByApp(req.person, req.staff);
  res.render('staff/home', { title: 'Applications', apps, counts, drafts, q: req.query, unread });
});

r.get('/staff/a/:ref', async (req, res) => {
  const app = await visible(req);
  const answers = await A.answersOf(app.id);
  const docs = await A.documentsOf(app.id);
  const ready = await A.readiness(app, answers, docs);
  const analysis = analyse(app, answers, await settings());
  const assignments = await db.many(`SELECT x.*, p.name, p.email FROM assignments x JOIN people p ON p.id = x.reviewer_id WHERE x.application_id = $1 ORDER BY x.created_at`, [app.id]);
  let reviews = await db.many(`SELECT rv.*, p.name AS reviewer_name FROM reviews rv JOIN people p ON p.id = rv.reviewer_id WHERE rv.application_id = $1 ORDER BY rv.submitted_at NULLS LAST`, [app.id]);
  const rubrics = S.rubricsFor(app);
  const mine = reviews.filter((rv) => rv.reviewer_id === req.person.id);
  // Independent review: a reviewer sees others' scores only after sending their own.
  const sentMine = mine.length && mine.every((rv) => rv.submitted_at) && mine.length >= rubrics.length;
  const othersHidden = req.staff === 'reviewer' && !sentMine;
  if (othersHidden) reviews = mine;
  const summaries = Object.fromEntries(rubrics.map((k) => [k, S.summarise(reviews.filter((rv) => rv.rubric === k))]));
  // Messages with the founder; reviewers do not write to founders.
  const messages = req.staff === 'reviewer' ? [] : await C.thread(app);
  // Partner discussion: partners message each other about this application; the founder never sees it.
  const canDiscuss = DSC.canJoin(req.staff, app);
  const discussion = canDiscuss ? await DSC.postsOf(app.id, req.person.id) : [];
  const team = canDiscuss ? await DSC.teamOf(app.id) : [];
  const replyTo = canDiscuss && req.query.reply ? discussion.find((d) => d.id === String(req.query.reply)) || null : null;
  if (canDiscuss) await DSC.markRead(app.id, req.person.id);
  if (canDiscuss) res.locals.discussUnread = await DSC.unreadTotal(req.person, req.staff);
  const history = req.staff === 'reviewer' ? [] : await db.many(`SELECT au.*, p.name AS actor_name FROM audit au LEFT JOIN people p ON p.id = au.actor_id
    WHERE au.application_id = $1 ORDER BY au.at DESC LIMIT 200`, [app.id]);
  const reviewersAvailable = canRun(req) ? await db.many(`SELECT id, name, email, staff_role FROM people WHERE staff_role IS NOT NULL ORDER BY name`) : [];
  const cohorts = canRun(req) ? await db.many('SELECT * FROM cohorts ORDER BY created_at DESC') : [];
  const canSeeAnswers = req.staff !== 'reviewer' || (app.assignment && app.assignment.conflict === 'none');
  const meetings = canSeeAnswers ? await P.meetingsOf(app.id) : [];
  const followups = canSeeAnswers ? await P.followupsOf(app.id) : { actions: [], requests: [] };
  const scoping = req.staff === 'reviewer' ? null : await db.one('SELECT s.*, p.name AS by_name FROM scoping s LEFT JOIN people p ON p.id = s.recorded_by WHERE s.application_id = $1', [app.id]);
  res.render('staff/application', { title: `${app.venture_name} · ${app.ref}`, app, scoping, PATHWAYS, answers: canSeeAnswers ? answers : {}, canSeeAnswers, docs: canSeeAnswers ? docs : [],
    ready, analysis, assignments, reviews, meetings, followups, P, canMeet: ['admin', 'officer', 'committee'].includes(req.staff), canRun: canRun(req), mine, othersHidden, summaries, rubrics, messages, discussion, team, canDiscuss, replyTo, history, reviewersAvailable, cohorts,
    sections: Q.sectionsFor(app.kinds, app.stage), docList: D.docsFor(app.kinds, answers, app.stage), PARTS: Q.PARTS, RUBRICS: S.RUBRICS,
    // A practical challenge is for residencies; due diligence is for funding requests.
    NEXT: (W.NEXT[app.status] || []).filter((t) => (t !== 'challenge' || app.kinds.includes('residency')) && (t !== 'due_diligence' || app.kinds.some((k) => k !== 'residency'))), Q, isAdmin: isAdmin(req), notice: req.query.n || null });
});

// ── Scoping: the pathway, priorities and commercial terms agreed before work starts ──
const PATHWAYS = {
  founder_leads: 'The founder leads buyer conversations; ScaleGate advises',
  scalegate_joins: 'ScaleGate joins every meeting',
  scalegate_runs: 'ScaleGate runs the work',
};
r.post('/staff/a/:ref/scoping', async (req, res) => {
  if (!canRun(req)) throw err(403, 'Only an administrator or an officer records the scoping.');
  const app = await visible(req);
  const b = req.body || {};
  const pathway = PATHWAYS[b.pathway] ? b.pathway : null;
  const priorities = String(b.priorities || '').trim().slice(0, 4000);
  const terms = String(b.terms || '').trim().slice(0, 4000);
  const complete = b.complete === 'on';
  if (complete && (!pathway || !priorities || !terms)) throw err(400, 'To mark the scoping complete, choose the pathway and write the priorities and the commercial terms.');
  await db.query(`INSERT INTO scoping (application_id, pathway, priorities, terms, complete, recorded_by, recorded_at) VALUES ($1,$2,$3,$4,$5,$6, now())
    ON CONFLICT (application_id) DO UPDATE SET pathway = EXCLUDED.pathway, priorities = EXCLUDED.priorities, terms = EXCLUDED.terms, complete = EXCLUDED.complete, recorded_by = EXCLUDED.recorded_by, recorded_at = now()`,
  [app.id, pathway, priorities || null, terms || null, complete, req.person.id]);
  await audit(req.person.id, app.id, complete ? 'scoping.complete' : 'scoping.saved', { pathway });
  res.redirect(`/staff/a/${app.ref}?n=scoping`);
});

r.post('/staff/a/:ref/status', async (req, res) => {
  const app = await visible(req);
  const to = String(req.body.to || '');
  const note = String(req.body.note || '').trim().slice(0, 4000);
  if (to === 'info_requested' && !note) throw err(400, 'Say what information you need: the founder sees this note.');
  await A.move(app, to, req.person, note);
  // The note is filed as a numbered message; a request for information awaits the founder's reply.
  const msg = note && (to === 'info_requested' || W.isDecision(to)) ? await C.toFounder(app, req.person, note, { needsReply: to === 'info_requested' }) : null;
  const st = W.STATUSES[to];
  const lines = to === 'full_requested'
    ? [`Dear ${app.applicant_name || 'founder'},`, `Thank you for your initial submission for ${app.venture_name} (${app.ref}). We have reviewed it and would like to proceed.`,
      ...(note ? [note] : []),
      'Your application is now open for the full documentation: the remaining questions and documents, including the business background questionnaire, financial statements and tax returns. Sign in to see exactly what is needed, then send it when complete.']
    : to === 'info_requested'
    ? [`Dear ${app.applicant_name || 'founder'},`, `We need more information on your application ${app.ref} (${app.venture_name}):`, note, 'Your application is open again for changes. Update it and send it back to us.',
      `Our reference: ${msg.ref}. To answer this message or send files, use "Reply" next to ${msg.ref} in VentureOS so your answer and attachments are kept with your application.`]
    : [`Dear ${app.applicant_name || 'founder'},`, `Your application ${app.ref} (${app.venture_name}) has moved to: ${st.founder}.`, ...(note && W.isDecision(to) ? [note] : []),
      ...(W.isDecision(to) ? [academyLine(to === 'declined')] : [])];
  await mail.send({ replyTo: mail.officer(req.person), to: app.applicant_email, subject: `${msg ? '[' + msg.ref + '] ' : ''}VentureOS ${app.ref}: ${st.founder}`, lines,
    link: msg && msg.needs_reply ? { label: `Reply to ${msg.ref}`, url: `${config.baseUrl}/my/a/${app.ref}?reply=${msg.id}#messages` } : { label: 'See your application', url: `${config.baseUrl}/my/a/${app.ref}` } });
  res.redirect(`/staff/a/${app.ref}?n=moved`);
});

r.post('/staff/a/:ref/assign', requireStaff('admin', 'officer'), async (req, res) => {
  const app = await visible(req);
  const reviewer = await db.one('SELECT * FROM people WHERE id = $1 AND staff_role IS NOT NULL', [req.body.reviewer]);
  if (!reviewer) throw err(400, 'Choose a member of staff.');
  if (reviewer.id === app.applicant_id) throw err(400, 'The applicant cannot review their own application.');
  await db.query('INSERT INTO assignments (application_id, reviewer_id, assigned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [app.id, reviewer.id, req.person.id]);
  await audit(req.person.id, app.id, 'reviewer.assigned', { reviewer: reviewer.email });
  await mail.send({ to: reviewer.email, subject: `Please review ${app.venture_name} (${app.ref})`,
    lines: [`You have been asked to review ${app.venture_name} (${app.ref}).`, 'First declare whether you have any conflict of interest. If you know the founders, say so and do not score.'],
    link: { label: 'Open the application', url: `${config.baseUrl}/staff/a/${app.ref}` } });
  res.redirect(`/staff/a/${app.ref}#reviews`);
});

r.post('/staff/a/:ref/unassign', requireStaff('admin', 'officer'), async (req, res) => {
  const app = await visible(req);
  await db.query('DELETE FROM assignments WHERE application_id = $1 AND reviewer_id = $2', [app.id, req.body.reviewer]);
  await audit(req.person.id, app.id, 'reviewer.removed', { reviewer: req.body.reviewer });
  res.redirect(`/staff/a/${app.ref}#reviews`);
});

r.post('/staff/a/:ref/conflict', async (req, res) => {
  const app = await visible(req);
  if (!app.assignment) throw err(403, 'This application is not assigned to you.');
  const conflict = req.body.none === 'yes' ? 'none' : String(req.body.reason || '').trim().slice(0, 1000);
  if (!conflict) throw err(400, 'Describe the conflict, or confirm you have none.');
  await db.query('UPDATE assignments SET conflict = $3 WHERE application_id = $1 AND reviewer_id = $2', [app.id, req.person.id, conflict]);
  await audit(req.person.id, app.id, conflict === 'none' ? 'conflict.none' : 'conflict.declared', conflict === 'none' ? null : { reason: conflict });
  res.redirect(`/staff/a/${app.ref}#reviews`);
});

r.post('/staff/a/:ref/review', async (req, res) => {
  const app = await visible(req);
  if (!app.assignment || app.assignment.conflict !== 'none') throw err(403, 'Declare that you have no conflict of interest before scoring.');
  const rubric = String(req.body.rubric || '');
  if (!S.rubricsFor(app).includes(rubric) || !S.RUBRICS[rubric]) throw err(400, 'Unknown rubric.');
  const existing = await db.one('SELECT * FROM reviews WHERE application_id = $1 AND reviewer_id = $2 AND rubric = $3', [app.id, req.person.id, rubric]);
  if (existing && existing.submitted_at) throw err(409, 'You have already sent this review.');
  const scores = {};
  for (const c of S.RUBRICS[rubric].criteria) {
    const v = req.body.scores && req.body.scores[c.key];
    if (v !== undefined && v !== '') scores[c.key] = Math.max(0, Math.min(5, Number(v)));
  }
  const total = S.total(rubric, scores);
  const send = req.body.send === 'yes';
  const recommendation = ['advance', 'hold', 'decline'].includes(req.body.recommendation) ? req.body.recommendation : null;
  if (send && (total === null || !recommendation)) throw err(400, 'Score every criterion and choose a recommendation before sending.');
  if (send && rubric === 'triage' && scores.traction > 3 && String(req.body.comments || '').trim().length < 20) throw err(400, 'A traction score above 3 needs the evidence noted in your comments.');
  await db.query(`INSERT INTO reviews (application_id, reviewer_id, rubric, scores, total, recommendation, comments, submitted_at, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7, CASE WHEN $8 THEN now() END, now())
    ON CONFLICT (application_id, reviewer_id, rubric) DO UPDATE SET scores = EXCLUDED.scores, total = EXCLUDED.total, recommendation = EXCLUDED.recommendation,
      comments = EXCLUDED.comments, submitted_at = EXCLUDED.submitted_at, updated_at = now()`,
  [app.id, req.person.id, rubric, scores, total, recommendation, String(req.body.comments || '').slice(0, 6000), send]);
  await audit(req.person.id, app.id, send ? 'review.sent' : 'review.saved', { rubric, total });
  res.redirect(`/staff/a/${app.ref}?n=${send ? 'review-sent' : 'review-saved'}#reviews`);
});

// ── Partner discussion ──
r.post('/staff/a/:ref/discuss', async (req, res) => {
  const app = await visible(req);
  if (!DSC.canJoin(req.staff, app)) throw err(403, 'You cannot take part in the discussion on this application.');
  const body = String(req.body.body || '').trim().slice(0, 6000);
  if (!body) return res.redirect(`/staff/a/${app.ref}#discussion`);
  const team = await DSC.teamOf(app.id);
  // "Everyone" sends to every partner on the application; otherwise to the partners ticked.
  const notify = req.body.everyone === 'yes' ? team.map((t) => t.id) : req.body['notify[]'] || req.body.notify;
  const { message, recipients } = await DSC.post(app, req.person, { body, replyTo: req.body.reply_to || null, notify });
  await audit(req.person.id, app.id, 'note', { to: recipients.map((t) => t.name || t.email) });
  for (const t of recipients) {
    await mail.send({ to: t.email, replyTo: mail.officer(req.person), subject: `Partner discussion: ${app.venture_name} (${app.ref})`,
      lines: [`${t.name ? 'Dear ' + t.name.split(' ')[0] + ',' : 'Hello,'}`, `${req.person.name || req.person.email} wrote about ${app.venture_name} (${app.ref}):`, body,
        'Only ScaleGate partners can see this discussion; the founder cannot. Please reply in VentureOS so the whole team sees it.'],
      link: { label: 'Reply in VentureOS', url: `${config.baseUrl}/staff/a/${app.ref}?reply=${message.id}#discussion` } });
  }
  res.redirect(`/staff/a/${app.ref}?n=posted#discussion`);
});

r.get('/staff/discussions', async (req, res) => {
  const list = await DSC.inbox(req.person, req.staff);
  res.render('staff/discussions', { title: 'Partner discussions', list });
});

r.post('/staff/a/:ref/message', async (req, res) => {
  const app = await visible(req);
  const body = String(req.body.body || '').trim().slice(0, 4000);
  // Reviewers talk with partners in the discussion, never with founders.
  if (req.staff === 'reviewer') throw err(403, 'Reviewers use the partner discussion; only officers write to founders.');
  if (body && req.body.internal === 'yes') {
    await db.query('INSERT INTO messages (application_id, author_id, body, internal) VALUES ($1,$2,$3,true)', [app.id, req.person.id, body]);
    await audit(req.person.id, app.id, 'note', null);
  } else if (body) {
    const m = await C.toFounder(app, req.person, body, { needsReply: req.body.no_reply !== 'yes' });
    await audit(req.person.id, app.id, 'message', { ref: m.ref });
    await A.markAnswered(app.id);
    await mail.send({ replyTo: mail.officer(req.person), to: app.applicant_email, subject: `[${m.ref}] A message about your VentureOS application ${app.ref}`,
      lines: [`Dear ${app.applicant_name || 'founder'},`, body, `Our reference: ${m.ref}.`,
        ...(m.needs_reply ? [`Please answer using "Reply" next to ${m.ref} in VentureOS. You can attach files there, and they are kept with your application's documents.`] : [])],
      link: { label: m.needs_reply ? `Reply to ${m.ref}` : 'Open in VentureOS', url: `${config.baseUrl}/my/a/${app.ref}?reply=${m.id}#messages` } });
  }
  res.redirect(`/staff/a/${app.ref}#messages`);
});

// Officers can mark a message as no longer waiting for the founder (for example, answered by phone).
r.post('/staff/a/:ref/message/:id/settle', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const app = await visible(req);
  await db.query('UPDATE messages SET needs_reply = $3 WHERE id = $1 AND application_id = $2 AND NOT internal', [req.params.id, app.id, req.body.reopen === 'yes']);
  res.redirect(`/staff/a/${app.ref}#messages`);
});

r.post('/staff/a/:ref/documents/:id', requireStaff('admin', 'officer'), async (req, res) => {
  const app = await visible(req);
  const status = ['received', 'accepted', 'rejected'].includes(req.body.status) ? req.body.status : 'received';
  await db.query('UPDATE documents SET status = $3, note = $4 WHERE id = $1 AND application_id = $2', [req.params.id, app.id, status, String(req.body.note || '').slice(0, 1000) || null]);
  await audit(req.person.id, app.id, 'document.' + status, { id: req.params.id });
  res.redirect(`/staff/a/${app.ref}#documents`);
});

r.post('/staff/a/:ref/cohort', requireStaff('admin', 'officer'), async (req, res) => {
  const app = await visible(req);
  await db.query('UPDATE applications SET cohort_id = $2 WHERE id = $1', [app.id, req.body.cohort || null]);
  await audit(req.person.id, app.id, 'cohort', { cohort: req.body.cohort || null });
  res.redirect(`/staff/a/${app.ref}`);
});

// ── The integrity veto: no reason is asked for or recorded ──
r.post('/staff/a/:ref/veto', requireStaff('admin'), async (req, res) => {
  const app = await visible(req);
  const on = req.body.on === 'yes';
  await db.query('UPDATE applications SET vetoed = $2, vetoed_at = CASE WHEN $2 THEN now() END WHERE id = $1', [app.id, on]);
  await audit(req.person.id, app.id, on ? 'veto.set' : 'veto.lifted', null);
  res.redirect(on ? '/staff' : `/staff/a/${app.ref}`);
});

// ── Meetings, follow-ups and document requests ──
const canMeet = requireStaff('admin', 'officer', 'committee');
r.post('/staff/a/:ref/meetings', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.invite(app, req.person, req.body);
  await A.markAnswered(app.id);
  res.redirect(`/staff/a/${app.ref}?n=invited#meetings`);
});
r.post('/staff/a/:ref/meetings/:id', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.update(app, req.person, req.params.id, req.body);
  res.redirect(`/staff/a/${app.ref}#meetings`);
});
r.get('/staff/a/:ref/meetings/:id/invite.ics', async (req, res) => {
  const app = await visible(req);
  const m = await P.meeting(app, req.params.id);
  res.set('Content-Type', 'text/calendar; charset=utf-8').set('Content-Disposition', 'attachment; filename="ventureos-meeting.ics"').send(P.ics(m, app));
});
r.post('/staff/a/:ref/actions', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.addAction(app, req.person, req.body);
  res.redirect(`/staff/a/${app.ref}#followups`);
});
r.post('/staff/a/:ref/actions/:id', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.setActionDone(app, req.person, req.params.id, req.body.done === 'yes');
  res.redirect(`/staff/a/${app.ref}#followups`);
});
r.post('/staff/a/:ref/requests', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.requestDocument(app, req.person, req.body);
  res.redirect(`/staff/a/${app.ref}#followups`);
});
r.post('/staff/a/:ref/requests/:id', canMeet, async (req, res) => {
  const app = await visible(req);
  await P.setRequestStatus(app, req.person, req.params.id, req.body.status);
  res.redirect(`/staff/a/${app.ref}#followups`);
});

r.get('/staff/meetings', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const meetings = await db.many(`SELECT m.*, a.ref, v.name AS venture_name, p.name AS applicant_name FROM meetings m JOIN applications a ON a.id = m.application_id
    JOIN ventures v ON v.id = a.venture_id JOIN people p ON p.id = a.applicant_id
    WHERE m.starts_at > now() - interval '30 days' ORDER BY m.starts_at`);
  const openActions = await db.many(`SELECT x.*, a.ref, v.name AS venture_name FROM actions x JOIN applications a ON a.id = x.application_id JOIN ventures v ON v.id = a.venture_id
    WHERE x.done_at IS NULL ORDER BY x.due_on NULLS LAST, x.created_at LIMIT 200`);
  const openRequests = await db.many(`SELECT r.*, a.ref, v.name AS venture_name FROM document_requests r JOIN applications a ON a.id = r.application_id JOIN ventures v ON v.id = a.venture_id
    WHERE r.status IN ('open','received') ORDER BY r.status DESC, r.due_on NULLS LAST LIMIT 200`);
  res.render('staff/meetings', { title: 'Meetings and follow-ups', meetings, openActions, openRequests, P });
});

// ── The front page: projects that interest us ──
r.get('/staff/site', requireStaff('admin'), async (req, res) => {
  res.render('staff/site', { title: 'Front page', interests: await db.many('SELECT * FROM interests ORDER BY sort, title'),
    campuses: await db.many('SELECT * FROM campuses ORDER BY sort, name') });
});
r.post('/staff/site/campuses', requireStaff('admin'), async (req, res) => {
  const t = (v, n) => String(v || '').trim().slice(0, n);
  const status = ['design', 'renovation', 'open', 'planned'].includes(req.body.status) ? req.body.status : 'design';
  const f = [t(req.body.name, 120), t(req.body.city, 80) || null, t(req.body.country, 80) || null, status, t(req.body.summary, 2000), t(req.body.spaces, 4000) || null,
    t(req.body.capacity, 300) || null, t(req.body.opens, 120) || null, Number(req.body.sort) || 100];
  if (req.body.delete === 'yes' && req.body.id) {
    await db.query('UPDATE cohorts SET campus_id = NULL WHERE campus_id = $1', [req.body.id]);
    await db.query('DELETE FROM campuses WHERE id = $1', [req.body.id]);
  } else {
    if (!f[0]) throw err(400, 'Give the campus a name.');
    if (req.body.id) await db.query(`UPDATE campuses SET name = $2, city = $3, country = $4, status = $5, summary = $6, spaces = $7, capacity = $8, opens = $9, sort = $10,
      visible = $11, updated_at = now() WHERE id = $1`, [req.body.id, ...f, req.body.visible === 'yes']);
    else await db.query('INSERT INTO campuses (name, city, country, status, summary, spaces, capacity, opens, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', f);
  }
  await audit(req.person.id, null, 'site.campuses', { name: f[0] });
  res.redirect('/staff/site#campuses');
});
r.post('/staff/site/interests', requireStaff('admin'), async (req, res) => {
  const t = (v, n) => String(v || '').trim().slice(0, n);
  const pillar = ['make', 'grow', 'create', 'scalegate'].includes(req.body.pillar) ? req.body.pillar : null;
  if (req.body.delete === 'yes' && req.body.id) {
    await db.query('DELETE FROM interests WHERE id = $1', [req.body.id]);
  } else if (req.body.id) {
    await db.query('UPDATE interests SET title = $2, body = $3, pillar = $4, support = $5, sort = $6, visible = $7, updated_at = now() WHERE id = $1',
      [req.body.id, t(req.body.title, 120) || 'Untitled', t(req.body.body, 600), pillar, t(req.body.support, 120) || null, Number(req.body.sort) || 100, req.body.visible === 'yes']);
  } else {
    if (!t(req.body.title, 120)) throw err(400, 'Give the project area a title.');
    await db.query('INSERT INTO interests (title, body, pillar, support, sort) VALUES ($1,$2,$3,$4,$5)', [t(req.body.title, 120), t(req.body.body, 600), pillar, t(req.body.support, 120) || null, Number(req.body.sort) || 100]);
  }
  await audit(req.person.id, null, 'site.interests', { title: req.body.title });
  res.redirect('/staff/site');
});

// ── Partner enquiries ──
r.get('/staff/partners', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const list = await db.many(`SELECT * FROM partner_enquiries ORDER BY (status IN ('new','contacted','in_discussion')) DESC, created_at DESC LIMIT 300`);
  res.render('staff/partners', { title: 'Partner enquiries', list, PARTNER_INTERESTS: require('./public').PARTNER_INTERESTS });
});
r.post('/staff/partners/:id', requireStaff('admin', 'officer'), async (req, res) => {
  const status = ['new', 'contacted', 'in_discussion', 'agreed', 'closed'].includes(req.body.status) ? req.body.status : 'new';
  await db.query('UPDATE partner_enquiries SET status = $2, staff_note = $3, updated_at = now() WHERE id = $1', [req.params.id, status, String(req.body.staff_note || '').slice(0, 2000) || null]);
  await audit(req.person.id, null, 'partner.updated', { id: req.params.id, status });
  res.redirect('/staff/partners');
});

// ── People ──
const ST = require('../domain/staff');
const peopleBack = (msg, ok) => `/staff/people?${ok ? 'ok' : 'e'}=${encodeURIComponent(msg)}`;
const clean = (v, n = 120) => String(v || '').trim().slice(0, n);
async function invitation(p, role, by) {
  await mail.send({ to: p.email, replyTo: mail.officer(by), subject: `You have been added to VentureOS as ${ST.label(role)}`,
    lines: [`Dear ${p.name || 'colleague'},`, `${by.name || 'An administrator'} has added you to VentureOS, ScaleGate Africa's applications platform, as ${ST.label(role)}${p.staff_title ? ` (${p.staff_title})` : ''}.`,
      `${ST.label(role)}: ${ST.ROLES[role].summary}`,
      'There is no password: sign in with this email address and we will send you a six-digit code.'],
    link: { label: 'Sign in to VentureOS', url: `${config.baseUrl}/signin?next=/staff` } });
}
// The last active administrator cannot be removed, suspended or changed to another role.
async function lastAdmin(id) {
  const r = await db.one(`SELECT count(*)::int AS n FROM people WHERE staff_role = 'admin' AND staff_active AND id <> $1`, [id]);
  const me = await db.one(`SELECT staff_role, staff_active FROM people WHERE id = $1`, [id]);
  return me && me.staff_role === 'admin' && me.staff_active && r.n === 0;
}

r.get('/staff/people', requireStaff('admin'), async (req, res) => {
  const staff = await db.many(`SELECT p.*, (SELECT count(*) FROM assignments x WHERE x.reviewer_id = p.id)::int AS assigned
    FROM people p WHERE staff_role IS NOT NULL ORDER BY staff_active DESC, array_position(ARRAY['admin','officer','committee','reviewer','finance'], staff_role), name`);
  const founders = await db.one(`SELECT count(*)::int AS n FROM people WHERE staff_role IS NULL`);
  const log = await db.many(`SELECT au.*, a.name AS actor_name, t.name AS target_name, t.email AS target_email FROM audit au
    LEFT JOIN people a ON a.id = au.actor_id LEFT JOIN people t ON t.id::text = au.detail->>'id'
    WHERE au.action LIKE 'staff.%' ORDER BY au.at DESC LIMIT 15`);
  res.render('staff/people', { title: 'Staff console', staffList: staff, founders: founders.n, log, ST, editing: req.query.edit || null,
    error: req.query.e || null, ok: req.query.ok || null });
});
r.post('/staff/people', requireStaff('admin'), async (req, res) => {
  const email = normEmail(req.body.email);
  const role = ST.isRole(req.body.role) ? req.body.role : null;
  if (!validEmail(email) || !role) return res.redirect(peopleBack('Give a valid email address and a role.'));
  const p = await db.one(`INSERT INTO people (email, name, staff_role, staff_title, staff_office, staff_active, staff_since) VALUES ($1,$2,$3,$4,$5,true,now())
    ON CONFLICT (email) DO UPDATE SET staff_role = EXCLUDED.staff_role, staff_title = COALESCE(NULLIF(EXCLUDED.staff_title, ''), people.staff_title),
      staff_office = COALESCE(NULLIF(EXCLUDED.staff_office, ''), people.staff_office), staff_active = true, staff_since = COALESCE(people.staff_since, now()),
      name = CASE WHEN people.name = '' THEN EXCLUDED.name ELSE people.name END RETURNING *`,
  [email, clean(req.body.name), role, clean(req.body.title), ST.OFFICES.includes(req.body.office) ? req.body.office : null]);
  await audit(req.person.id, null, 'staff.added', { id: p.id, email, role });
  await invitation(p, role, req.person);
  res.redirect(peopleBack(`${p.name || email} added as ${ST.label(role)} and emailed a sign-in link.`, true));
});
r.post('/staff/people/:id', requireStaff('admin'), async (req, res) => {
  const p = await db.one('SELECT * FROM people WHERE id = $1 AND staff_role IS NOT NULL', [req.params.id]);
  if (!p) throw err(404, 'That member of staff was not found.');
  const act = String(req.body.action || 'save');
  const self = p.id === req.person.id;
  if (act === 'save') {
    const role = ST.isRole(req.body.role) ? req.body.role : p.staff_role;
    if (role !== p.staff_role && self) return res.redirect(peopleBack('You cannot change your own role. Ask another administrator.'));
    if (role !== p.staff_role && await lastAdmin(p.id)) return res.redirect(peopleBack('This is the last active administrator. Make someone else an administrator first.'));
    await db.query('UPDATE people SET name = $2, staff_title = $3, staff_office = $4, staff_role = $5 WHERE id = $1',
      [p.id, clean(req.body.name) || p.name, clean(req.body.title) || null, ST.OFFICES.includes(req.body.office) ? req.body.office : null, role]);
    await audit(req.person.id, null, role !== p.staff_role ? 'staff.role' : 'staff.edited', { id: p.id, from: p.staff_role, role });
    return res.redirect(peopleBack(`${clean(req.body.name) || p.name || p.email} saved${role !== p.staff_role ? ` — now ${ST.label(role)}` : ''}.`, true));
  }
  if (act === 'suspend' || act === 'remove') {
    if (self) return res.redirect(peopleBack('You cannot suspend or remove yourself.'));
    if (await lastAdmin(p.id)) return res.redirect(peopleBack('This is the last active administrator. Make someone else an administrator first.'));
    if (act === 'suspend') await db.query('UPDATE people SET staff_active = false WHERE id = $1', [p.id]);
    else await db.query('UPDATE people SET staff_role = NULL, staff_active = true WHERE id = $1', [p.id]);
    await db.query('DELETE FROM sessions WHERE person_id = $1', [p.id]);
    await audit(req.person.id, null, act === 'suspend' ? 'staff.suspended' : 'staff.removed', { id: p.id, role: p.staff_role });
    return res.redirect(peopleBack(act === 'suspend' ? `${p.name || p.email} is suspended and signed out. Their work stays on record.`
      : `${p.name || p.email} is no longer staff. Their reviews and messages stay on record.`, true));
  }
  if (act === 'reactivate') {
    await db.query('UPDATE people SET staff_active = true WHERE id = $1', [p.id]);
    await audit(req.person.id, null, 'staff.reactivated', { id: p.id, role: p.staff_role });
    return res.redirect(peopleBack(`${p.name || p.email} is active again.`, true));
  }
  if (act === 'invite') {
    await invitation(p, p.staff_role, req.person);
    await audit(req.person.id, null, 'staff.invited', { id: p.id });
    return res.redirect(peopleBack(`Sign-in link sent again to ${p.email}.`, true));
  }
  throw err(400, 'Unknown action.');
});

// ── Cohorts (announced on the front page when public) ──
r.get('/staff/cohorts', requireStaff('admin', 'officer', 'committee'), async (req, res) => {
  const cohorts = await db.many(`SELECT c.*, k.name AS campus_name, (SELECT count(*) FROM applications a WHERE a.cohort_id = c.id)::int AS apps,
    (SELECT count(*) FROM applications a WHERE a.cohort_id = c.id AND a.status = 'accepted')::int AS accepted FROM cohorts c LEFT JOIN campuses k ON k.id = c.campus_id ORDER BY c.created_at DESC`);
  res.render('staff/cohorts', { title: 'Cohorts', cohorts, campuses: await db.many('SELECT id, name FROM campuses ORDER BY sort, name') });
});
function cohortFields(b) {
  const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw err(400, 'Give the cohort a name.');
  return [name, d(b.opens_on), d(b.closes_on), d(b.starts_on), Number(b.size_target) || null,
    ['planned', 'open', 'closed', 'running', 'completed'].includes(b.status) ? b.status : 'planned',
    b.campus_id || null, String(b.timing || '').trim().slice(0, 60) || null, String(b.announcement || '').trim().slice(0, 1500) || null, b.public === 'yes'];
}
r.post('/staff/cohorts', requireStaff('admin'), async (req, res) => {
  const f = cohortFields(req.body);
  await db.query('INSERT INTO cohorts (name, opens_on, closes_on, starts_on, size_target, status, campus_id, timing, announcement, public) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', f);
  await audit(req.person.id, null, 'cohort.created', { name: f[0] });
  res.redirect('/staff/cohorts');
});
r.post('/staff/cohorts/:id', requireStaff('admin'), async (req, res) => {
  const f = cohortFields(req.body);
  await db.query(`UPDATE cohorts SET name = $2, opens_on = $3, closes_on = $4, starts_on = $5, size_target = $6, status = $7, campus_id = $8, timing = $9,
    announcement = $10, public = $11 WHERE id = $1`, [req.params.id, ...f]);
  await audit(req.person.id, null, 'cohort.updated', { name: f[0] });
  res.redirect('/staff/cohorts');
});

// ── The innovator tab ──
const TAB_KINDS = { housing: 'Housing', meals: 'Meals', workspace: 'Workspace and labs', studio: 'Studio time', services: 'Venture services', uplift: 'Carrying uplift',
  sponsorship: 'Sponsorship / scholarship (credit)', repayment: 'Repayment (credit)', writeoff: 'Write-off (credit)', conversion: 'Settled or converted at a round (credit)', adjustment: 'Adjustment' };
const CREDITS = ['sponsorship', 'repayment', 'writeoff', 'conversion'];

r.get('/staff/tab', requireStaff('admin', 'finance', 'committee'), async (req, res) => {
  const ventures = await db.many(`SELECT v.*, p.name AS owner_name, coalesce(sum(t.amount), 0) AS balance, count(t.id)::int AS entries,
      (SELECT a.ref FROM applications a WHERE a.venture_id = v.id AND a.status = 'accepted' LIMIT 1) AS accepted_ref
    FROM ventures v JOIN people p ON p.id = v.owner_id LEFT JOIN tab_entries t ON t.venture_id = v.id
    WHERE EXISTS (SELECT 1 FROM applications a WHERE a.venture_id = v.id AND (a.status = 'accepted' OR 'residency' = ANY(a.kinds) AND a.status <> 'draft')) OR EXISTS (SELECT 1 FROM tab_entries t2 WHERE t2.venture_id = v.id)
    GROUP BY v.id, p.name ORDER BY v.name`);
  res.render('staff/tab-list', { title: 'Innovator tab', ventures });
});
r.get('/staff/tab/:venture', requireStaff('admin', 'finance', 'committee'), async (req, res) => {
  const v = await db.one('SELECT v.*, p.name AS owner_name, p.email AS owner_email FROM ventures v JOIN people p ON p.id = v.owner_id WHERE v.id = $1', [req.params.venture]);
  if (!v) throw err(404, 'Not found.');
  const entries = await db.many('SELECT t.*, p.name AS posted_by_name FROM tab_entries t LEFT JOIN people p ON p.id = t.posted_by WHERE t.venture_id = $1 ORDER BY t.created_at', [v.id]);
  res.render('staff/tab', { title: `Tab · ${v.name}`, venture: v, entries, TAB_KINDS, canPost: ['admin', 'finance'].includes(req.staff) });
});
r.post('/staff/tab/:venture', requireStaff('admin', 'finance'), async (req, res) => {
  const v = await db.one('SELECT * FROM ventures WHERE id = $1', [req.params.venture]);
  if (!v) throw err(404, 'Not found.');
  const kind = TAB_KINDS[req.body.kind] ? req.body.kind : null;
  let amount = Math.abs(Number(String(req.body.amount || '').replace(/[,\s]/g, '')));
  if (!kind || !Number.isFinite(amount) || !amount) throw err(400, 'Choose what the entry is for and give an amount.');
  if (CREDITS.includes(kind)) amount = -amount;
  if (kind === 'adjustment' && req.body.direction === 'credit') amount = -amount;
  await db.query('INSERT INTO tab_entries (venture_id, kind, amount, currency, period, memo, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [v.id, kind, amount, ['NGN', 'USD', 'EUR', 'GBP'].includes(req.body.currency) ? req.body.currency : 'NGN', String(req.body.period || '').slice(0, 20) || null, String(req.body.memo || '').slice(0, 500) || null, req.person.id]);
  await audit(req.person.id, null, 'tab.posted', { venture: v.id, kind, amount });
  res.redirect(`/staff/tab/${v.id}`);
});

module.exports = r;
