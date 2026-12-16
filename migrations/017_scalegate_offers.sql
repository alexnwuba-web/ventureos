-- ScaleGate offers (December 2026, phase 4): the Europe market entry sprint and packages, the Startup Visa route and
-- Grant Advisory, as a price list, a "book a call" intake and an engagement tracker (deliverables, qualified buyer
-- meetings against the package minimum, grant files and success fees).
-- Source documents: "ScaleGate brochure for founders" (scalegate.org) and "ScaleGate Grant Advisory".

CREATE TABLE offers (
  code          text PRIMARY KEY,
  track         text NOT NULL CHECK (track IN ('europe','visa','grant')),
  kind          text NOT NULL CHECK (kind IN ('sprint','package','route','scout','cowrite','lead','project')),
  name          text NOT NULL,
  tagline       text,
  price         numeric,                       -- the fee (monthly, or once for the sprint)
  price_unit    text NOT NULL DEFAULT 'month' CHECK (price_unit IN ('month','once')),
  price_from    boolean NOT NULL DEFAULT false, -- shown as "from"
  setup_fee     numeric NOT NULL DEFAULT 0,    -- Grant Project: one-off setup
  currency      text NOT NULL DEFAULT 'EUR',
  term_months   int,
  success_pct   numeric,                       -- ScaleGate's share, on the fee base named in success_on
  success_cap   numeric,                       -- cap per award on ScaleGate's fee (not on the grant)
  success_on    text,                          -- what the success fee is charged on
  meetings_min  int,
  meetings_max  int,
  grants_min    int,
  grants_max    int,
  fairs         int,
  investor_intros int,
  includes      text[] NOT NULL DEFAULT '{}',
  closing       text,                          -- the one-line "you / we" role at the foot of the card
  recommended   boolean NOT NULL DEFAULT false,
  most_chosen   boolean NOT NULL DEFAULT false,
  active        boolean NOT NULL DEFAULT true,
  sort          int NOT NULL DEFAULT 100,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

INSERT INTO offers (code, track, kind, name, tagline, price, price_unit, term_months, success_pct, success_on, meetings_min, meetings_max, grants_min, grants_max, fairs, investor_intros, includes, closing, most_chosen, sort) VALUES
 ('eu_sprint', 'europe', 'sprint', 'EU Market Entry Sprint', 'Month 1, before any package', 750, 'once', 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['EU buyer list: your buyer profile and 100 named buyers','EU rules checklist: certificates, labels, data and import rules, what you have and what is missing','Euro price list: your prices for Europe, checked against your competitors','Sales deck: your story for European buyers, ready to send'],
   'You keep every document, even if you stop here.', false, 10),
 ('eu_zero_to_gate', 'europe', 'package', 'Zero to Gate', 'We start it with you.', 990, 'month', 6, 10, 'the grants we win with you and the first-year revenue from deals we bring', 1, 2, 1, 1, 0, 0,
   ARRAY['Meeting support: written brief, follow-up plan and your pipeline in a CRM','European ecosystem: access to partners and events','A place in our consortia: RVO, Horizon and other programmes, where you fit','Research and development: universities, research centres, open innovation'],
   NULL, false, 20),
 ('eu_gate_to_scale', 'europe', 'package', 'Gate to Scale', 'We work with you weekly.', 1490, 'month', 6, 10, 'the grants we win with you and the first-year revenue from deals we bring', 2, 4, 1, 2, 1, 0,
   ARRAY['Meeting support: we join every meeting, write the follow-up and track your pipeline in a CRM','European ecosystem: access to partners and events','A place in our consortia: RVO, Horizon and other programmes, where you fit','Research and development: universities, research centres, open innovation','1 fair or event where we represent you'],
   NULL, true, 30),
 ('eu_scale', 'europe', 'package', 'Scale', 'We run it as your team.', 2490, 'month', 6, 10, 'the grants we win with you and the first-year revenue from deals we bring', 4, 6, 2, 3, 2, 5,
   ARRAY['Meeting support: we lead and negotiate, write follow-ups and offers, track your pipeline','European ecosystem: access to partners and events','A place in our consortia: RVO, Horizon and other programmes, where you fit','Research and development: universities, research centres, open innovation','2 fairs or events where we represent you','5 investor introductions: warm, matching your stage (introductions, not guaranteed meetings or investment)'],
   NULL, false, 40),
 ('startup_visa', 'visa', 'route', 'The Startup Visa route', 'For impact founders from emerging markets with a real reason to build in Europe.', 650, 'month', 12, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Visa file and business plan: we prepare your Startup Visa file and plan with you, and stay with you for the year','Dutch and European ecosystem: introductions to the networks, programmes and people that fit your startup','Events and peer group: our events, and a group of founders on the same path','Monthly mentoring: a monthly session on your plan, your progress and practical questions about settling in','Buyer introductions: when we know a buyer that fits, we make a warm introduction','Your Dutch company and a desk: free help to open it (you pay only notary and accountant fees), a shared desk when needed'],
   'Starts without the sprint. Add Zero to Gate, Gate to Scale or Scale, and we agree the combined price in a call.', false, 50),
 ('grant_scout', 'grant', 'scout', 'Grant Scout', 'Monthly strategy session. Mapping only: you write and submit.', 250, 'month', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Opportunity map','Eligibility screen','Shortlist of routes'], 'No success fee. Monthly retainer only.', false, 60),
 ('grant_cowrite', 'grant', 'cowrite', 'Grant Co-Write', 'Bi-weekly sessions. You stay lead author.', 500, 'month', NULL, 15, 'cash grants ScaleGate worked on, on ScaleGate''s fee', NULL, NULL, NULL, 2, NULL, NULL,
   ARRAY['Up to 2 live applications in progress','Narrative outline and budget logic','Partner letters, plus warm intros when a call needs them','Submission checklist'], 'You stay lead author.', false, 70),
 ('grant_lead', 'grant', 'lead', 'Grant Lead', 'Hands-on lead. You approve and sign.', 1000, 'month', NULL, 10, 'cash grants ScaleGate worked on, on ScaleGate''s fee', NULL, NULL, NULL, 2, NULL, NULL,
   ARRAY['We lead scouting, structure, full draft and submission pack','Up to 2 live applications in parallel','Active consortium building and partner chase','Pipeline and funder follow-up'], 'You approve and sign.', false, 80),
 ('grant_project', 'grant', 'project', 'Grant Project', 'One large file (such as Horizon or EIC), led end to end with the full consortium.', NULL, 'once', NULL, 4, 'cash grants ScaleGate worked on, on ScaleGate''s fee', NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Fit, structure and consortium: we confirm the call fit, build the full consortium and shape objectives, work packages and timeline','Full draft and budget logic: we write the full application and build the budget logic on your facts','Annexes, checklist and one revision','Submission pack and funder questions: the pack for your signature, and answers to funder questions through to decision'],
   'Setup is invoiced 50% on signature and 50% when the submission pack is ready.', false, 90);

UPDATE offers SET success_cap = 15000 WHERE code = 'grant_cowrite';
UPDATE offers SET success_cap = 20000, recommended = true WHERE code = 'grant_lead';
UPDATE offers SET success_cap = 40000, setup_fee = 5000 WHERE code = 'grant_project';
UPDATE offers SET price_from = true WHERE code = 'startup_visa';

-- "Book a call": the discuss and review steps before anything is scoped.
CREATE SEQUENCE offer_request_seq START 1;
CREATE TABLE offer_requests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref        text NOT NULL UNIQUE,              -- OR-26-0001
  name       text NOT NULL,
  email      text NOT NULL,
  phone      text,
  company    text,
  country    text,
  track      text NOT NULL CHECK (track IN ('europe','visa','grant','not_sure')),
  offer_code text REFERENCES offers(code),
  stage      text,                              -- company stage
  priority   text NOT NULL,                     -- the funding or market priority to address
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewing','scoped','declined','closed')),
  fit_note   text,                              -- staff: the fit check
  person_id  uuid REFERENCES people(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offer_requests_status ON offer_requests (status, created_at DESC);

-- An agreed piece of work. The terms are copied from the price list when it is scoped, so a later change to the price
-- list never changes a signed engagement.
CREATE SEQUENCE engagement_seq START 1;
CREATE TABLE engagements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref            text NOT NULL UNIQUE,          -- EN-26-0001
  person_id      uuid NOT NULL REFERENCES people(id),
  application_id uuid REFERENCES applications(id) ON DELETE SET NULL,
  request_id     uuid REFERENCES offer_requests(id) ON DELETE SET NULL,
  company        text,
  offer_code     text NOT NULL REFERENCES offers(code),
  with_visa      boolean NOT NULL DEFAULT false, -- the Startup Visa route together with a package
  status         text NOT NULL DEFAULT 'scoped' CHECK (status IN ('scoped','sprint','active','paused','completed','cancelled')),
  started_on     date,
  term_months    int,
  monthly_fee    numeric,
  setup_fee      numeric NOT NULL DEFAULT 0,
  sprint_fee     numeric NOT NULL DEFAULT 0,
  currency       text NOT NULL DEFAULT 'EUR',
  success_pct    numeric,
  success_cap    numeric,
  meetings_min   int,
  meetings_max   int,
  terms_note     text,                          -- anything agreed beyond the price list (for example a combined price)
  created_by     uuid REFERENCES people(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX engagements_person ON engagements (person_id);
CREATE INDEX engagements_status ON engagements (status);

-- The things we hand over: the four sprint documents, and the Startup Visa route items.
CREATE TABLE engagement_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_id uuid NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
  group_key     text NOT NULL,                  -- 'sprint' or 'visa'
  label         text NOT NULL,
  sort          int NOT NULL DEFAULT 0,
  done_at       timestamptz,
  note          text
);

-- Buyer meetings. "Qualified": a call of at least 30 minutes with a decision maker at a buyer, distributor or importer
-- that fits the profile, with the founder in it.
CREATE TABLE engagement_meetings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_id uuid NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
  held_on       date NOT NULL,
  buyer         text NOT NULL,
  buyer_kind    text NOT NULL DEFAULT 'buyer' CHECK (buyer_kind IN ('buyer','distributor','importer','other')),
  contact       text,
  minutes       int NOT NULL CHECK (minutes > 0),
  decision_maker boolean NOT NULL DEFAULT false,
  fits_profile  boolean NOT NULL DEFAULT true,
  founder_present boolean NOT NULL DEFAULT true,
  note          text,
  created_by    uuid REFERENCES people(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX engagement_meetings_e ON engagement_meetings (engagement_id, held_on);

-- First-year revenue from deals ScaleGate brings (shared success on a package).
CREATE TABLE engagement_deals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_id uuid NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
  buyer         text NOT NULL,
  signed_on     date,
  first_year_revenue numeric NOT NULL CHECK (first_year_revenue >= 0),
  brought_by_scalegate boolean NOT NULL DEFAULT true,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Grant files: one row per application or large project. The fee basis follows the file, never both on one award.
CREATE TABLE grant_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_id uuid NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
  name          text NOT NULL,
  funder        text,
  call_ref      text,
  closes_on     date,
  kind          text NOT NULL DEFAULT 'application' CHECK (kind IN ('application','project')),
  step          text NOT NULL DEFAULT 'scan' CHECK (step IN ('scan','structure','write','submit','follow_up')),
  decision      text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','go','no_go')),
  status        text NOT NULL DEFAULT 'pipeline' CHECK (status IN ('pipeline','submitted','awarded','rejected','withdrawn')),
  amount_requested numeric,
  amount_awarded   numeric,
  fee_pct       numeric,                        -- ScaleGate's success fee on this file, copied when the file is added
  fee_cap       numeric,                        -- cap on ScaleGate's fee for this award (not on the grant)
  award_type    text NOT NULL DEFAULT 'cash' CHECK (award_type IN ('cash','tax_credit','in_kind')),
  attributable  boolean NOT NULL DEFAULT true,  -- the award came from work ScaleGate did under the mandate
  funds_received_on date,
  setup_fee     numeric NOT NULL DEFAULT 0,     -- Grant Project setup (0 when included in a Grant Lead of 6+ months)
  setup_signature_invoiced_on date,
  setup_pack_invoiced_on      date,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grant_files_e ON grant_files (engagement_id);
