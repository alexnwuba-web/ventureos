'use strict';
/*
 * Ask about entering Africa: the questions European and international companies put to ScaleGate Africa about a
 * country, in English or French. The first five countries have local partner networks (Nigeria, Ghana, The Gambia,
 * Benin, Cameroon). The legal-system notes are for orientation only and are confirmed by the partner lawyers in each
 * country; ScaleGate does not give legal advice.
 */
const { db } = require('../db');

const LANGS = ['en', 'fr'];
const OTHER = 'other';

const COUNTRIES = [
  { value: 'Nigeria', label: { en: 'Nigeria', fr: 'Nigéria' }, speaks: { en: 'English', fr: 'anglais' }, law: { en: 'Common law', fr: 'Common law (droit anglo-saxon)' } },
  { value: 'Ghana', label: { en: 'Ghana', fr: 'Ghana' }, speaks: { en: 'English', fr: 'anglais' }, law: { en: 'Common law', fr: 'Common law (droit anglo-saxon)' } },
  { value: 'The Gambia', label: { en: 'The Gambia', fr: 'Gambie' }, speaks: { en: 'English', fr: 'anglais' }, law: { en: 'Common law', fr: 'Common law (droit anglo-saxon)' } },
  { value: 'Benin', label: { en: 'Benin', fr: 'Bénin' }, speaks: { en: 'French', fr: 'français' }, law: { en: 'Civil law; member of OHADA, the shared business-law framework', fr: 'Droit civil ; membre de l\'OHADA, le cadre commun du droit des affaires' } },
  { value: 'Cameroon', label: { en: 'Cameroon', fr: 'Cameroun' }, speaks: { en: 'French and English', fr: 'français et anglais' }, law: { en: 'Mixed: civil law and common law by region; member of OHADA', fr: 'Mixte : droit civil et common law selon la région ; membre de l\'OHADA' } },
];
const countryValues = () => COUNTRIES.map((c) => c.value);

const STAGES = {
  exploring: { en: 'Exploring: we have not decided to enter yet', fr: 'Exploration : nous n\'avons pas encore décidé d\'entrer sur ce marché' },
  exporting: { en: 'We already sell there or to the region, without a local presence', fr: 'Nous y vendons déjà, sans présence locale' },
  ready: { en: 'We have decided and want to set up or partner', fr: 'Nous avons décidé et voulons nous implanter ou nouer un partenariat' },
  operating: { en: 'We operate in Africa and want to add a country', fr: 'Nous sommes déjà présents en Afrique et voulons ajouter un pays' },
};
const TIMING = {
  now: { en: 'Within 3 months', fr: 'Dans les 3 mois' },
  six: { en: 'In 3 to 6 months', fr: 'Dans 3 à 6 mois' },
  year: { en: 'In 6 to 12 months', fr: 'Dans 6 à 12 mois' },
  later: { en: 'Later, or not sure', fr: 'Plus tard, ou pas sûr' },
};

