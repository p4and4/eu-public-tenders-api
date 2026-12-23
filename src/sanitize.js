// Metadata normalization & best-effort PII redaction.
import { ALLOWED_LINK_HOSTS, ISO3_TO_ISO2, LANGUAGES } from './constants.js';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
// Matches international phone numbers (+49 ..., 0049 ...) and DACH local formats
// like "(030) 1234567" or "069/12345678", while avoiding ISO dates (2026-12-23),
// tender IDs (894758-2026), and 8-digit CPV codes (72200000).
const PHONE_INTL_RE = /(?:(?<=^|[^\dA-Za-z])(?:\+|00)[1-9]\d{0,2}(?:[\s./-]*\(?\d{1,5}\)?){2,5})/g;
const PHONE_DACH_LOCAL_RE = /(?:(?<=^|[^\dA-Za-z])(?:\(0\d{2,5}\)|0\d{2,5}[\/])[\s.-]*\d{3,5}(?:[\s.-]?\d{2,5}){0,3})/g;
const CTRL_RE = /[\u0000-\u001F\u007F]/g;

export function stripPiiText(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(CTRL_RE, ' ')
    .replace(EMAIL_RE, '[redacted]')
    .replace(PHONE_INTL_RE, '[redacted]')
    .replace(PHONE_DACH_LOCAL_RE, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function firstString(val) {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === 'string' && item.trim()) return item;
    }
  }
  return null;
}

function pickLocalized(map, preferredLang = 'en') {
  if (!map || typeof map !== 'object') return null;
  if (typeof map === 'string') return stripPiiText(map);

  const pref = LANGUAGES[preferredLang]?.tedLower || 'eng';
  const order = [pref, 'eng', 'deu', 'fra', 'ita', 'mul'];
  for (const key of order) {
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      const s = firstString(map[key]);
      if (s) return stripPiiText(s);
    }
  }
  for (const val of Object.values(map)) {
    const s = firstString(val);
    if (s) return stripPiiText(s);
  }
  return null;
}

function pickLocalizedMap(map) {
  if (!map || typeof map !== 'object') return {};
  const out = {};
  for (const [iso2, { tedLower }] of Object.entries(LANGUAGES)) {
    if (Object.prototype.hasOwnProperty.call(map, tedLower)) {
      const s = stripPiiText(firstString(map[tedLower]));
      if (s) out[iso2] = s;
    }
  }
  return out;
}

function normalizeDate(raw) {
  const s = firstString(raw);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : null;
}

function pickEarliestFutureOrFirstDate(raw) {
  if (typeof raw === 'string') return normalizeDate(raw);
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const dates = [...new Set(raw.map((item) => normalizeDate(item)).filter(Boolean))].sort();
  return dates[0] || null;
}

export function safeTedUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_LINK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function pickLink(linkMap, preferredLang = 'en') {
  if (!linkMap || typeof linkMap !== 'object') return null;
  const pref = LANGUAGES[preferredLang]?.tedUpper || 'ENG';
  const order = [pref, 'ENG', 'DEU', 'FRA', 'ITA', 'MUL'];
  for (const key of order) {
    if (Object.prototype.hasOwnProperty.call(linkMap, key)) {
      const safe = safeTedUrl(linkMap[key]);
      if (safe) return safe;
    }
  }
  for (const val of Object.values(linkMap)) {
    const safe = safeTedUrl(val);
    if (safe) return safe;
  }
  return null;
}

function normalizeCpv(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const code of raw) {
    if (typeof code === 'string' && /^\d{8}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  return out;
}

function normalizeCountry(raw) {
  const iso3 = firstString(raw);
  if (!iso3) return null;
  const upper = iso3.toUpperCase();
  return ISO3_TO_ISO2[upper] || upper;
}

function normalizeValue(raw) {
  const s = firstString(raw);
  if (s === null && typeof raw !== 'number') return null;
  const n = typeof raw === 'number' ? raw : Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function normalizeCurrency(raw) {
  const s = firstString(raw);
  if (!s) return null;
  const upper = s.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : null;
}

function normalizeContractNature(raw) {
  const s = firstString(raw);
  if (!s) return null;
  return stripPiiText(s.toLowerCase());
}

// Strict allowlist transformation: builds a brand-new object with ONLY documented metadata fields.
export function sanitizeNotice(raw, preferredLang = 'en') {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw['publication-number'] === 'string' ? raw['publication-number'].trim() : null;
  if (!id) return null;

  const cpvCodes = normalizeCpv(raw['classification-cpv']);
  const primaryCpv = cpvCodes[0] || null;
  const links = raw.links && typeof raw.links === 'object' ? raw.links : {};

  const fallbackHtml = `https://ted.europa.eu/${preferredLang === 'de' ? 'de' : 'en'}/notice/-/detail/${encodeURIComponent(id)}`;

  return {
    id,
    source: 'eu-ted',
    title: pickLocalized(raw['notice-title'], preferredLang),
    title_localized: pickLocalizedMap(raw['notice-title']),
    buyer_name: pickLocalized(raw['buyer-name'], preferredLang),
    country: normalizeCountry(raw['buyer-country']),
    city: pickLocalized(raw['buyer-city'], preferredLang),
    cpv_codes: cpvCodes,
    primary_cpv: primaryCpv,
    cpv_division: primaryCpv ? primaryCpv.slice(0, 2) : null,
    notice_type: typeof raw['notice-type'] === 'string' ? stripPiiText(raw['notice-type']) : null,
    procedure_type: typeof raw['procedure-type'] === 'string' ? stripPiiText(raw['procedure-type']) : null,
    contract_nature: normalizeContractNature(raw['contract-nature']),
    published_at: normalizeDate(raw['publication-date']),
    deadline_at: pickEarliestFutureOrFirstDate(raw['deadline-receipt-tender-date-lot']),
    estimated_value: normalizeValue(raw['estimated-value-proc']),
    currency: normalizeCurrency(raw['estimated-value-cur-proc']),
    source_url: pickLink(links.html, preferredLang) || fallbackHtml,
    pdf_url: pickLink(links.pdf, preferredLang),
    xml_url: pickLink(links.xml, preferredLang),
  };
}
