// Strict query parameter validation & safe TED Expert Query builder (zero query injection).
import {
  DACH_COUNTRIES, ISO2_TO_ISO3, LANGUAGES, LIMITS,
  STATUS_VALUES, NOTICE_TYPE_GROUPS, CONTRACT_NATURES, SORT_MAP,
} from './constants.js';

export class ValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.code = 'invalid_parameter';
    this.details = details;
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CPV_RE = /^\d{2,8}$/;
const TENDER_ID_RE = /^\d{1,8}-\d{4}$/;

export function validateTenderId(raw) {
  if (typeof raw !== 'string' || !TENDER_ID_RE.test(raw)) {
    throw new ValidationError('Invalid tender id format. Expected TED publication number like "894758-2026".', {
      param: 'id',
    });
  }
  return raw;
}

function parseDateParam(name, raw) {
  if (raw === null || raw === '') return null;
  const m = DATE_RE.exec(raw);
  if (!m) {
    throw new ValidationError(`Invalid ${name}: expected YYYY-MM-DD.`, { param: name });
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new ValidationError(`Invalid calendar date for ${name}.`, { param: name });
  }
  return raw;
}

function toTedDate(isoDate) {
  return isoDate.replace(/-/g, '');
}

function todayUtcIso(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function parseIntRange(name, raw, def, min, max) {
  if (raw === null || raw === '') return def;
  if (!/^\d+$/.test(raw)) {
    throw new ValidationError(`Invalid ${name}: expected integer between ${min} and ${max}.`, { param: name });
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ValidationError(`Invalid ${name}: must be between ${min} and ${max}.`, { param: name });
  }
  return n;
}

function parseCountries(raw) {
  if (raw === null || raw.trim() === '') {
    return { mode: 'list', codes: [...DACH_COUNTRIES] };
  }
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === 'ALL') {
    return { mode: 'all', codes: [] };
  }
  const parts = [...new Set(trimmed.split(',').map((s) => s.trim()).filter(Boolean))];
  if (parts.length === 0 || parts.length > LIMITS.MAX_COUNTRIES) {
    throw new ValidationError(`country must contain 1 to ${LIMITS.MAX_COUNTRIES} ISO-2 codes or "ALL".`, { param: 'country' });
  }
  for (const code of parts) {
    if (!Object.prototype.hasOwnProperty.call(ISO2_TO_ISO3, code)) {
      throw new ValidationError(`Unsupported country code "${code}". Use ISO-2 codes like DE, AT, CH, FR or ALL.`, { param: 'country' });
    }
  }
  parts.sort();
  return { mode: 'list', codes: parts };
}

function parseCpv(raw) {
  if (raw === null || raw.trim() === '') return [];
  const parts = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
  if (parts.length > LIMITS.MAX_CPV_CODES) {
    throw new ValidationError(`cpv accepts at most ${LIMITS.MAX_CPV_CODES} codes.`, { param: 'cpv' });
  }
  for (const code of parts) {
    if (!CPV_RE.test(code)) {
      throw new ValidationError(`Invalid CPV code "${code}". Expected 2 to 8 digits (e.g. 72 or 72200000).`, { param: 'cpv' });
    }
  }
  parts.sort();
  return parts;
}

function parseKeyword(raw) {
  if (raw === null || raw.trim() === '') return { raw: null, terms: [] };
  const trimmed = raw.trim();
  if (trimmed.length > LIMITS.MAX_QUERY_LENGTH) {
    throw new ValidationError(`q exceeds maximum length of ${LIMITS.MAX_QUERY_LENGTH} characters.`, { param: 'q' });
  }
  // Extract safe Unicode letter/digit/hyphen tokens only — prevents any TED Expert Query syntax injection.
  const matches = trimmed.match(/[\p{L}\p{N}][\p{L}\p{N}\-]{0,39}/gu) || [];
  const terms = matches.filter((t) => t.length >= 2).slice(0, LIMITS.MAX_QUERY_TERMS);
  if (terms.length === 0) {
    throw new ValidationError('q must contain at least one alphanumeric keyword of at least 2 characters.', { param: 'q' });
  }
  return { raw: terms.join(' '), terms };
}

export function parseLang(raw) {
  if (raw === null || raw === '') return 'en';
  const v = raw.trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LANGUAGES, v)) {
    throw new ValidationError(`Invalid lang "${raw}". Supported: ${Object.keys(LANGUAGES).join(', ')}.`, { param: 'lang' });
  }
  return v;
}

