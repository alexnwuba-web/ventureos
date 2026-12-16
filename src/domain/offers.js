'use strict';
/*
 * ScaleGate's offers (December 2026): the Europe market entry sprint and packages, the Startup Visa route and Grant
 * Advisory. The price list is in the `offers` table (staff can change it); every engagement copies its terms when it
 * is scoped. This file holds the rules from the two source documents:
 *   - a qualified buyer meeting is a call of at least 30 minutes with a decision maker at a buyer, distributor or
 *     importer that fits the profile, with the founder in it;
 *   - the guarantee: if the package minimum is not reached, ScaleGate keeps working at no extra cost until it is;
 *   - success fees apply only to attributable cash grants, are capped per award (the cap limits ScaleGate's fee, not
 *     the grant), fall due on receipt of the funds, and never as Lead and Project fees on one award;
 *   - a Grant Lead contract of 6+ months includes one Grant Project with no setup (4% fee and the cap still apply).
 */
const { db } = require('../db');

const err = (status, message) => Object.assign(new Error(message), { status });

const TRACKS = { europe: 'Africa to Europe: market entry', visa: 'Dutch Startup Visa route', grant: 'Grant Advisory', nigeria_in: 'Into Nigeria: market entry', nigeria_home: 'Nigeria: growing at home', africa: 'Setting up in Africa', not_sure: 'Not sure yet' };
/** The tracks that have a sprint, three packages and (in Nigeria) buyer meetings, the guarantee and shared success. */
const MARKET = ['europe', 'nigeria_in', 'nigeria_home'];
const isMarket = (track) => MARKET.includes(track);
const SPRINT_FOR = { europe: 'eu_sprint', nigeria_in: 'ng_in_sprint', nigeria_home: 'ng_home_sprint' };
/** The one route that can be added to a market entry package for a track. Europe: the Startup Visa. Nigeria: the Set-up route. */
const ROUTE_FOR = { nigeria_in: 'ng_setup' };
const STAGES = ['Idea or prototype', 'First customers', 'Selling steadily', 'Established and growing'];
const QUALIFIED_MINUTES = 30;
const PROJECT_SETUP_DEFAULT = 5000;

const STATUS = {
  scoped: ['Scoped', 'muted'], sprint: ['In the sprint', 'amber'], active: ['Active', 'green'],
  paused: ['Paused', 'muted'], completed: ['Completed', 'kind'], cancelled: ['Cancelled', 'red'],
};
const REQUEST_STATUS = { new: ['New', 'amber'], reviewing: ['Reviewing the fit', 'amber'], scoped: ['Scoped', 'green'], declined: ['Not a fit', 'muted'], closed: ['Closed', 'muted'] };

const GRANT_STEPS = [
  ['scan', 'Scan', 'Calls that fit, eligibility confirmed, a clear go or no-go before any writing.'],
  ['structure', 'Structure', 'Objectives, work packages, budget logic and timeline.'],
  ['write', 'Write', 'The draft, to the depth the package sets, built on the founder\'s facts.'],
  ['submit', 'Submit', 'Annexes, final checks and the pack for the founder\'s signature.'],
  ['follow_up', 'Follow-up', 'Funder questions, the decision, and the next call.'],
];
const STEP_LABEL = Object.fromEntries(GRANT_STEPS.map((s) => [s[0], s[1]]));
const FILE_STATUS = { pipeline: ['In progress', 'amber'], submitted: ['Submitted', 'kind'], awarded: ['Awarded', 'green'], rejected: ['Not funded', 'muted'], withdrawn: ['Withdrawn', 'muted'] };

/** What the founder keeps deciding, and what ScaleGate runs (Grant Advisory, page 2). Shown on the public page. */
const OWNERSHIP = {
  scalegate: [
    ['Opportunity map', 'Calls that fit, when they close, and a clear go or no-go before effort is spent.'],
    ['Structure', 'Objectives, work packages, budget logic.'],
    ['Submission pack', 'Annexes, final checks, ready to file.'],
    ['Follow-up', 'Funder questions, deadlines, next call.'],
    ['Partner gaps', 'Mapped, with partners initiated or introduced where needed.'],
    ['Drafting, to the depth agreed', 'Within the writing packages; mapping-only work stays map-only.'],
    ['LOIs and timeline', 'Partner letters drafted; the consortium kept on the call\'s timeline.'],
  ],
  founder: [
    ['Strategy choices', 'Which funding to pursue, and what to leave.'],
    ['Facts and data', 'Figures, evidence and team details.'],
    ['Signatures', 'Declarations, LOIs and legal sign-off.'],
    ['Partner choices', 'Who joins, and the commercial terms between partners.'],
  ],
};

