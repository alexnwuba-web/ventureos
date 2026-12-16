-- ScaleGate offers for Nigeria (December 2026): the mirror of the Europe packages.
--   nigeria_in   foreign businesses entering Nigeria (euro): Nigeria Market Entry Sprint, three six-month packages, and
--                the Nigeria Set-up route (company, product, permits, banking and FX)
--   nigeria_home Nigerian companies growing at home (naira): Growth Sprint and three six-month packages
-- All prices are DRAFTS marked "for discussion": administrators change them at /staff/offers.

ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_track_check;
ALTER TABLE offers ADD CONSTRAINT offers_track_check CHECK (track IN ('europe','visa','grant','nigeria_in','nigeria_home'));
ALTER TABLE offer_requests DROP CONSTRAINT IF EXISTS offer_requests_track_check;
ALTER TABLE offer_requests ADD CONSTRAINT offer_requests_track_check CHECK (track IN ('europe','visa','grant','africa','nigeria_in','nigeria_home','not_sure'));

-- The Nigeria Set-up route can be combined with a package, as the Startup Visa route is with a Europe package.
ALTER TABLE engagements ADD COLUMN with_route text REFERENCES offers(code);

INSERT INTO offers (code, track, kind, name, tagline, price, price_unit, price_from, currency, term_months, success_pct, success_on, meetings_min, meetings_max, grants_min, grants_max, fairs, investor_intros, includes, closing, most_chosen, sort) VALUES
 ('ng_in_sprint', 'nigeria_in', 'sprint', 'Nigeria Market Entry Sprint', 'Month 1, before any package', 750, 'once', false, 'EUR', 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Nigerian buyer list: your buyer profile and 100 named buyers, distributors and retailers','Nigeria rules checklist: registrations, product approvals, import and customs rules, tax and data rules, what you have and what is missing','Naira price list: your prices for Nigeria, with naira and foreign exchange exposure checked against local competitors','Sales deck: your story for Nigerian buyers, ready to send'],
   'You keep every document, even if you stop here.', false, 110),
 ('ng_in_launch', 'nigeria_in', 'package', 'Nigeria Launch', 'We start it with you.', 990, 'month', false, 'EUR', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 1, 2, 1, 1, 0, 0,
   ARRAY['Meeting support: written brief, follow-up plan and your pipeline in a CRM','Nigerian ecosystem: access to partners, trade associations and events','Funding and incentives: development funders, investment promotion incentives and programmes where you fit','Local partners: introductions to vetted lawyers, accountants and logistics providers in Nigeria'],
   NULL, false, 120),
 ('ng_in_growth', 'nigeria_in', 'package', 'Nigeria Growth', 'We work with you weekly.', 1490, 'month', false, 'EUR', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 2, 4, 1, 2, 1, 0,
   ARRAY['Meeting support: we join every meeting, write the follow-up and track your pipeline in a CRM','Nigerian ecosystem: access to partners, trade associations and events','Funding and incentives: development funders, investment promotion incentives and programmes where you fit','Local partners: introductions to vetted lawyers, accountants and logistics providers in Nigeria','1 trade fair or event in Nigeria where we represent you'],
   NULL, true, 130),
 ('ng_in_scale', 'nigeria_in', 'package', 'Nigeria Scale', 'We run it as your team in Lagos.', 2490, 'month', false, 'EUR', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 4, 6, 2, 3, 2, 5,
   ARRAY['Meeting support: we lead and negotiate, write follow-ups and offers, track your pipeline','Nigerian ecosystem: access to partners, trade associations and events','Funding and incentives: development funders, investment promotion incentives and programmes where you fit','Local partners: introductions to vetted lawyers, accountants and logistics providers in Nigeria','2 trade fairs or events in Nigeria where we represent you','5 investor introductions: warm, matching your stage (introductions, not guaranteed meetings or investment)'],
   NULL, false, 140),
 ('ng_setup', 'nigeria_in', 'route', 'The Nigeria Set-up route', 'For foreign companies that must be legally ready to trade in Nigeria.', 650, 'month', true, 'EUR', 6, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Company registration and tax: your Nigerian company registered with the Corporate Affairs Commission and your tax registrations, through a partner lawyer or accountant','Product registration: the approvals your product needs from regulators such as NAFDAC and SON','Investment and immigration permits: investment registration, business permit and expatriate quota for you and your team','Banking, foreign exchange and licences: your corporate bank account, the capital importation and foreign exchange requirements, and any sector licence','One coordinator: one ScaleGate contact who tracks every step and every partner until you are cleared to trade'],
   'Starts without the sprint. Add Nigeria Launch, Growth or Scale and we agree the combined price in a call. Government, regulator, lawyer and accountant fees are paid separately.', false, 150),
 ('ng_home_sprint', 'nigeria_home', 'sprint', 'Nigeria Growth Sprint', 'Month 1, before any package', 350000, 'once', false, 'NGN', 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   ARRAY['Buyer and channel list: your buyer profile and 100 named buyers, distributors and retailers','Compliance checklist: registrations, certificates and approvals you have and what is missing','Price list and margins: your prices checked against competitors, with your unit economics','Sales and investor deck: your story, ready to send'],
   'You keep every document, even if you stop here.', false, 210),
 ('ng_home_start', 'nigeria_home', 'package', 'Home Start', 'We start it with you.', 450000, 'month', false, 'NGN', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 1, 2, 1, 1, 0, 0,
   ARRAY['Meeting support: written brief, follow-up plan and your pipeline in a CRM','Funding readiness: a clear funding story and the documents funders ask for','Funding and incentives: grants, development funders and programmes where you fit'],
   NULL, false, 220),
 ('ng_home_grow', 'nigeria_home', 'package', 'Home Grow', 'We work with you weekly.', 750000, 'month', false, 'NGN', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 2, 4, 1, 2, 1, 0,
   ARRAY['Meeting support: we join every meeting, write the follow-up and track your pipeline in a CRM','Funding readiness: a clear funding story and the documents funders ask for','Funding and incentives: grants, development funders and programmes where you fit','1 trade fair or event in Nigeria where we represent you'],
   NULL, true, 230),
 ('ng_home_scale', 'nigeria_home', 'package', 'Home Scale', 'We run it as your growth team.', 1250000, 'month', false, 'NGN', 6, 10, 'the funding we win with you and the first-year revenue from deals we bring', 4, 6, 2, 3, 2, 5,
   ARRAY['Meeting support: we lead and negotiate, write follow-ups and offers, track your pipeline','Funding readiness: a clear funding story and the documents funders ask for','Funding and incentives: grants, development funders and programmes where you fit','2 trade fairs or events in Nigeria where we represent you','5 investor introductions: warm, matching your stage (introductions, not guaranteed meetings or investment)'],
   NULL, false, 240);
