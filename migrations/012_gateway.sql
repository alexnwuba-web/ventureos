-- Phase 1 of VentureOS as the gateway to ScaleGate (December 2026).
-- 1. Ask about entering Africa: questions from European and international companies, answered in English or French,
--    with an optional anonymised library of answers.
-- 2. Scoping: the pathway, priorities and commercial terms staff agree before work starts on an application.

CREATE SEQUENCE IF NOT EXISTS africa_case_seq START 1;

CREATE TABLE africa_cases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref            text NOT NULL UNIQUE,                 -- EA-26-0001
  name           text NOT NULL,
  email          text NOT NULL,
  company        text NOT NULL,
  role           text,
  home_country   text,
  country        text NOT NULL,                        -- the African country asked about
  sector         text NOT NULL,
  objective      text NOT NULL,
  company_stage  text NOT NULL,
  timing         text NOT NULL,
  question       text NOT NULL,
  lang           text NOT NULL DEFAULT 'en' CHECK (lang IN ('en','fr')),
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new','answered','invited','closed')),
  answer         text,
  answered_by    uuid REFERENCES people(id),
  answered_at    timestamptz,
  invited_at     timestamptz,
  library        boolean NOT NULL DEFAULT false,       -- shown on the public answers library
  library_question text,                               -- anonymised wording for the library
  library_answer   text,
  staff_note     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX africa_cases_status ON africa_cases (status, created_at DESC);
CREATE INDEX africa_cases_library ON africa_cases (library, country);

CREATE TABLE scoping (
  application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  pathway        text CHECK (pathway IN ('founder_leads','scalegate_joins','scalegate_runs')),
  priorities     text,
  terms          text,                                  -- the commercial terms agreed
  complete       boolean NOT NULL DEFAULT false,
  recorded_by    uuid REFERENCES people(id),
  recorded_at    timestamptz NOT NULL DEFAULT now()
);
