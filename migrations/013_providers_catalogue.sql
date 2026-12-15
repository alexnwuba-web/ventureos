-- Phase 2a: service providers (lawyers, investment advisers and others) who register, submit credentials per country,
-- and offer ScaleGate's service catalogue at their own fees. ScaleGate does not give legal or investment advice:
-- regulated services can only be offered by a provider whose licence for that country is approved and in date.

CREATE SEQUENCE provider_seq START 1;

CREATE TABLE providers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref            text NOT NULL UNIQUE,                    -- PV-26-0001
  person_id      uuid NOT NULL UNIQUE REFERENCES people(id),
  kind           text NOT NULL CHECK (kind IN ('law_firm','lawyer','investment_adviser','accounting','customs_logistics','banking','recruitment','translation','other')),
  org_name       text NOT NULL,
  contact_name   text,
  phone          text,
  website        text,
  languages      text[] NOT NULL DEFAULT '{}',
  about          text,
  status         text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','approved','suspended','rejected')),
  terms_at       timestamptz,
  reviewed_by    uuid REFERENCES people(id),
  reviewed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE provider_credentials (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id  uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  country      text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('licence','registration','insurance','company','identity','other')),
  reg_number   text,
  regulator    text,
  expires_on   date,
  filename     text NOT NULL,
  stored_name  text NOT NULL,
  mime         text,
  size         int,
  status       text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','withdrawn')),
  note         text,
  reviewed_by  uuid REFERENCES people(id),
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_credentials_p ON provider_credentials (provider_id, country);

CREATE TABLE services (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category     text NOT NULL,
  country      text NOT NULL,
  title        text NOT NULL,
  description  text,
  deliverable  text,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  source       text NOT NULL DEFAULT 'scalegate' CHECK (source IN ('scalegate','provider')),
  proposed_by  uuid REFERENCES providers(id),
  review       text NOT NULL DEFAULT 'approved' CHECK (review IN ('pending','approved','rejected')),
  sort         int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_country ON services (country, category);

CREATE TABLE provider_offers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id  uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  service_id   uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  fee          numeric(14,2) NOT NULL DEFAULT 0,
  currency     text NOT NULL DEFAULT 'NGN',
  free         boolean NOT NULL DEFAULT false,            -- given at no charge to the client (pro bono or sponsored)
  note         text,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, service_id)
);

-- Platform fee per service category, as a percentage added to the provider's fee: {"company_setup": 15}.
-- Empty until ScaleGate sets it (and, for legal fees, until counsel confirms how it may be charged).
INSERT INTO settings (key, value) VALUES ('platform_fee', '{}') ON CONFLICT (key) DO NOTHING;

-- The starting catalogue for the five countries. Requirements differ by country; the wording is a starting point to be
-- confirmed by the partner lawyers in each country.
INSERT INTO services (category, country, title, description, deliverable, sort)
SELECT c.category, k.country, c.title, c.description, c.deliverable, c.sort
FROM (VALUES
  ('company_setup', 'Company registration', 'Registering a local company or branch for a foreign owner.', 'A registered company and its certificate', 10),
  ('product_registration', 'Product registration', 'Registering a food, health, cosmetic or other regulated product with the competent authority.', 'The product registered, or the reasons it was refused', 20),
  ('tax_permits', 'Tax registration and permits', 'Tax registration, business permits and work and residence permits for foreign staff.', 'Registrations and permits obtained', 30),
  ('legal_advice', 'Legal consultation', 'Advice from a licensed lawyer in this country on entering the market.', 'A written opinion or a recorded consultation', 40),
  ('investment_advice', 'Investment advice', 'Advice from a licensed investment adviser in this country.', 'A written recommendation', 50),
  ('accounting', 'Accounting and bookkeeping setup', 'Setting up books, payroll and statutory filings.', 'Books and filings in place', 60),
  ('customs_logistics', 'Customs and logistics', 'Customs clearing, import and export, warehousing and last-mile delivery.', 'Goods cleared and delivered', 70),
  ('banking', 'Bank account opening', 'Introduction to a bank and help with opening a business account.', 'An open account', 80),
  ('recruitment', 'Recruitment', 'Finding and vetting local staff.', 'A shortlist of candidates', 90),
  ('translation', 'Translation and interpreting', 'Translation of documents and interpreting between English and French.', 'Translated documents or an interpreter', 100)
) AS c(category, title, description, deliverable, sort)
CROSS JOIN (VALUES ('Nigeria'), ('Ghana'), ('The Gambia'), ('Benin'), ('Cameroon')) AS k(country);
