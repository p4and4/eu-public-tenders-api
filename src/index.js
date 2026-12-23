// EU & DACH Public Tenders API — Cloudflare Worker Entry Point
// Official EU TED Open Data Search API v3 · 0 EUR fixed costs · Metadata only.
import {
  ATTRIBUTION, CONTRACT_NATURES, CPV_DIVISIONS, DACH_COUNTRIES,
  ISO2_TO_ISO3, LANGUAGES, LIMITS, NOTICE_TYPE_GROUPS,
  SERVICE_NAME, SORT_MAP, STATUS_VALUES, VERSION,
} from './constants.js';
import { authenticate } from './auth.js';
import {
  ValidationError, buildTedIdPayload, buildTedSearchPayload,
  parseLang, parseSearchQuery, validateTenderId,
} from './query.js';
import { sanitizeNotice } from './sanitize.js';
import { UpstreamError, queryTed } from './ted.js';

const CORS_HEADERS = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'X-API-Key, X-RapidAPI-Key, X-RapidAPI-Host, Content-Type',
  'access-control-max-age': '86400',
  'access-control-expose-headers': 'X-Request-Id, X-Cache',
});

const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
});

function jsonResponse(status, body, requestId, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-request-id': requestId,
      ...SECURITY_HEADERS,
      ...CORS_HEADERS,
      ...extra,
    },
  });
}

function errorResponse(status, code, message, requestId, details) {
  const payload = { error: { code, message } };
  if (details) payload.error.details = details;
  return jsonResponse(status, payload, requestId, { 'cache-control': 'no-store' });
}

