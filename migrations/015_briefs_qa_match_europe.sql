-- Phase 3: service briefs with clearance, anonymous provider Q&A, matchmaking, Europe intake, OxiEvents link.

ALTER TABLE events ADD COLUMN external_id text UNIQUE;
ALTER TABLE events ADD COLUMN source text NOT NULL DEFAULT 'ventureos';

CREATE SEQUENCE brief_seq START 1;
CREATE TABLE briefs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref        text NOT NULL UNIQUE,
  person_id  uuid NOT NULL REFERENCES people(id),
  country    text NOT NULL,
  company    text,
  summary    text NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_clearance','cleared','released','rejected','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE brief_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_id   uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  note       text,
  UNIQUE (brief_id, service_id)
);
CREATE TABLE clearance_steps (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_id   uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  step_no    int NOT NULL,
  name       text NOT NULL,
  roles      text[] NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES people(id),
  decided_at timestamptz,
  note       text,
  UNIQUE (brief_id, step_no)
);
-- After release: each provider with a valid offer is asked to quote; the price is the offer plus the platform fee.
CREATE TABLE brief_quotes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_item_id uuid NOT NULL REFERENCES brief_items(id) ON DELETE CASCADE,
  provider_id  uuid NOT NULL REFERENCES providers(id),
  price        numeric NOT NULL,
  currency     text NOT NULL,
  free         boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','accepted','declined')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brief_item_id, provider_id)
);

-- Anonymous questions to partner providers. Neither side sees the other's identity; VentureOS approves every answer.
CREATE SEQUENCE qa_seq START 1;
CREATE TABLE qa_questions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref        text NOT NULL UNIQUE,
  person_id  uuid NOT NULL REFERENCES people(id),
  country    text NOT NULL,
  category   text NOT NULL,
  body       text NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE qa_answers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES qa_questions(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES providers(id),
  label       text NOT NULL,
  body        text NOT NULL,
  review      text NOT NULL DEFAULT 'pending' CHECK (review IN ('pending','approved','rejected')),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, provider_id)
);

-- Matchmaking between vetted businesses; contact details are shared only when both sides accept.
CREATE TABLE match_profiles (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL UNIQUE REFERENCES people(id),
  org_name  text NOT NULL,
  country   text NOT NULL,
  sector    text,
  offering  text,
  seeking   text,
  vetted    boolean NOT NULL DEFAULT false,
  vetted_by uuid REFERENCES people(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE introductions (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  a_id      uuid NOT NULL REFERENCES match_profiles(id),
  b_id      uuid NOT NULL REFERENCES match_profiles(id),
  kind      text NOT NULL DEFAULT 'introduction' CHECK (kind IN ('introduction','invitation')),
  message   text,
  a_reply   text CHECK (a_reply IN ('accepted','declined')),
  b_reply   text CHECK (b_reply IN ('accepted','declined')),
  created_by uuid REFERENCES people(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (a_id <> b_id)
);

-- Europe side: Dutch Startup Visa, entry into European markets.
CREATE SEQUENCE europe_seq START 1;
CREATE TABLE europe_cases (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref        text NOT NULL UNIQUE,
  name       text NOT NULL,
  email      text NOT NULL,
  company    text,
  route      text NOT NULL CHECK (route IN ('startup_visa','market_entry','other')),
  home_country text,
  idea       text,
  readiness  text,
  question   text NOT NULL,
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','answered','invited','closed')),
  answer     text,
  answered_by uuid REFERENCES people(id),
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
