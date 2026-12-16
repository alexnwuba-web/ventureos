-- Interest first, charges second: a visitor says which services they want (Europe offers and/or African services per
-- country); only then is a private page with the charges for those services shown.
ALTER TABLE offer_requests DROP CONSTRAINT IF EXISTS offer_requests_track_check;
ALTER TABLE offer_requests ADD CONSTRAINT offer_requests_track_check CHECK (track IN ('europe','visa','grant','africa','not_sure'));
ALTER TABLE offer_requests ADD COLUMN token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

CREATE TABLE offer_request_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES offer_requests(id) ON DELETE CASCADE,
  offer_code text REFERENCES offers(code),
  service_id uuid REFERENCES services(id),
  CHECK ((offer_code IS NOT NULL) <> (service_id IS NOT NULL))
);
CREATE UNIQUE INDEX offer_request_items_offer ON offer_request_items (request_id, offer_code) WHERE offer_code IS NOT NULL;
CREATE UNIQUE INDEX offer_request_items_service ON offer_request_items (request_id, service_id) WHERE service_id IS NOT NULL;