export async function handleRequest(request, env, ctx, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const requestId = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function')
    ? globalThis.crypto.randomUUID()
    : String(nowMs);

  if (request.url.length > LIMITS.MAX_URL_LENGTH) {
    return errorResponse(414, 'uri_too_long', `Request URL exceeds ${LIMITS.MAX_URL_LENGTH} characters.`, requestId);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return errorResponse(400, 'invalid_url', 'Malformed request URL.', requestId);
  }

  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...CORS_HEADERS } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse(405, 'method_not_allowed', 'Only GET and HEAD methods are supported.', requestId);
  }

  // Public liveness probe: no auth, no upstream call, strictly {"status":"ok"}.
  if (path === '/v1/health') {
    return jsonResponse(200, { status: 'ok' }, requestId, { 'cache-control': 'no-store' });
  }

  // Authenticate BEFORE route lookup so unauthenticated callers cannot probe endpoints (401 instead of 404).
  const auth = authenticate(request, env);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.code, auth.message, requestId);
  }

  const isRoot = path === '/';
  const isMeta = path === '/v1/meta';
  const isCpv = path === '/v1/meta/cpv';
  const isSearch = path === '/v1/tenders' || path === '/v1/tenders/search';
  const detailMatch = /^\/v1\/tenders\/([^/]+)$/.exec(path);
  const isDetail = Boolean(detailMatch) && detailMatch[1] !== 'search';

  if (!isRoot && !isMeta && !isCpv && !isSearch && !isDetail) {
    return errorResponse(404, 'not_found', 'Unknown endpoint. See /v1/meta, /v1/meta/cpv, /v1/tenders, and /v1/tenders/{id}.', requestId);
  }

  if (isRoot) {
    return jsonResponse(200, {
      service: SERVICE_NAME,
      version: VERSION,
      endpoints: ['/v1/health', '/v1/meta', '/v1/meta/cpv', '/v1/tenders', '/v1/tenders/search', '/v1/tenders/{id}'],
    }, requestId, { 'cache-control': 'no-store' });
  }

  if (isMeta) {
    return jsonResponse(200, {
      data: {
        service: SERVICE_NAME,
        version: VERSION,
        mode: 'metadata_only',
        pii_redaction: 'best_effort',
        attribution: ATTRIBUTION,
        defaults: {
          country: DACH_COUNTRIES,
          status: 'open',
          lang: 'en',
          sort: 'published_desc',
          limit: LIMITS.DEFAULT_LIMIT,
        },
        supported_filters: {
          countries: Object.keys(ISO2_TO_ISO3),
          languages: Object.keys(LANGUAGES),
          status: STATUS_VALUES,
          notice_types: Object.keys(NOTICE_TYPE_GROUPS),
          contract_natures: CONTRACT_NATURES,
          sort: Object.keys(SORT_MAP),
          max_limit: LIMITS.MAX_LIMIT,
          max_page: LIMITS.MAX_PAGE,
        },
      },
    }, requestId, { 'cache-control': 'private, max-age=3600' });
  }

  if (isCpv) {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (q.length > 60) {
      return errorResponse(400, 'invalid_parameter', 'q must be at most 60 characters.', requestId, { param: 'q' });
    }
    const items = q
      ? CPV_DIVISIONS.filter((d) =>
          d.code.includes(q) || d.en.toLowerCase().includes(q) || d.de.toLowerCase().includes(q)
        )
      : CPV_DIVISIONS;
    return jsonResponse(200, {
      data: items,
      meta: { total: items.length, source: 'EU Common Procurement Vocabulary (CPV) 2008' },
    }, requestId, { 'cache-control': 'private, max-age=86400' });
  }

  if (isSearch) {
    let params;
    try {
      params = parseSearchQuery(url.searchParams, nowMs);
    } catch (err) {
      if (err instanceof ValidationError) {
        return errorResponse(err.status, err.code, err.message, requestId, err.details);
      }
      return errorResponse(400, 'invalid_parameter', 'Invalid query parameters.', requestId);
    }

    const tedPayload = buildTedSearchPayload(params);
    const cacheKey = `search:${JSON.stringify({ q: tedPayload.query, s: tedPayload.scope, l: tedPayload.limit, p: tedPayload.page })}`;

    let result;
    try {
      result = await queryTed(tedPayload, {
        env,
        ctx,
        fetchImpl: deps.fetchImpl ?? fetch,
        cacheImpl: deps.cacheImpl,
        isolateCacheImpl: deps.isolateCacheImpl,
        cacheKey,
        cacheTtlKey: 'SEARCH_CACHE_TTL_SECONDS',
        defaultTtl: LIMITS.DEFAULT_SEARCH_CACHE_TTL,
        upstreamUrl: deps.upstreamUrl,
        nowMs,
      });
    } catch (err) {
      if (err instanceof UpstreamError) {
        return errorResponse(err.status, err.code, err.message, requestId);
      }
      return errorResponse(500, 'internal_error', 'Unexpected internal error.', requestId);
    }

    const items = result.data.notices
      .map((n) => sanitizeNotice(n, params.lang))
      .filter(Boolean);

    const total = result.data.totalNoticeCount;
    const hasMore = params.page * params.limit < total && params.page < LIMITS.MAX_PAGE;

    return jsonResponse(200, {
      data: items,
      pagination: {
        page: params.page,
        limit: params.limit,
        returned: items.length,
        total,
        has_more: hasMore,
      },
      meta: {
        source: ATTRIBUTION.source,
        license: ATTRIBUTION.license,
        pii_redaction: 'best_effort',
        cached: result.cached,
        filters: {
          country: params.country.mode === 'all' ? 'ALL' : params.country.codes,
          cpv: params.cpv,
          q: params.q,
          status: params.status,
          notice_type: params.noticeType,
          contract_nature: params.contractNature,
          deadline_from: params.deadlineFrom,
          deadline_to: params.deadlineTo,
          published_from: params.publishedFrom,
          published_to: params.publishedTo,
          lang: params.lang,
          sort: params.sort,
        },
      },
    }, requestId, {
      'cache-control': 'private, max-age=300',
      'x-cache': result.cached ? 'HIT' : 'MISS',
    });
  }

  // Detail endpoint: GET /v1/tenders/:id
  let tenderId;
  let lang;
  try {
    tenderId = validateTenderId(decodeURIComponent(detailMatch[1]));
    lang = parseLang(url.searchParams.get('lang'));
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.status, err.code, err.message, requestId, err.details);
    }
    return errorResponse(400, 'invalid_parameter', 'Invalid tender id.', requestId);
  }

  const idPayload = buildTedIdPayload(tenderId);
  const cacheKey = `detail:${tenderId}`;

  let result;
  try {
    result = await queryTed(idPayload, {
      env,
      ctx,
      fetchImpl: deps.fetchImpl ?? fetch,
      cacheImpl: deps.cacheImpl,
      isolateCacheImpl: deps.isolateCacheImpl,
      cacheKey,
      cacheTtlKey: 'DETAIL_CACHE_TTL_SECONDS',
      defaultTtl: LIMITS.DEFAULT_DETAIL_CACHE_TTL,
      upstreamUrl: deps.upstreamUrl,
      nowMs,
    });
  } catch (err) {
    if (err instanceof UpstreamError) {
      return errorResponse(err.status, err.code, err.message, requestId);
    }
    return errorResponse(500, 'internal_error', 'Unexpected internal error.', requestId);
  }

  const first = result.data.notices[0];
  const item = first ? sanitizeNotice(first, lang) : null;
  if (!item) {
    return errorResponse(404, 'tender_not_found', `Tender "${tenderId}" was not found.`, requestId);
  }

  return jsonResponse(200, {
    data: item,
    meta: {
      source: ATTRIBUTION.source,
      license: ATTRIBUTION.license,
      pii_redaction: 'best_effort',
      cached: result.cached,
    },
  }, requestId, {
    'cache-control': 'private, max-age=600',
    'x-cache': result.cached ? 'HIT' : 'MISS',
  });
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
