'use strict';
/*
 * Service providers and the catalogue. ScaleGate defines the services; providers add their own fee to the services they
 * offer in the countries where their credentials are approved; ScaleGate adds its platform fee, so a client sees one price.
 * ScaleGate does not give legal or investment advice: legal_advice can only be offered by a lawyer or law firm, and
 * investment_advice only by an investment adviser, each with an approved licence for that country that has not expired.
 */
const { db } = require('../db');

const err = (status, message) => Object.assign(new Error(message), { status });

const KINDS = {
  law_firm: 'Law firm', lawyer: 'Lawyer', investment_adviser: 'Investment adviser', accounting: 'Accounting or tax firm',
  customs_logistics: 'Customs and logistics', banking: 'Bank or banking adviser', recruitment: 'Recruitment', translation: 'Translation and interpreting', other: 'Other service provider',
};
const CATEGORIES = {
  company_setup: 'Company registration', product_registration: 'Product registration', tax_permits: 'Tax registration and permits', legal_advice: 'Legal advice',
  investment_advice: 'Investment advice', accounting: 'Accounting', customs_logistics: 'Customs and logistics', banking: 'Banking', recruitment: 'Recruitment', translation: 'Translation', other: 'Other',
};
// Who may offer a regulated category.
const REGULATED = { legal_advice: ['law_firm', 'lawyer'], investment_advice: ['investment_adviser'] };
const CRED_KINDS = { licence: 'Licence or bar / regulator registration', registration: 'Professional registration', insurance: 'Professional indemnity insurance', company: 'Company registration', identity: 'Identity of the person responsible', other: 'Other' };
const COUNTRIES = ['Nigeria', 'Ghana', 'The Gambia', 'Benin', 'Cameroon'];
const CURRENCIES = ['NGN', 'GHS', 'GMD', 'XOF', 'XAF', 'USD', 'EUR', 'GBP'];
const LANGUAGES = { en: 'English', fr: 'French' };
const DISCLAIMER = 'ScaleGate does not give legal or investment advice. This service is given by a provider licensed in this country, on its own responsibility.';

const isRegulated = (category) => !!REGULATED[category];
const kindMayOffer = (providerKind, category) => !REGULATED[category] || REGULATED[category].includes(providerKind);

async function nextRef() {
  const n = await db.one(`SELECT nextval('provider_seq') AS n`);
  return `PV-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`;
}

async function byPerson(personId) { return db.one('SELECT * FROM providers WHERE person_id = $1', [personId]); }
async function get(id) { return db.one('SELECT p.*, pe.email FROM providers p JOIN people pe ON pe.id = p.person_id WHERE p.id = $1', [id]); }

async function apply(person, b) {
  const t = (v, n) => String(v || '').trim().slice(0, n);
  if (await byPerson(person.id)) throw err(409, 'You have already registered as a provider.');
  const kind = KINDS[b.kind] ? b.kind : null;
  const langs = [].concat(b.languages || []).filter((l) => LANGUAGES[l]);
  if (!kind || !t(b.org_name, 160)) throw err(400, 'Choose what kind of provider you are and give the name of your firm or practice.');
  if (!langs.length) throw err(400, 'Choose the languages you work in.');
  if (b.terms !== 'on') throw err(400, 'Please accept the provider terms.');
  const ref = await nextRef();
  return db.one(`INSERT INTO providers (ref, person_id, kind, org_name, contact_name, phone, website, languages, about, terms_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now()) RETURNING *`,
    [ref, person.id, kind, t(b.org_name, 160), t(b.contact_name, 120) || person.name || null, t(b.phone, 40) || null, t(b.website, 200) || null, langs, t(b.about, 3000) || null]);
}

async function credentialsOf(providerId) {
  return db.many(`SELECT *, (expires_on IS NOT NULL AND expires_on < current_date) AS expired FROM provider_credentials WHERE provider_id = $1 AND status <> 'withdrawn' ORDER BY country, created_at`, [providerId]);
}

/** Countries where the provider's credentials are approved and in date, and what kinds of service that covers. */
async function approvedCountries(provider) {
  const rows = await db.many(`SELECT DISTINCT country, kind FROM provider_credentials WHERE provider_id = $1 AND status = 'approved' AND (expires_on IS NULL OR expires_on >= current_date)`, [provider.id]);
  const out = {};
  for (const r of rows) (out[r.country] = out[r.country] || new Set()).add(r.kind);
  const result = {};
  for (const [c, kinds] of Object.entries(out)) {
    // A regulated provider needs a licence for the country; others need a licence, a professional or a company registration.
    const regulatedKind = ['law_firm', 'lawyer', 'investment_adviser'].includes(provider.kind);
    if (regulatedKind ? kinds.has('licence') : (kinds.has('licence') || kinds.has('registration') || kinds.has('company'))) result[c] = [...kinds];
  }
  return result;
}

/** May this provider offer this service? Returns null if so, otherwise the reason. */
async function whyNot(provider, service) {
  if (provider.status !== 'approved') return 'Your registration has not been approved yet.';
  if (!kindMayOffer(provider.kind, service.category)) return `Only ${REGULATED[service.category].map((k) => KINDS[k].toLowerCase()).join(' or ')} can offer ${CATEGORIES[service.category].toLowerCase()}.`;
  const ok = await approvedCountries(provider);
  if (!ok[service.country]) return `Your credentials for ${service.country} are not approved, or have expired.`;
  return null;
}

async function platformFees() { const s = await db.one(`SELECT value FROM settings WHERE key = 'platform_fee'`); return (s && s.value) || {}; }
const withFee = (fee, pct) => Math.round(Number(fee) * (1 + (Number(pct) || 0) / 100) * 100) / 100;

/** Services for a country with the lowest price a client would pay, and how many approved providers offer each. */
async function catalogue(country) {
  const fees = await platformFees();
  const services = await db.many(`SELECT * FROM services WHERE status = 'active' AND review = 'approved' ${country ? 'AND country = $1' : ''} ORDER BY country, sort, title`, country ? [country] : []);
  const offers = await db.many(`SELECT o.*, p.kind AS provider_kind, p.id AS pid FROM provider_offers o JOIN providers p ON p.id = o.provider_id
    WHERE o.active AND p.status = 'approved'`);
  const valid = new Map();
  for (const o of offers) {
    const s = services.find((x) => x.id === o.service_id);
    if (!s || !kindMayOffer(o.provider_kind, s.category)) continue;
    if (!valid.has(o.pid)) valid.set(o.pid, await approvedCountries({ id: o.pid, kind: o.provider_kind }));
    if (!valid.get(o.pid)[s.country]) continue;
    (s.offers = s.offers || []).push({ ...o, price: o.free ? 0 : withFee(o.fee, fees[s.category]) });
  }
  for (const s of services) {
    s.offers = s.offers || [];
    s.count = s.offers.length;
    s.from = s.offers.length ? Math.min(...s.offers.map((o) => o.price)) : null;
    s.currency = s.offers.length ? s.offers.sort((a, b) => a.price - b.price)[0].currency : null;
    s.regulated = isRegulated(s.category);
  }
  return services;
}

module.exports = { KINDS, CATEGORIES, REGULATED, CRED_KINDS, COUNTRIES, CURRENCIES, LANGUAGES, DISCLAIMER, isRegulated, kindMayOffer, byPerson, get, apply, credentialsOf, approvedCountries, whyNot, platformFees, withFee, catalogue, err };
