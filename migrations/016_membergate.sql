-- MemberGate module (December 2026). A group on MemberGate that switches the VentureOS module on brings each member's
-- VentureOS account into their member console. People arrive through a signed one-time link from MemberGate
-- (src/gate.js); they are matched to a VentureOS person by their MemberGate account or by a verified email.
ALTER TABLE people ADD COLUMN IF NOT EXISTS membergate_id uuid UNIQUE;

-- A session that began on MemberGate lives only as long as the MemberGate sign-in it came from (fam), has no staff
-- rights (staff sign in on VentureOS itself) and remembers the group the person came from.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS fam uuid;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS via_gate boolean NOT NULL DEFAULT false;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS unit_id uuid;
-- A support view from Oxi Admin (read-only; see src/support-view.js): who opened it, why and until when.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS support jsonb;
CREATE INDEX IF NOT EXISTS sessions_fam ON sessions (fam) WHERE fam IS NOT NULL;

-- The MemberGate groups people come from: name and look, so VentureOS shows "back to <group>" in the group's colours.
CREATE TABLE IF NOT EXISTS units (
  id          uuid PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  kind        text NOT NULL DEFAULT 'group',
  logo_url    text,
  brand       text,
  accent      text,
  theme       text,
  country     text NOT NULL DEFAULT 'NG',
  portal_url  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Hand-off tokens are used once.
CREATE TABLE IF NOT EXISTS used_tokens (
  jti  text PRIMARY KEY,
  at   timestamptz NOT NULL DEFAULT now()
);