export function parseSearchQuery(searchParams, nowMs = Date.now()) {
  const country = parseCountries(searchParams.get('country'));
  const cpv = parseCpv(searchParams.get('cpv'));
  const keyword = parseKeyword(searchParams.get('q'));

  const statusRaw = (searchParams.get('status') || 'open').trim().toLowerCase();
  if (!STATUS_VALUES.includes(statusRaw)) {
    throw new ValidationError(`Invalid status "${statusRaw}". Supported: ${STATUS_VALUES.join(', ')}.`, { param: 'status' });
  }

  let noticeType = searchParams.get('notice_type');
  if (noticeType === null || noticeType.trim() === '') {
    noticeType = statusRaw === 'awarded' ? 'award' : (statusRaw === 'open' ? 'tender' : 'all');
  } else {
    noticeType = noticeType.trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(NOTICE_TYPE_GROUPS, noticeType)) {
      throw new ValidationError(`Invalid notice_type "${noticeType}". Supported: ${Object.keys(NOTICE_TYPE_GROUPS).join(', ')}.`, { param: 'notice_type' });
    }
  }

  const natureRaw = searchParams.get('contract_nature');
  let contractNature = null;
  if (natureRaw !== null && natureRaw.trim() !== '') {
    const v = natureRaw.trim().toLowerCase();
    if (!CONTRACT_NATURES.includes(v)) {
      throw new ValidationError(`Invalid contract_nature "${natureRaw}". Supported: ${CONTRACT_NATURES.join(', ')}.`, { param: 'contract_nature' });
    }
    contractNature = v;
  }

  const deadlineFrom = parseDateParam('deadline_from', searchParams.get('deadline_from'));
  const deadlineTo = parseDateParam('deadline_to', searchParams.get('deadline_to'));
  if (deadlineFrom && deadlineTo && deadlineFrom > deadlineTo) {
    throw new ValidationError('deadline_from cannot be after deadline_to.', { param: 'deadline_from' });
  }

  const publishedFrom = parseDateParam('published_from', searchParams.get('published_from'));
  const publishedTo = parseDateParam('published_to', searchParams.get('published_to'));
  if (publishedFrom && publishedTo && publishedFrom > publishedTo) {
    throw new ValidationError('published_from cannot be after published_to.', { param: 'published_from' });
  }

  const lang = parseLang(searchParams.get('lang'));

  const sortRaw = (searchParams.get('sort') || 'published_desc').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(SORT_MAP, sortRaw)) {
    throw new ValidationError(`Invalid sort "${sortRaw}". Supported: ${Object.keys(SORT_MAP).join(', ')}.`, { param: 'sort' });
  }

  const limit = parseIntRange('limit', searchParams.get('limit'), LIMITS.DEFAULT_LIMIT, 1, LIMITS.MAX_LIMIT);
  const page = parseIntRange('page', searchParams.get('page'), 1, 1, LIMITS.MAX_PAGE);

  const effectiveDeadlineFrom = statusRaw === 'open'
    ? (deadlineFrom && deadlineFrom > todayUtcIso(nowMs) ? deadlineFrom : todayUtcIso(nowMs))
    : deadlineFrom;

  return {
    country,
    cpv,
    q: keyword.raw,
    qTerms: keyword.terms,
    status: statusRaw,
    noticeType,
    contractNature,
    deadlineFrom: effectiveDeadlineFrom,
    deadlineTo,
    publishedFrom,
    publishedTo,
    lang,
    sort: sortRaw,
    limit,
    page,
  };
}

export function buildTedSearchPayload(params) {
  const clauses = [];

  if (params.country.mode === 'list' && params.country.codes.length > 0) {
    const iso3 = params.country.codes.map((c) => ISO2_TO_ISO3[c]);
    clauses.push(`buyer-country IN (${iso3.join(' ')})`);
  }

  if (params.cpv.length > 0) {
    const expanded = params.cpv.map((c) => (c.length < 8 ? `${c}*` : c));
    clauses.push(`classification-cpv = (${expanded.join(' OR ')})`);
  }

  if (params.qTerms.length > 0) {
    // Double-check each term has no quotes or backslashes (defense in depth)
    const safeTerms = params.qTerms.map((t) => `"${t.replace(/["\\]/g, '')}"`);
    clauses.push(`FT ~ (${safeTerms.join(' AND ')})`);
  }

  const types = NOTICE_TYPE_GROUPS[params.noticeType] || [];
  if (types.length > 0) {
    clauses.push(`notice-type IN (${types.join(' ')})`);
  }

  if (params.contractNature) {
    clauses.push(`contract-nature = ${params.contractNature}`);
  }

  if (params.deadlineFrom) {
    clauses.push(`deadline-receipt-tender-date-lot >= ${toTedDate(params.deadlineFrom)}`);
  }
  if (params.deadlineTo) {
    clauses.push(`deadline-receipt-tender-date-lot <= ${toTedDate(params.deadlineTo)}`);
  }
  if (params.publishedFrom) {
    clauses.push(`publication-date >= ${toTedDate(params.publishedFrom)}`);
  }
  if (params.publishedTo) {
    clauses.push(`publication-date <= ${toTedDate(params.publishedTo)}`);
  }

  // TED requires at least one filter clause before SORT BY
  if (clauses.length === 0) {
    clauses.push('publication-date >= 20200101');
  }

  const sortExpr = SORT_MAP[params.sort];
  const query = `${clauses.join(' AND ')} SORT BY ${sortExpr}`;
  const scope = params.status === 'open' ? 'ACTIVE' : 'ALL';

  return {
    query,
    scope,
    limit: params.limit,
    page: params.page,
  };
}

export function buildTedIdPayload(id) {
  return {
    query: `publication-number = ${id}`,
    scope: 'ALL',
    limit: 1,
    page: 1,
  };
}
