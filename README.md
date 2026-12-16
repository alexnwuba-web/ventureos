# VentureOS

ScaleGate Africa's application and selection platform for the **VentureOS Center** (Make. Grow. Create.) and for
ventures seeking **equity, debt or grant** funding through ScaleGate. Its own app, its own sign-in and its own
PostgreSQL database on the Lagos server.

## The website

The **front page** presents the programme: announcements of the **monthly investment presentations and meetups**
(register to attend, or submit a venture to present), **cohorts** (e.g. Cohort 0, mid-2027) and **campuses** (the
VentureOS Center in Lagos as designed), what VentureOS is about (Make, Grow, Create and its principles), the
**projects that interest ScaleGate**, and how to apply. Staff edit all of it without code changes: *Events*,
*Cohorts* (tick "show on the front page") and *Front page* (projects and campuses).

**Events.** Staff announce a presentation evening or meetup (date, venue, online link, places, presenting slots,
closing date for submissions) and can copy it to the same weekday of next month. Anyone registers to attend (no
account needed; a link in the confirmation email cancels their place). Founders sign in to submit a venture to
present, optionally linked to their application, with a deck; staff shortlist and select presenters, who are
emailed with their slot. Registrations download as a spreadsheet.

**The applicant portal.** For each application the founder has: the application itself; **Meetings** — invitations
from ScaleGate (first meeting, follow-ups, interview, due diligence, site visit; in person, video or phone) with a
calendar invitation, which they accept, decline or ask to move, and a reminder the day before; **Follow-ups and
requested documents** — next steps agreed at meetings (theirs and ScaleGate's) and documents ScaleGate asks for,
uploaded against each request; and **Messages**. After a meeting staff record a summary for the founder, internal
notes, and the agreed actions and documents in one go; the founder is emailed the follow-up.


**Two parts.** Founders first send a short **initial submission** (Part 1): the venture, founders, problem and
market, traction and what they are asking for — for equity, the valuation with its method and workings; for debt,
the loan, its purpose, the repayment source and any credit history — with a pitch deck, business plan and CVs.
ScaleGate screens it and either declines, asks for more, or **invites the venture to the full documentation**
(Part 2): the rest of the valuation, cap table, governance, three years of financials and projections, loans,
security, and documents including the business background questionnaire (`public/templates/`), financial
statements, tax returns and bank statements. Which questions and documents belong to Part 1 is set in
`PART_TWO_SECTIONS`, `PART_ONE_FIELDS` and `PART_TWO_FIELDS` (`src/domain/questions.js`) and `PART_ONE_DOCS`
(`src/domain/documents.js`). A residency can go to review on Part 1 alone.

**Founders** sign in with their email and a six-digit code (no passwords), start an application and choose what they
are asking for — any mix of *residency*, *equity*, *debt* and *grant*. The questions and the document checklist adjust
to that choice. They save as they go, upload documents, see exactly what is still missing, and send. If staff ask for
more information the application reopens for them. They see their stage, messages and (as residents) their innovator
tab statement.

What each kind of request asks for (`src/domain/questions.js`, `src/domain/documents.js`):

| Request | Beyond the common questions (venture, founders, problem and market, traction, legal and IP, declaration) |
|---|---|
| Residency | Challenge track; relocation; 2-minute video; Make → technical depth, Grow → farm/value-chain experience, Create → portfolio; immersion and build plan; facilities; cross-pillar work; Grow's equity-or-royalty choice; innovator tab acknowledgement |
| Equity | The raise (amount, instrument, pre-money, stake offered); **basis of the valuation** (methods, workings of 120+ characters, comparables, assumptions, who set it, why not lower, downside case); use of funds and milestones; cap table and prior rounds; governance and investor rights (board, independent directors, owner–manager separation, audit, investor director, private placement by owners, listing, exit); 5-year financials and projections |
| Debt | Amount, currency, purpose, tenor, moratorium, repayment structure, rate; repayment source and revenue currency; contracts and offtake; customer concentration; working-capital days; monthly cash in/out; existing loans and their status; credit history and bureau consent; collateral (market and forced-sale values, title, existing charges); guarantees; board approval |
| Grant | Amount, purpose, measurable impact, co-funding, sustainability, reporting |

**Staff** see the pipeline and, for each application, a **first read** worked out from the answers
(`src/domain/analysis.js`): post-money, implied versus offered stake, pre-money ÷ revenue and ÷ EBITDA, uplift on the
last round, founders after the round; annual debt service, debt service cover (EBITDA ÷ all debt service), total debt
÷ EBITDA, net monthly cash against the new instalment, security cover at forced-sale value — and red, amber and info
**flags** (a valuation with no method; numbers that do not agree; currency mismatch; non-performing loans; pledged
security; customer concentration; unaudited accounts; owner-run with no independent director; IP held by founders;
politically exposed persons; projections growing faster than 150% a year…).

Roles: **admin** (everything), **reviewer** (only applications assigned to them; must declare any conflict of
interest before reading; sees other reviewers' scores only after sending their own), **committee** (sees all,
records decisions), **finance** (the innovator tab). Rubrics (`src/domain/scoring.js`) score 0–5 per criterion,
weighted to 100: the residency rubric is the selection criteria in the planning document (Problem 25, Ability 25,
Commitment 20, Solution 15, Collaboration 10, Pan-African 5); equity, debt and grant have their own.

Stages: draft → submitted (Part 1) → screening → invited to full documentation → full documentation received (Part 2) → independent review → challenge task (residency) or due diligence (funding) →
interview → committee → accepted / offer / waitlisted / declined. Information can be requested at any stage before a
decision. Every change, document opened and decision is in the history.

The **innovator tab** records each venture's carrying costs (housing, meals, workspace, studio, services, uplift)
less sponsorship, repayments, write-offs and conversions, with a running balance the founder can see.

## The gateway to ScaleGate (December 2026, phase 1)

- **Ask about entering Africa** (`/enter-africa`, English and French): European and international companies ask about a country
  (first five: Nigeria, Ghana, The Gambia, Benin, Cameroon). Each question becomes a case (EA-26-0001) that staff answer in the
  company's language from *Africa questions*, optionally add to the public answers library (anonymised), or turn into an invitation
  to apply to Scale in Africa. Answers carry the note that ScaleGate does not give legal advice.
- **Capital and investment readiness** is the public name of the funding track (grant, equity, debt). Staff still review equity and
  debt as their own application types.
- **Scoping**: on each application staff record the pathway, priorities and commercial terms before work starts.
- Events are created by OxiEvents, not here. Concierge, the service catalogue, provider credentials and the clearance process are later phases.

## ScaleGate offers and engagements (December 2026, phase 4)

From the ScaleGate brochure for founders and the ScaleGate Grant Advisory document.

- **Interest first, charges second.** The public page (`/offers`, from the menu and the front page) describes the services for African companies going into Europe (the Market Entry Sprint, three packages, the Startup Visa route, Grant Advisory) and shows **no prices**, and neither does the front page or `/services`. Visitors go to **Tell us what you need** (`/offers/book`): they tick the services they want (Europe offers, and the services defined for each African country: company and product registration, tax and permits, legal, investment advice, accounting, customs, banking, recruitment, translation), say what they want to achieve, and send. Only then do they get a private page (`/offers/proposal/<token>`, also emailed, not indexed) with the charges for exactly what they chose. Europe charges come from the price list below; African services show the lowest partner price with the platform fee included, or "Quote on request" until partners are added. The charges page says nothing is agreed until scope and terms are in writing. Migration `018_interest_first.sql`.
- **Call requests** (`/staff/requests`): staff see what the person chose and their charges page, record the fit check, and scope the work: tier or project, start date, term, any agreed monthly fee, and whether to add the sprint or the Startup Visa route. That creates an **engagement** (`EN-26-0001`) that copies the price list, so later price changes never alter a signed engagement. Services per country are managed in *Services → Catalogue*.
- **Engagements** (`/staff/engagements`; the founder's own page is `/my/engagements`): the sprint documents and Startup Visa items to tick off; **buyer meetings** logged and counted as *qualified* only when the call is 30+ minutes, with a decision maker, fitting the profile, with the founder in it (`src/domain/offers.js`); a month-by-month count against the package minimum and the **guarantee** (the shortfall over the months that have passed, with surplus counting across months, is shown as owed at no extra cost: a tracking aid to check against the signed terms); deals brought and the 10% fee; and **grant files** (the scan ends in a go or no-go, then the five steps), with the success fee worked out from the tier: only attributable cash grants, capped per award (the cap limits the fee, not the grant), due on receipt of the funds, Scout carries none, and Lead and Project fees are never both charged on one award. A Grant Lead of 6+ months includes one Grant Project with no setup (the 4% and the 40,000 cap still apply); a shorter Lead, a second project or a standalone Grant Project carries the 5,000 setup (50% on signature, 50% when the pack is ready). More than two live applications on Co-Write or Lead raises a warning.
- **Prices** (`/staff/offers`): administrators change the price list; it applies to new engagements only. Grant Advisory terms are marked "for discussion" in the source document and are confirmed in writing when scoped.
- Founders see the documents, the meetings that count and where each grant file stands, not staff notes or meetings that fell short. Engagements also appear in the MemberGate console feed. Migration `017_scalegate_offers.sql`; tests in `test/offers.test.js`.
- **Nigeria offers** (December 2026, migration `019_nigeria_offers.sql`; tests in `test/offers-nigeria.test.js`): the same structure as the Europe offers, for two audiences. **Into Nigeria** (foreign businesses, priced in euro): the Nigeria Market Entry Sprint, Nigeria Launch / Growth / Scale (six months, qualified buyer meetings and the guarantee as in Europe, funding applications in place of grants), and **The Nigeria Set-up route** (company registration and tax, product registration, investment and immigration permits, banking, foreign exchange and licences, with one coordinator; combinable with a package, as the Startup Visa route is in Europe). **Growing in Nigeria** (Nigerian companies, priced in naira): the Nigeria Growth Sprint and Home Start / Grow / Scale. Public pages show no prices, as for Europe; the private charges page shows each track in its own currency. Engagements copy the currency and terms, with a sprint checklist per track and a Set-up route checklist. **All Nigeria prices are drafts marked for discussion**: administrators change them at `/staff/offers`, and they apply to new engagements only. Grant Advisory (euro) serves Nigerian founders too.

## MemberGate: VentureOS inside a group's member console (December 2026)

A MemberGate group that switches the VentureOS module on shows each member's "my account" here inside its member console (applications, meetings, follow-ups and requested documents, visits, briefs, questions, introductions, events). Members arrive through a signed one-time link from MemberGate (`GET /gate/enter`, `src/gate.js`) and MemberGate reads a short feed of their own items (`GET /api/gate/v1/console`, `src/domain/gate-console.js`).

- The person is matched by their MemberGate account, or by email only when MemberGate has confirmed it. An unconfirmed email never reaches someone else's applications.
- A session that started on MemberGate has **no staff rights**, whoever the person is; staff sign in on VentureOS itself. Hand-off links cannot target `/staff`.
- The session lasts only as long as the MemberGate sign-in it came from (checked every 15 seconds; an outage keeps people in). Signing out here signs out of MemberGate and every Oxi site and goes back to the group.
- The page shows a "You came from <group>" bar in the group's colour with a way back (`units`, `unit_people`, migration `016_membergate.sql`).
- Settings: `GATE_URL` (https://membergate.org), `GATE_MODULE_SECRET`, `GATE_MODULE_KEY` (the same two values as MemberGate's `VENTUREOS_MODULE_SECRET` and `VENTUREOS_MODULE_KEY`). `Switch-on-VentureOS-in-MemberGate.bat` in the Oxi repo sets both sides on the Lagos server. Test: `test/membergate.test.js`.

## Put it on the Lagos server

1. Download this code from GitHub (green **Code** button → **Download ZIP**) and unzip it.
2. Point **ventureos.africa** at the server: an **A record** for `ventureos.africa` (and, optionally, `www.ventureos.africa`) → `102.204.2.229`.
3. Double-click `deploy\windows\Install-or-update-VentureOS.bat`, press Enter for ventureos.africa, and enter your SSH key
   passphrase when asked. The last line says **VENTUREOS IS LIVE**.

To update later: download the new code and double-click the same file (press Enter to keep the address). The
database, uploaded documents and settings stay.

What the setup does (`deploy/ventureos-setup.sh`): installs PostgreSQL if needed and creates the `ventureos` database
and user; writes the settings to `/etc/ventureos/ventureos.env` (random secrets; mail settings copied from the Oxi
apps the first time); copies the code to `/opt/apps/ventureos`; runs it as the `ventureos` service on
`127.0.0.1:4300`; backs up the database and documents daily to `/var/backups/ventureos` (14 days); adds the address
to Caddy or nginx with HTTPS.

## Run locally

```
npm install
VENTUREOS_DATABASE_URL=postgres://… node scripts/demo.js   # sample data
VENTUREOS_DATABASE_URL=postgres://… npm start              # http://localhost:4300, codes print in the log
VENTUREOS_TEST_DATABASE_URL=postgres://… npm test          # a throwaway database
```

| Setting | Purpose |
|---|---|
| `VENTUREOS_DATABASE_URL` | Its own PostgreSQL database |
| `VENTUREOS_BASE_URL` | `https://ventureos.africa` |
| `VENTUREOS_SESSION_SECRET` | Signs sessions |
| `VENTUREOS_ADMINS` | Emails that are administrators on first sign-in (default `alex@scalegate.org,alexnwuba@gmail.com`) |
| `VENTUREOS_UPLOADS` | Where documents are stored |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` `SMTP_FROM` | Email for sign-in codes and notices |
| `PORT` | Default 4300 |

Thresholds used by the first read (`debt_assumed_rate` 27%, `dscr_minimum` 1.25, `leverage_maximum` 3.5,
`collateral_haircut` 30%) are rows in the `settings` table.

## Languages (November 2026)

VentureOS has the Oxi language picker in its top menu: English, Français, Español, 中文 (Mandarin), Italiano, Deutsch, Yorùbá, Igbo and Hausa. The picker and the page translation come from Oxi (`<script src="https://oxi-group.com/oxi-lang/lang.js">` in `src/views/partials/head.ejs`; `OXI_LANG_URL` changes the address, `off` removes it). The person's choice is kept in their profile (`people.lang`, migration `008_people_lang.sql`) through `GET/POST /oxi-lang/me` (`src/routes/lang.js`), so it follows them to every device. Test: `test/lang.test.js`.

## Services, providers and the concierge (December 2026, phase 2)

- **Service catalogue** (`/services`, staff `/staff/catalogue`): ScaleGate defines the services for Nigeria, Ghana, The Gambia, Benin and Cameroon. Providers add their fee; clients see one price including ScaleGate's platform fee (set per category by an admin).
- **Providers** (`/provide`, staff `/staff/providers`): lawyers, investment advisers and others register and upload credentials per country. ScaleGate approves each credential. Legal advice needs a law firm or lawyer, and investment advice an investment adviser, each with an approved, in-date licence for that country; an expired credential hides the offer. Providers can propose extra services, which ScaleGate approves.
- **ScaleGate does not give legal or investment advice**; the page says so and the providers give it where they are licensed.
- **Concierge and visit plan** (`/my/visits`, staff `/staff/visits`, partner location `/location`): a visitor requests dates, guests, rooms and meal plan, spaces and meetings. The partner location (Lamora, Lagos first) confirms stays and spaces and marks arrival and departure; VentureOS arranges, approves, dismisses or redirects meetings, partner appointments and legal sessions. Every step is written to the visit log. Add location staff under Visits (admin only).

## Briefs, anonymous Q&A, matchmaking, Europe and OxiEvents (December 2026, phase 3)

- **Service briefs** (`/my/briefs`, staff `/staff/briefs`): the client picks services from the catalogue; six clearance steps (intake, screening, scope: admin/officer; committee review; final approval and release: admin). A rejection needs a reason and stops the brief. On release every valid provider offer becomes a quote with the platform fee included; the client chooses one and the provider is told, without the client's identity.
- **Anonymous questions** (`/my/questions`, `/provide/questions`, staff `/staff/questions`): neither side sees the other. Only providers licensed in that country and allowed for that category see a question; staff approve each answer before the client sees it.
- **Matchmaking** (`/my/match`, `/staff/match`): vetted businesses only; staff make introductions or invitations; contact details appear only when both accept.
- **From Africa to Europe** (`/enter-europe`, `/staff/europe`): Dutch Startup Visa and market-entry questions; an answer can invite the person to the Startup Visa programme application.
- **OxiEvents link**: set `VENTUREOS_OXIEVENTS_TOKEN` on the server. OxiEvents pushes events with `POST /api/oxievents/events` (Bearer token; JSON: id, title, starts_at, kind, venue, online_link, summary, capacity, status, public) and reads sign-ups with `GET /api/oxievents/events/:id/registrations`. Without the token the link answers 503.
