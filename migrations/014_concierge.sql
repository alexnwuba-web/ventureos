-- Phase 2b: the concierge and one visit plan. A visitor asks on VentureOS for a stay, spaces and meetings; the partner
-- location (Lamora in Lagos first) confirms; VentureOS controls the meetings and legal sessions; everything is recorded
-- and tracked on VentureOS.

CREATE TABLE locations (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug      text NOT NULL UNIQUE,
  name      text NOT NULL,
  city      text NOT NULL,
  country   text NOT NULL,
  active    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO locations (slug, name, city, country) VALUES ('lamora', 'Lamora', 'Lagos', 'Nigeria');

CREATE TABLE location_users (
  location_id uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (location_id, person_id)
);

CREATE SEQUENCE visit_seq START 1;

CREATE TABLE visits (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref         text NOT NULL UNIQUE,                  -- VP-26-0001
  person_id   uuid NOT NULL REFERENCES people(id),
  location_id uuid NOT NULL REFERENCES locations(id),
  purpose     text,
  arrive_on   date NOT NULL,
  depart_on   date NOT NULL,
  guests      int NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 50),
  rooms       int NOT NULL DEFAULT 1 CHECK (rooms BETWEEN 0 AND 30),
  meal_plan   text NOT NULL DEFAULT 'none' CHECK (meal_plan IN ('none','breakfast','half_board','full_board')),
  notes       text,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','requested','confirmed','in_progress','completed','cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (depart_on >= arrive_on)
);
CREATE INDEX visits_person ON visits (person_id, created_at DESC);

CREATE TABLE visit_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id    uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('stay','space','meeting','partner_appointment','legal_session')),
  title       text NOT NULL,
  starts_at   timestamptz,
  ends_at     timestamptz,
  space       text CHECK (space IN ('working','meeting_room','conference','lounge')),
  details     text,
  status      text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','declined','dismissed','redirected','arrived','delivered','departed','cancelled')),
  note        text,
  created_by  uuid REFERENCES people(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visit_items_visit ON visit_items (visit_id, starts_at);

-- Everything that happens on a visit: who did what and when.
CREATE TABLE visit_log (
  id        bigserial PRIMARY KEY,
  visit_id  uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  item_id   uuid REFERENCES visit_items(id) ON DELETE SET NULL,
  actor_id  uuid REFERENCES people(id),
  action    text NOT NULL,
  detail    text,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visit_log_visit ON visit_log (visit_id, at);
