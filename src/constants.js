// EU & DACH Public Tenders API — Constants, Allowlists & CPV Directory
export const SERVICE_NAME = 'eu-public-tenders-api';
export const VERSION = '0.1.0';

export const TED_SEARCH_URL = 'https://api.ted.europa.eu/v3/notices/search';
export const ALLOWED_UPSTREAM_HOSTS = Object.freeze(new Set(['api.ted.europa.eu']));
export const ALLOWED_LINK_HOSTS = Object.freeze(new Set(['ted.europa.eu']));

// Strict allowlist of non-personal metadata fields requested from EU TED API v3.
// NEVER request contact-point, email, phone, fax, or touchpoint fields.
export const TED_REQUEST_FIELDS = Object.freeze([
  'publication-number',
  'notice-title',
  'buyer-name',
  'buyer-country',
  'buyer-city',
  'publication-date',
  'deadline-receipt-tender-date-lot',
  'classification-cpv',
  'notice-type',
  'procedure-type',
  'contract-nature',
  'estimated-value-proc',
  'estimated-value-cur-proc',
  'links',
]);

export const LIMITS = Object.freeze({
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 50,
  MAX_PAGE: 100,
  MAX_COUNTRIES: 10,
  MAX_CPV_CODES: 10,
  MAX_QUERY_LENGTH: 100,
  MAX_QUERY_TERMS: 6,
  MAX_URL_LENGTH: 2048,
  MAX_UPSTREAM_BYTES: 2 * 1024 * 1024, // 2 MiB hard cap
  DEFAULT_UPSTREAM_TIMEOUT_MS: 8000,
  MIN_UPSTREAM_TIMEOUT_MS: 1000,
  MAX_UPSTREAM_TIMEOUT_MS: 15000,
  DEFAULT_SEARCH_CACHE_TTL: 900,       // 15 min
  DEFAULT_DETAIL_CACHE_TTL: 3600,      // 60 min
  LRU_MAX_ENTRIES: 100,                // Bounded in-isolate burst cache
  LRU_MAX_ENTRY_BYTES: 512 * 1024,     // 512 KiB max cached entry size
  MIN_SECRET_LENGTH: 16,
});

export const DACH_COUNTRIES = Object.freeze(['DE', 'AT', 'CH']);

// ISO 3166-1 alpha-2 -> alpha-3 mapping for DACH, EU-27, EEA & UK
export const ISO2_TO_ISO3 = Object.freeze({
  DE: 'DEU', AT: 'AUT', CH: 'CHE',
  BE: 'BEL', BG: 'BGR', CY: 'CYP', CZ: 'CZE', DK: 'DNK',
  EE: 'EST', ES: 'ESP', FI: 'FIN', FR: 'FRA', GR: 'GRC',
  HR: 'HRV', HU: 'HUN', IE: 'IRL', IT: 'ITA', LT: 'LTU',
  LU: 'LUX', LV: 'LVA', MT: 'MLT', NL: 'NLD', PL: 'POL',
  PT: 'PRT', RO: 'ROU', SE: 'SWE', SI: 'SVN', SK: 'SVK',
  NO: 'NOR', IS: 'ISL', LI: 'LIE', GB: 'GBR',
});

export const ISO3_TO_ISO2 = Object.freeze(
  Object.fromEntries(Object.entries(ISO2_TO_ISO3).map(([k, v]) => [v, k]))
);

export const LANGUAGES = Object.freeze({
  de: { tedLower: 'deu', tedUpper: 'DEU' },
  en: { tedLower: 'eng', tedUpper: 'ENG' },
  fr: { tedLower: 'fra', tedUpper: 'FRA' },
  it: { tedLower: 'ita', tedUpper: 'ITA' },
});

export const STATUS_VALUES = Object.freeze(['open', 'all', 'awarded']);