const T = {
  en: {
    eyebrow: 'ScaleGate Africa · Scale in Africa', h1: 'Ask about entering Africa',
    lead: 'For European and other international companies. Tell us which country and what you want to achieve. The ScaleGate Africa team answers within ten working days, in English or French. Asking is free.',
    other_lang: 'Français', countries_h: 'Where we have local partners today',
    f_name: 'Your name', f_role: 'Your role', f_company: 'Company', f_email: 'Email', f_home: 'Where is your company based?',
    f_country: 'Which country are you asking about?', f_choose: 'Choose…', f_other: 'Another African country', f_other_name: 'Which country?',
    f_sector: 'Your sector or product', f_stage: 'Where are you today?', f_timing: 'When do you want to act?',
    f_objective: 'What do you want to achieve there (customers, a partner, a company, a first sale)?', f_question: 'What do you want to know?',
    f_consent: 'ScaleGate Africa may contact me about this question and keep these details for that purpose.', f_lang: 'Language of the answer',
    send: 'Send my question', thanks_h: 'Thank you.', thanks: 'We have emailed you a confirmation with your reference. A member of the ScaleGate Africa team will answer within ten working days.',
    disclaimer: 'ScaleGate does not give legal advice. Legal and investment services are offered by partner providers licensed in their own country. The notes on legal systems are for orientation only. An introduction, customer, licence or market entry is never guaranteed.',
    library_h: 'Questions already answered', library_none: 'Answers to common questions will appear here.',
    err_basic: 'Please give your name, company, country, sector and what you want to achieve.', err_email: 'Please give a valid email address.', err_consent: 'Please agree that we may contact you about this question.',
    mail_subject: 'Your question about entering Africa', mail_hi: 'Dear', mail_ack: (ref, country) => `Thank you for your question about ${country}. Your reference is ${ref}. A member of the ScaleGate Africa team will answer within ten working days.`,
    mail_answer_subject: (ref) => `Our answer to your question ${ref}`, mail_answer_intro: (ref, country) => `Here is our answer to your question ${ref} about ${country}.`,
    mail_answer_note: 'This is general information, not legal or investment advice. ScaleGate does not give legal advice; legal services are offered by partner firms licensed in their own country.',
    mail_invite_subject: 'Next step: apply to Scale in Africa', mail_invite: (ref) => `Thank you for your question ${ref}. If you would like ScaleGate Africa to work with you on entering the market, the next step is a short application to Scale in Africa: one market and one commercial objective.`, mail_invite_link: 'Start the application',
  },
  fr: {
    eyebrow: 'ScaleGate Africa · Scale in Africa', h1: 'Poser une question sur l\'entrée en Afrique',
    lead: 'Pour les entreprises européennes et internationales. Dites-nous quel pays vous intéresse et ce que vous voulez atteindre. L\'équipe ScaleGate Africa vous répond sous dix jours ouvrables, en français ou en anglais. La question est gratuite.',
    other_lang: 'English', countries_h: 'Où nous avons des partenaires locaux aujourd\'hui',
    f_name: 'Votre nom', f_role: 'Votre fonction', f_company: 'Entreprise', f_email: 'E-mail', f_home: 'Où se trouve votre entreprise ?',
    f_country: 'Sur quel pays portent vos questions ?', f_choose: 'Choisir…', f_other: 'Un autre pays africain', f_other_name: 'Quel pays ?',
    f_sector: 'Votre secteur ou produit', f_stage: 'Où en êtes-vous aujourd\'hui ?', f_timing: 'Quand voulez-vous agir ?',
    f_objective: 'Que voulez-vous y réaliser (clients, un partenaire, une société, une première vente) ?', f_question: 'Que voulez-vous savoir ?',
    f_consent: 'ScaleGate Africa peut me contacter au sujet de cette question et conserver ces informations à cette fin.', f_lang: 'Langue de la réponse',
    send: 'Envoyer ma question', thanks_h: 'Merci.', thanks: 'Nous vous avons envoyé une confirmation avec votre référence. Un membre de l\'équipe ScaleGate Africa vous répondra sous dix jours ouvrables.',
    disclaimer: 'ScaleGate ne donne pas de conseil juridique. Les services juridiques et d\'investissement sont proposés par des prestataires partenaires, agréés dans leur pays. Les notes sur les systèmes juridiques sont données à titre indicatif. Une introduction, un client, une licence ou une entrée sur un marché n\'est jamais garantie.',
    library_h: 'Questions déjà traitées', library_none: 'Les réponses aux questions fréquentes apparaîtront ici.',
    err_basic: 'Indiquez votre nom, votre entreprise, le pays, le secteur et ce que vous voulez atteindre.', err_email: 'Indiquez une adresse e-mail valide.', err_consent: 'Veuillez accepter que nous vous contactions au sujet de cette question.',
    mail_subject: 'Votre question sur l\'entrée en Afrique', mail_hi: 'Bonjour', mail_ack: (ref, country) => `Merci pour votre question sur ${country}. Votre référence est ${ref}. Un membre de l'équipe ScaleGate Africa vous répondra sous dix jours ouvrables.`,
    mail_answer_subject: (ref) => `Notre réponse à votre question ${ref}`, mail_answer_intro: (ref, country) => `Voici notre réponse à votre question ${ref} sur ${country}.`,
    mail_answer_note: 'Ces informations sont d\'ordre général et ne constituent pas un conseil juridique ou d\'investissement. ScaleGate ne donne pas de conseil juridique ; les services juridiques sont proposés par des cabinets partenaires agréés dans leur pays.',
    mail_invite_subject: 'Prochaine étape : candidater à Scale in Africa', mail_invite: (ref) => `Merci pour votre question ${ref}. Si vous souhaitez que ScaleGate Africa vous accompagne pour entrer sur le marché, la prochaine étape est une courte candidature à Scale in Africa : un marché et un objectif commercial.`, mail_invite_link: 'Commencer la candidature',
  },
};
const tr = (lang) => T[LANGS.includes(lang) ? lang : 'en'];
const pickLang = (v) => (LANGS.includes(String(v || '').toLowerCase()) ? String(v).toLowerCase() : 'en');

const STATUS_LABEL = { new: 'New', answered: 'Answered', invited: 'Invited to apply', closed: 'Closed' };

async function nextRef() {
  const n = await db.one(`SELECT nextval('africa_case_seq') AS n`);
  return `EA-${String(new Date().getUTCFullYear()).slice(2)}-${String(n.n).padStart(4, '0')}`;
}

/** Checks and cleans a posted question; returns { value } or { error }. */
function clean(b, lang) {
  const t = (v, n) => String(v || '').trim().slice(0, n);
  const L = tr(lang);
  const email = t(b.email, 200).toLowerCase();
  const isOther = b.country === OTHER;
  const country = isOther ? t(b.other_country, 80) : (countryValues().includes(b.country) ? b.country : '');
  const v = {
    name: t(b.name, 120), role: t(b.role, 120) || null, company: t(b.company, 160), email, home_country: t(b.home_country, 80) || null,
    country, sector: t(b.sector, 200), objective: t(b.objective, 3000), question: t(b.question, 4000),
    company_stage: STAGES[b.company_stage] ? b.company_stage : '', timing: TIMING[b.timing] ? b.timing : '',
    lang: pickLang(b.answer_lang || lang),
  };
  if (!v.name || !v.company || !v.country || !v.sector || !v.objective || !v.company_stage || !v.timing || !v.question) return { error: L.err_basic, v };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: L.err_email, v };
  if (b.consent !== 'on') return { error: L.err_consent, v };
  return { value: v };
}

async function create(v) {
  const ref = await nextRef();
  return db.one(`INSERT INTO africa_cases (ref, name, email, company, role, home_country, country, sector, objective, company_stage, timing, question, lang)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
  [ref, v.name, v.email, v.company, v.role, v.home_country, v.country, v.sector, v.objective, v.company_stage, v.timing, v.question, v.lang]);
}

module.exports = { LANGS, OTHER, COUNTRIES, STAGES, TIMING, STATUS_LABEL, tr, pickLang, clean, create, countryValues };