const SPRINT_ITEMS = ['EU buyer list (buyer profile and 100 named buyers)', 'EU rules checklist (certificates, labels, data and import rules)', 'Euro price list (checked against competitors)', 'Sales deck (ready to send to European buyers)'];
const NG_SPRINT_ITEMS = ['Nigerian buyer list (buyer profile and 100 named buyers, distributors and retailers)', 'Nigeria rules checklist (registrations, product approvals, import, customs, tax and data rules)', 'Naira price list (checked against local competitors, with foreign exchange exposure)', 'Sales deck (ready to send to Nigerian buyers)'];
const NG_HOME_SPRINT_ITEMS = ['Buyer and channel list (buyer profile and 100 named buyers, distributors and retailers)', 'Compliance checklist (registrations, certificates and approvals: what you have and what is missing)', 'Price list and margins (checked against competitors, with unit economics)', 'Sales and investor deck (ready to send)'];
const SPRINT_ITEMS_FOR = { eu_sprint: SPRINT_ITEMS, ng_in_sprint: NG_SPRINT_ITEMS, ng_home_sprint: NG_HOME_SPRINT_ITEMS };
const NG_SETUP_ITEMS = ['Company registered with the Corporate Affairs Commission, and tax registrations (partner lawyer or accountant)', 'Product registration with the regulators the product needs, such as NAFDAC and SON', 'Investment registration, business permit and expatriate quota for the founder and team', 'Corporate bank account, capital importation and foreign exchange requirements in place', 'Any sector licence applied for and tracked', 'Cleared to trade: ScaleGate coordinator confirms every step and every partner is complete'];
const VISA_ITEMS = ['Selection: impact framework scored and evidence checked', 'Startup Visa file and business plan prepared', 'RVO advice on innovation and IND application', 'Dutch company opened (free help; notary and accountant fees paid by the founder)', 'Monthly mentoring sessions scheduled', 'Introduced to the Dutch and European ecosystem and the founder peer group'];

// ── the price list ──
const list = (track) => db.many(`SELECT * FROM offers WHERE active ${track ? 'AND track = $1' : ''} ORDER BY sort`, track ? [track] : []);
const byCode = (code) => db.one('SELECT * FROM offers WHERE code = $1', [code]);
const price = (o, full) => (o.price === null || o.price === undefined ? (o.setup_fee > 0 ? `${full(o.setup_fee)} setup` : 'On request') : `${o.price_from ? 'from ' : ''}${full(o.price)}`);
/** A price in its own currency: euro for Europe and for foreign businesses in Nigeria, naira for Nigerian companies at home. */
const money = (n, currency, full) => (currency === 'NGN' ? '\u20a6' : currency === 'EUR' ? '\u20ac' : `${currency} `) + full(n);
const unit = (o) => (o.price === null || o.price === undefined ? '' : o.price_unit === 'once' ? 'once' : 'a month');

// ── engagements ──
async function nextRef(seq, prefix) {
  const n = await db.one(`SELECT nextval('${seq}') AS n`);
  return `${prefix}-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`;
}
const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);