export const NOTICE_TYPE_GROUPS = Object.freeze({
  tender: Object.freeze(['cn-standard', 'cn-social', 'cn-desg', 'pin-cfc-standard', 'pin-cfc-social']),
  award: Object.freeze(['can-standard', 'can-social', 'can-desg']),
  prior_info: Object.freeze(['pin-only', 'pin-buyer']),
  all: Object.freeze([]),
});

export const CONTRACT_NATURES = Object.freeze(['services', 'supplies', 'works']);

export const SORT_MAP = Object.freeze({
  published_desc: 'publication-date DESC',
  published_asc: 'publication-date',
  deadline_asc: 'deadline-receipt-tender-date-lot',
  deadline_desc: 'deadline-receipt-tender-date-lot DESC',
});

export const ATTRIBUTION = Object.freeze({
  source: 'Tenders Electronic Daily (TED) — Publications Office of the European Union',
  source_url: 'https://ted.europa.eu',
  license: 'European Union Open Data (Commission Decision 2011/833/EU / CC BY 4.0)',
  pii_policy: 'Metadata only (no contact fields requested from upstream) + best-effort email/phone redaction.',
});

// Official 45 top-level 2-digit CPV divisions (EN & DE)
export const CPV_DIVISIONS = Object.freeze([
  { code: '03', en: 'Agricultural, farming, fishing, forestry and related products', de: 'Erzeugnisse der Landwirtschaft, Fischerei, Forstwirtschaft' },
  { code: '09', en: 'Petroleum products, fuel, electricity and other sources of energy', de: 'Erdölerzeugnisse, Brennstoffe, Elektrizität und andere Energiequellen' },
  { code: '14', en: 'Mining, basic metals and related products', de: 'Bergbau, Grundmetalle und zugehörige Erzeugnisse' },
  { code: '15', en: 'Food, beverages, tobacco and related products', de: 'Nahrungsmittel, Getränke, Tabak und zugehörige Erzeugnisse' },
  { code: '16', en: 'Agricultural machinery', de: 'Landwirtschaftliche Maschinen' },
  { code: '18', en: 'Clothing, footwear, luggage articles and accessories', de: 'Bekleidung, Schuhe, Reisegepäck und Zubehör' },
  { code: '19', en: 'Leather and textile fabrics, plastic and rubber materials', de: 'Leder- und Textilstoffe, Kunststoff- und Gummimaterialien' },
  { code: '22', en: 'Printed matter and related products', de: 'Drucksachen und zugehörige Erzeugnisse' },
  { code: '24', en: 'Chemical products', de: 'Chemische Erzeugnisse' },
  { code: '30', en: 'Office and computing machinery, equipment and supplies', de: 'Büro- und Computeranlagen, -ausrüstung und -bedarf' },
  { code: '31', en: 'Electrical machinery, apparatus, equipment and consumables; lighting', de: 'Elektrische Maschinen, Geräte, Ausstattung und Verbrauchsartikel; Beleuchtung' },
  { code: '32', en: 'Radio, television, communication, telecommunication and related equipment', de: 'Rundfunk-, Fernseh-, Kommunikations-, Telekommunikationsausrüstung' },
  { code: '33', en: 'Medical equipments, pharmaceuticals and personal care products', de: 'Medizinische Ausrüstungen, Arzneimittel und Körperpflegeprodukte' },
  { code: '34', en: 'Transport equipment and auxiliary products to transportation', de: 'Transportmittel und Nebenerzeugnisse für den Transport' },
  { code: '35', en: 'Security, fire-fighting, police and defence equipment', de: 'Sicherheits-, Brandbekämpfungs-, Polizei- und Verteidigungsausrüstung' },
  { code: '37', en: 'Musical instruments, sport goods, games, toys, handicraft, art materials', de: 'Musikinstrumente, Sportartikel, Spiele, Spielzeug, Kunsthandwerk' },
  { code: '38', en: 'Laboratory, optical and precision equipments', de: 'Labor-, optische und Präzisionsgeräte' },
  { code: '39', en: 'Furniture, furnishings, domestic appliances and cleaning products', de: 'Möbel, Einrichtungsgegenstände, Haushaltsgeräte und Reinigungsmittel' },
  { code: '41', en: 'Collected and purified water', de: 'Gesammeltes und aufbereitetes Wasser' },
  { code: '42', en: 'Industrial machinery', de: 'Industriemaschinen' },
  { code: '43', en: 'Machinery for mining, quarrying, construction equipment', de: 'Maschinen für Bergbau, Steinbruchbetrieb und Bauwesen' },
  { code: '44', en: 'Construction structures and materials; auxiliary products to construction', de: 'Baukonstruktionen und Baustoffe; Bauhilfsstoffe' },
  { code: '45', en: 'Construction work', de: 'Bauarbeiten' },
  { code: '48', en: 'Software package and information systems', de: 'Softwarepaket und Informationssysteme' },
  { code: '50', en: 'Repair and maintenance services', de: 'Reparatur- und Wartungsdienste' },
  { code: '51', en: 'Installation services', de: 'Installationsarbeiten' },
  { code: '55', en: 'Hotel, restaurant and retail trade services', de: 'Dienstleistungen des Hotel- und Gaststättengewerbes und des Einzelhandels' },
  { code: '60', en: 'Transport services (excl. waste transport)', de: 'Transportgewerbe (ohne Abfalltransport)' },
  { code: '63', en: 'Supporting and auxiliary transport services; travel agencies services', de: 'Hilfs- und Nebentätigkeiten für den Verkehr; Reisebüros' },
  { code: '64', en: 'Postal and telecommunications services', de: 'Post- und Fernmeldedienste' },
  { code: '65', en: 'Public utilities', de: 'Öffentliche Versorgungsbetriebe' },
  { code: '66', en: 'Financial and insurance services', de: 'Finanz- und Versicherungsdienstleistungen' },
  { code: '70', en: 'Real estate services', de: 'Dienstleistungen im Immobilienbereich' },
  { code: '71', en: 'Architectural, construction, engineering and inspection services', de: 'Dienstleistungen von Architektur-, Konstruktions- und Ingenieurbüros und Prüfstellen' },
  { code: '72', en: 'IT services: consulting, software development, Internet and support', de: 'IT-Dienste: Beratung, Software-Entwicklung, Internet und Hilfestellung' },
  { code: '73', en: 'Research and development services and related consultancy services', de: 'Forschungs- und Entwicklungsdienste und zugehörige Beratung' },
  { code: '75', en: 'Administration, defence and social security services', de: 'Dienstleistungen der öffentlichen Verwaltung, Verteidigung und Sozialversicherung' },
  { code: '76', en: 'Services related to the oil and gas industry', de: 'Dienstleistungen für die Erdöl- und Erdgasindustrie' },
  { code: '77', en: 'Agricultural, forestry, horticultural, aquacultural and apicultural services', de: 'Dienstleistungen für Land- und Forstwirtschaft, Gartenbau, Aquakultur' },
  { code: '79', en: 'Business services: law, marketing, consulting, recruitment, printing and security', de: 'Dienstleistungen für Unternehmen: Recht, Marketing, Beratung, Personal, Druck, Sicherheit' },
  { code: '80', en: 'Education and training services', de: 'Allgemeine und berufliche Bildung' },
  { code: '85', en: 'Health and social work services', de: 'Dienstleistungen des Gesundheits- und Sozialwesens' },
  { code: '90', en: 'Sewage, refuse, cleaning and environmental services', de: 'Abwasser- und Abfallbeseitigungs-, Reinigungs- und Umweltschutzdienste' },
  { code: '92', en: 'Recreational, cultural and sporting services', de: 'Dienstleistungen in den Bereichen Erholung, Kultur und Sport' },
  { code: '98', en: 'Other community, social and personal services', de: 'Sonstige gemeinschaftliche, soziale und persönliche Dienstleistungen' },
]);