/** Scopes an engagement from the price list. Terms are copied, so later price changes do not touch it. */
async function create({ person, offerCode, withVisa = false, withRoute = false, withSprint = false, request = null, application = null, company = null, startedOn = null, termMonths = null, monthlyFee = null, termsNote = null, actor = null }) {
  const o = await byCode(offerCode);
  if (!o || o.kind === 'sprint') throw err(400, 'Choose a package, the Startup Visa route or a Grant Advisory tier.');
  if (withVisa && o.track !== 'europe') throw err(400, 'The Startup Visa route can be combined only with a market entry package.');
  if (withRoute && !(ROUTE_FOR[o.track] && o.kind === 'package')) throw err(400, 'The Nigeria Set-up route can be combined only with a Nigeria market entry package for a foreign business.');
  if (withSprint && !(isMarket(o.track) && o.kind === 'package')) throw err(400, 'The sprint belongs to the market entry packages.');
  const sprint = withSprint ? await byCode(SPRINT_FOR[o.track]) : null;
  const visa = withVisa ? await byCode('startup_visa') : null;
  const route = withRoute ? await byCode(ROUTE_FOR[o.track]) : null;
  const fee = monthlyFee !== null ? monthlyFee : (o.price === null ? null : Number(o.price) + (visa ? Number(visa.price) : 0) + (route ? Number(route.price) : 0));
  const status = sprint ? 'sprint' : 'scoped';
  const ref = await nextRef('engagement_seq', 'EN');
  const e = await db.one(`INSERT INTO engagements (ref, person_id, application_id, request_id, company, offer_code, with_visa, with_route, status, started_on, term_months, monthly_fee, setup_fee, sprint_fee, currency,
      success_pct, success_cap, meetings_min, meetings_max, terms_note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
  [ref, person.id, application, request ? request.id : null, company, o.code, !!withVisa, route ? route.code : null, status, day(startedOn), num(termMonths) || o.term_months, fee, 0, sprint ? sprint.price : 0, o.currency,
    o.success_pct, o.success_cap, o.meetings_min, o.meetings_max, termsNote, actor ? actor.id : null]);
  let n = 0;
  if (sprint) for (const label of SPRINT_ITEMS_FOR[sprint.code] || SPRINT_ITEMS) await db.query(`INSERT INTO engagement_items (engagement_id, group_key, label, sort) VALUES ($1,'sprint',$2,$3)`, [e.id, label, n++]);
  if (withVisa || o.code === 'startup_visa') for (const label of VISA_ITEMS) await db.query(`INSERT INTO engagement_items (engagement_id, group_key, label, sort) VALUES ($1,'visa',$2,$3)`, [e.id, label, n++]);
  if (withRoute || o.code === 'ng_setup') for (const label of NG_SETUP_ITEMS) await db.query(`INSERT INTO engagement_items (engagement_id, group_key, label, sort) VALUES ($1,'route',$2,$3)`, [e.id, label, n++]);
  return e;
}

const byRef = (ref) => db.one('SELECT e.*, o.name AS offer_name, o.track, o.kind AS offer_kind, o.grants_max, o.grants_min, o.fairs, o.investor_intros, p.name AS person_name, p.email AS person_email FROM engagements e JOIN offers o ON o.code = e.offer_code JOIN people p ON p.id = e.person_id WHERE e.ref = $1', [String(ref || '').toUpperCase()]);

// ── buyer meetings and the guarantee ──
const qualified = (m) => Number(m.minutes) >= QUALIFIED_MINUTES && !!m.decision_maker && !!m.fits_profile && !!m.founder_present;
/** Why a logged meeting does not count yet. */
function whyNot(m) {
  const w = [];
  if (Number(m.minutes) < QUALIFIED_MINUTES) w.push(`under ${QUALIFIED_MINUTES} minutes`);
  if (!m.decision_maker) w.push('no decision maker');
  if (!m.fits_profile) w.push('does not fit the profile');
  if (!m.founder_present) w.push('founder not in the call');
  return w;
}
const monthKey = (d) => { const x = new Date(d); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
const monthsBetween = (from, to) => { const a = new Date(from), b = new Date(to); return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth(); };

/**
 * Qualified meetings against the package, month by month, from the start date. The minimum is per month; a month in
 * which it is missed is owed (surplus from other months counts). `owed` is the number of qualified meetings ScaleGate
 * still has to deliver at no extra cost, over the months that have fully passed.
 */
function meetingStats(e, meetings, now = new Date()) {
  const min = e.meetings_min || 0, max = e.meetings_max || 0;
  const start = e.started_on ? new Date(e.started_on) : null;
  const q = meetings.filter(qualified);
  const months = {};
  for (const m of meetings) { const k = monthKey(m.held_on); (months[k] = months[k] || { key: k, held: 0, qualified: 0 }).held++; if (qualified(m)) months[k].qualified++; }
  const nowKey = monthKey(now);
  if (start) { for (let i = 0; i <= Math.min(monthsBetween(start, now), (e.term_months || 6) - 1); i++) { const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)); const k = monthKey(d); months[k] = months[k] || { key: k, held: 0, qualified: 0 }; } }
  const rows = Object.values(months).sort((a, b) => (a.key < b.key ? -1 : 1)).map((m) => ({ ...m, current: m.key === nowKey, met: m.qualified >= min, aim: m.qualified >= max && max > 0 }));
  const passed = start ? Math.max(0, Math.min(e.term_months || 6, monthsBetween(start, now))) : 0; // fully passed months
  const owed = min && start ? Math.max(0, min * passed - q.length) : 0;
  return { min, max, total: meetings.length, qualified: q.length, months: rows, passed, owed, thisMonth: (months[nowKey] || { qualified: 0 }).qualified };
}

// ── grants and success fees ──
/** Is the one included Grant Project still unused on a Grant Lead contract? */
async function projectSetupFor(e) {
  const setup = Number((await byCode('grant_project')).setup_fee || PROJECT_SETUP_DEFAULT);
  if (e.offer_code === 'grant_lead' && (e.term_months || 0) >= 6) {
    const n = await db.one(`SELECT count(*)::int AS n FROM grant_files WHERE engagement_id = $1 AND kind = 'project'`, [e.id]);
    return n.n === 0 ? 0 : setup;
  }
  return setup;
}

/** Adds a grant file with the right fee basis. Throws when the package does not allow it. */
async function addGrantFile(e, b) {
  const kind = b.kind === 'project' ? 'project' : 'application';
  if (e.track === 'grant' && e.offer_code === 'grant_scout' && kind === 'project') throw err(400, 'Grant Scout is mapping only. Offer Grant Lead or Grant Project for a large file.');
  if (kind === 'project' && !['grant_lead', 'grant_project', 'grant_cowrite'].includes(e.offer_code)) throw err(400, 'A large project is led under Grant Lead or Grant Project.');
  if (kind === 'project' && e.offer_code === 'grant_cowrite') throw err(400, 'Co-Write is for applications the founder leads. A large file is led under Grant Lead or Grant Project.');
  if (kind === 'application' && e.offer_code === 'grant_project') throw err(400, 'Grant Project is one named large file. Add it as a project.');
  const name = String(b.name || '').trim().slice(0, 200);
  if (!name) throw err(400, 'Name the call or project.');
  let pct = null, cap = null, setup = 0;
  if (isMarket(e.track)) { pct = e.success_pct; cap = null; } // package: 10% of grants won with the founder, no cap stated
  else if (kind === 'project') { const p = await byCode('grant_project'); pct = p.success_pct; cap = p.success_cap; setup = await projectSetupFor(e); }
  else if (e.offer_code !== 'grant_scout') { pct = e.success_pct; cap = e.success_cap; }
  return db.one(`INSERT INTO grant_files (engagement_id, name, funder, call_ref, closes_on, kind, amount_requested, fee_pct, fee_cap, setup_fee, note, decision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
  [e.id, name, String(b.funder || '').trim().slice(0, 200) || null, String(b.call_ref || '').trim().slice(0, 120) || null, day(b.closes_on), kind, num(b.amount_requested), pct, cap, setup, String(b.note || '').trim().slice(0, 1000) || null, e.offer_code === 'grant_project' ? 'go' : 'pending']);
}

/** ScaleGate's success fee on one grant file, and whether it is due. */
function successFee(f) {
  if (f.status !== 'awarded' || f.fee_pct === null || f.fee_pct === undefined) return { fee: 0, due: false, why: f.fee_pct ? null : 'No success fee on this tier.' };
  if (f.award_type !== 'cash') return { fee: 0, due: false, why: 'Tax credits and in-kind support carry no success fee.' };
  if (!f.attributable) return { fee: 0, due: false, why: 'Not attributable to ScaleGate\'s work.' };
  const raw = (Number(f.amount_awarded) || 0) * Number(f.fee_pct) / 100;
  const fee = f.fee_cap ? Math.min(raw, Number(f.fee_cap)) : raw;
  return { fee: Math.round(fee * 100) / 100, due: !!f.funds_received_on, capped: !!f.fee_cap && raw > Number(f.fee_cap), why: f.funds_received_on ? null : 'Falls due when the grant funds are received.' };
}
const liveApplications = (files) => files.filter((f) => f.kind === 'application' && f.decision === 'go' && ['pipeline', 'submitted'].includes(f.status)).length;

/** Revenue deals ScaleGate brought: the shared-success fee on first-year revenue. */
const dealFee = (e, d) => (d.brought_by_scalegate && e.success_pct ? Math.round(Number(d.first_year_revenue) * Number(e.success_pct)) / 100 : 0);

/** Everything the staff and founder pages show about one engagement. */
async function detail(e) {
  const items = await db.many('SELECT * FROM engagement_items WHERE engagement_id = $1 ORDER BY group_key DESC, sort', [e.id]);
  const meetings = await db.many('SELECT * FROM engagement_meetings WHERE engagement_id = $1 ORDER BY held_on DESC, created_at DESC', [e.id]);
  const deals = await db.many('SELECT * FROM engagement_deals WHERE engagement_id = $1 ORDER BY created_at DESC', [e.id]);
  const files = await db.many('SELECT * FROM grant_files WHERE engagement_id = $1 ORDER BY created_at DESC', [e.id]);
  for (const f of files) f.success = successFee(f);
  const o = await byCode(e.offer_code);
  const stats = isMarket(e.track) && o.kind === 'package' ? meetingStats(e, meetings.slice().reverse()) : null;
  const fees = { grants: files.reduce((s, f) => s + f.success.fee, 0), deals: deals.reduce((s, d) => s + dealFee(e, d), 0) };
  return { items, meetings, deals, files, stats, fees, live: liveApplications(files), liveMax: o.grants_max, offer: o };
}

module.exports = { err, TRACKS, MARKET, isMarket, SPRINT_FOR, ROUTE_FOR, money, STAGES, STATUS, REQUEST_STATUS, GRANT_STEPS, STEP_LABEL, FILE_STATUS, OWNERSHIP, QUALIFIED_MINUTES, SPRINT_ITEMS, NG_SETUP_ITEMS, VISA_ITEMS,
  list, byCode, price, unit, nextRef, create, byRef, qualified, whyNot, meetingStats, projectSetupFor, addGrantFile, successFee, liveApplications, dealFee, detail, num, day };
