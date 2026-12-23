import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/index.js';
import { safeEqual, parseApiKeys } from '../src/auth.js';
import { buildTedSearchPayload, parseSearchQuery } from '../src/query.js';
import { sanitizeNotice, stripPiiText, safeTedUrl } from '../src/sanitize.js';
import { IsolateLruCache, assertAllowedUpstreamUrl, readBoundedText } from '../src/ted.js';

const SECRET = 'test-rapidapi-proxy-secret-0123456789';
const PARTNER_KEY = 'partner-key-0123456789abcdef';
const ENV = {
  RAPIDAPI_PROXY_SECRET: SECRET,
  API_KEYS: `agency:${PARTNER_KEY},short:too-short`,
  SEARCH_CACHE_TTL_SECONDS: '900',
  DETAIL_CACHE_TTL_SECONDS: '3600',
  UPSTREAM_TIMEOUT_MS: '5000',
};
const NOW = Date.parse('2026-12-23T12:00:00Z');

const SAMPLE_NOTICE = {
  'publication-number': '894758-2026',
  'notice-type': 'cn-standard',
  'procedure-type': 'open',
  'contract-nature': ['services', 'services'],
  'classification-cpv': ['72200000', '48000000', '72200000'],
  'buyer-country': ['DEU'],
  'buyer-city': { mul: ['Frankfurt am Main'] },
  'buyer-name': { deu: ['Stadt Frankfurt am Main'] },
  'notice-title': {
    deu: 'Deutschland – Softwareentwicklung – Cloud-Plattform Betrieb',
    eng: 'Germany – Software development – Cloud Platform Operations',
  },
  'publication-date': '2026-12-23+01:00',
  'deadline-receipt-tender-date-lot': ['2027-01-25+01:00', '2027-01-19+01:00'],
  'estimated-value-proc': '450000.50',
  'estimated-value-cur-proc': 'EUR',
  links: {
    html: {
      DEU: 'https://ted.europa.eu/de/notice/-/detail/894758-2026',
      ENG: 'https://ted.europa.eu/en/notice/-/detail/894758-2026',
    },
    pdf: {
      DEU: 'https://ted.europa.eu/de/notice/894758-2026/pdf',
      ENG: 'https://ted.europa.eu/en/notice/894758-2026/pdf',
    },
    xml: {
      MUL: 'https://ted.europa.eu/en/notice/894758-2026/xml',
    },
  },
};

function makeFetch(notices = [SAMPLE_NOTICE], total = notices.length, capture = null) {
  return async (url, init) => {
    if (capture) capture.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ totalNoticeCount: total, notices }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

function makeMemoryCache() {
  const store = new Map();
  return {
    async match(req) {
      const hit = store.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      store.set(req.url, res.clone());
    },
  };
}

function authedReq(path, headers = {}) {
  return new Request(`https://eu-public-tenders-api.p.rapidapi.com${path}`, {
    headers: { 'x-rapidapi-proxy-secret': SECRET, ...headers },
  });
}

test('GET /v1/health returns strictly {"status":"ok"} without auth or upstream', async () => {
  let called = false;
  const res = await handleRequest(
    new Request('https://eu-public-tenders-api.p.rapidapi.com/v1/health'),
    {}, // empty env — health must still succeed
    {},
    { fetchImpl: async () => { called = true; throw new Error('should not fetch'); }, nowMs: NOW }
  );
  assert.equal(res.status, 200);
  assert.equal(called, false);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal((res.headers.get('access-control-allow-headers') || '').includes('X-RapidAPI-Proxy-Secret'), false);
  const body = await res.json();
  assert.deepEqual(body, { status: 'ok' });
});

test('Auth strictly fail-closed: 503 when unconfigured or short (<16) secret; ALLOW_UNAUTHENTICATED ignored; 401 before 404', async () => {
  const r503Empty = await handleRequest(new Request('https://x.test/v1/meta'), {}, {}, { nowMs: NOW });
  assert.equal(r503Empty.status, 503);
  assert.equal((await r503Empty.json()).error.code, 'auth_not_configured');

  // Short (< 16 chars) RAPIDAPI_PROXY_SECRET must fail closed with 503
  const r503Short = await handleRequest(
    new Request('https://x.test/v1/meta', { headers: { 'x-rapidapi-proxy-secret': 'short-secret' } }),
    { RAPIDAPI_PROXY_SECRET: 'short-secret' },
    {},
    { nowMs: NOW }
  );
  assert.equal(r503Short.status, 503);
  assert.equal((await r503Short.json()).error.code, 'auth_not_configured');

  // ALLOW_UNAUTHENTICATED must have zero effect (removed)
  const r503Bypass = await handleRequest(
    new Request('https://x.test/v1/meta'),
    { ALLOW_UNAUTHENTICATED: 'true' },
    {},
    { nowMs: NOW }
  );
  assert.equal(r503Bypass.status, 503);

  // Unauthenticated request to unknown route must return 401, NOT 404
  const r401Unknown = await handleRequest(new Request('https://x.test/v1/does-not-exist'), ENV, {}, { nowMs: NOW });
  assert.equal(r401Unknown.status, 401);

  const r401Wrong = await handleRequest(
    new Request('https://x.test/v1/meta', { headers: { 'x-rapidapi-proxy-secret': 'wrong-secret-0123456789' } }),
    ENV, {}, { nowMs: NOW }
  );
  assert.equal(r401Wrong.status, 401);

  const r200Proxy = await handleRequest(authedReq('/v1/meta'), ENV, {}, { nowMs: NOW });
  assert.equal(r200Proxy.status, 200);
  assert.match(r200Proxy.headers.get('cache-control') || '', /^private,/);

  const r200Key = await handleRequest(
    new Request('https://x.test/v1/meta', { headers: { 'x-api-key': PARTNER_KEY } }),
    ENV, {}, { nowMs: NOW }
  );
  assert.equal(r200Key.status, 200);

  const r401ShortKey = await handleRequest(
    new Request('https://x.test/v1/meta', { headers: { 'x-api-key': 'too-short' } }),
    ENV, {}, { nowMs: NOW }
  );
  assert.equal(r401ShortKey.status, 401);
});

test('safeEqual & parseApiKeys unit checks', () => {
  assert.equal(safeEqual('abc123', 'abc123'), true);
  assert.equal(safeEqual('abc123', 'abc124'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(parseApiKeys('a:short,b:0123456789abcdef').length, 1);
});

test('HTTP methods, authenticated unknown routes (404), and oversized URL (414)', async () => {
  const opt = await handleRequest(new Request('https://x.test/v1/tenders', { method: 'OPTIONS' }), ENV, {});
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal((opt.headers.get('access-control-allow-headers') || '').includes('X-RapidAPI-Proxy-Secret'), false);

  const post = await handleRequest(new Request('https://x.test/v1/tenders', { method: 'POST' }), ENV, {});
  assert.equal(post.status, 405);

  const notFound = await handleRequest(authedReq('/v1/unknown'), ENV, {});
  assert.equal(notFound.status, 404);

  const longUrl = 'https://x.test/v1/tenders?q=' + 'a'.repeat(2100);
  const uriTooLong = await handleRequest(new Request(longUrl, { headers: { 'x-rapidapi-proxy-secret': SECRET } }), ENV, {});
  assert.equal(uriTooLong.status, 414);
});

test('GET /v1/meta/cpv lists all 45 divisions, uses private Cache-Control, and supports ?q= search', async () => {
  const allRes = await handleRequest(authedReq('/v1/meta/cpv'), ENV, {});
  assert.equal(allRes.status, 200);
  assert.match(allRes.headers.get('cache-control') || '', /^private,/);
  const allBody = await allRes.json();
  assert.equal(allBody.data.length, 45);

  const filteredRes = await handleRequest(authedReq('/v1/meta/cpv?q=software'), ENV, {});
  assert.equal(filteredRes.status, 200);
  const filteredBody = await filteredRes.json();
  assert.ok(filteredBody.data.some((d) => d.code === '48'));
  assert.ok(filteredBody.data.some((d) => d.code === '72'));

  const tooLong = await handleRequest(authedReq('/v1/meta/cpv?q=' + 'x'.repeat(65)), ENV, {});
  assert.equal(tooLong.status, 400);
});

test('GET /v1/tenders returns normalized DACH open tenders and respects filters', async () => {
  const calls = [];
  const res = await handleRequest(
    authedReq('/v1/tenders?country=DE,AT&cpv=72,48000000&q=Cloud%20Plattform&contract_nature=services&sort=deadline_asc&lang=de&limit=10&page=1'),
    ENV,
    {},
    { fetchImpl: makeFetch([SAMPLE_NOTICE], 42, calls), cacheImpl: null, isolateCacheImpl: new IsolateLruCache(), nowMs: NOW }
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-cache'), 'MISS');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.ted.europa.eu/v3/notices/search');
  assert.equal(calls[0].init.redirect, 'error');
  assert.match(calls[0].body.query, /buyer-country IN \(AUT DEU\)/);
  assert.match(calls[0].body.query, /classification-cpv = \(48000000 OR 72\*\)/);
  assert.match(calls[0].body.query, /FT ~ \("Cloud" AND "Plattform"\)/);
  assert.match(calls[0].body.query, /contract-nature = services/);
  assert.match(calls[0].body.query, /deadline-receipt-tender-date-lot >= 20261223/);
  assert.match(calls[0].body.query, /SORT BY deadline-receipt-tender-date-lot$/);

  const body = await res.json();
  assert.equal(body.pagination.total, 42);
  assert.equal(body.pagination.has_more, true);
  assert.equal(body.meta.pii_redaction, 'best_effort');
  assert.equal(body.data.length, 1);
  const t = body.data[0];
  assert.equal(t.id, '894758-2026');
  assert.equal(t.country, 'DE');
  assert.equal(t.city, 'Frankfurt am Main');
  assert.equal(t.buyer_name, 'Stadt Frankfurt am Main');
  assert.equal(t.title, 'Deutschland – Softwareentwicklung – Cloud-Plattform Betrieb');
  assert.deepEqual(t.cpv_codes, ['72200000', '48000000']);
  assert.equal(t.primary_cpv, '72200000');
  assert.equal(t.cpv_division, '72');
  assert.equal(t.published_at, '2026-12-23');
  assert.equal(t.deadline_at, '2027-01-19');
  assert.equal(t.estimated_value, 450000.5);
  assert.equal(t.currency, 'EUR');
  assert.equal(t.source_url, 'https://ted.europa.eu/de/notice/-/detail/894758-2026');
});

test('In-isolate LRU cache provides burst protection (even when caches.default is unavailable) and respects eviction/TTL/size caps', async () => {
  const lru = new IsolateLruCache(2, 1024);
  assert.equal(lru.set('a', { v: 1 }, 60, NOW), true);
  assert.equal(lru.set('b', { v: 2 }, 60, NOW), true);
  assert.deepEqual(lru.get('a', NOW), { v: 1 }); // refresh 'a', so 'b' is oldest
  assert.equal(lru.set('c', { v: 3 }, 60, NOW), true); // evicts 'b'
  assert.equal(lru.get('b', NOW), null);
  assert.deepEqual(lru.get('a', NOW), { v: 1 });
  assert.equal(lru.get('a', NOW + 61_000), null); // expired
  assert.equal(lru.set('huge', { s: 'x'.repeat(2048) }, 60, NOW), false); // exceeds maxEntryBytes

  const isolateCache = new IsolateLruCache(10, 65536);
  const calls = [];
  const deps = { fetchImpl: makeFetch([SAMPLE_NOTICE], 1, calls), cacheImpl: null, isolateCacheImpl: isolateCache, nowMs: NOW };

  const r1 = await handleRequest(authedReq('/v1/tenders/search?country=DE&limit=5'), ENV, {}, deps);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('x-cache'), 'MISS');
  assert.equal(calls.length, 1);

  const r2 = await handleRequest(authedReq('/v1/tenders/search?country=DE&limit=5'), ENV, {}, deps);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('x-cache'), 'HIT');
  assert.equal(calls.length, 1);
  assert.equal((await r2.json()).meta.cached, true);
});

test('Edge Cache API fallback works when isolate cache is bypassed', async () => {
  const cache = makeMemoryCache();
  const calls = [];
  const deps = { fetchImpl: makeFetch([SAMPLE_NOTICE], 1, calls), cacheImpl: cache, isolateCacheImpl: null, nowMs: NOW };

  const r1 = await handleRequest(authedReq('/v1/tenders?country=AT&limit=5'), ENV, {}, deps);
  assert.equal(r1.headers.get('x-cache'), 'MISS');
  assert.equal(calls.length, 1);

  const r2 = await handleRequest(authedReq('/v1/tenders?country=AT&limit=5'), ENV, {}, deps);
  assert.equal(r2.headers.get('x-cache'), 'HIT');
  assert.equal(calls.length, 1);
});

test('GET /v1/tenders/:id returns single tender, 404 when missing, 400 on invalid id', async () => {
  const r200 = await handleRequest(
    authedReq('/v1/tenders/894758-2026?lang=en'),
    ENV, {}, { fetchImpl: makeFetch([SAMPLE_NOTICE], 1), cacheImpl: null, isolateCacheImpl: new IsolateLruCache(), nowMs: NOW }
  );
  assert.equal(r200.status, 200);
  const b200 = await r200.json();
  assert.equal(b200.data.id, '894758-2026');
  assert.equal(b200.data.title, 'Germany – Software development – Cloud Platform Operations');

  const r404 = await handleRequest(
    authedReq('/v1/tenders/999999-2026'),
    ENV, {}, { fetchImpl: makeFetch([], 0), cacheImpl: null, isolateCacheImpl: new IsolateLruCache(), nowMs: NOW }
  );
  assert.equal(r404.status, 404);
  assert.equal((await r404.json()).error.code, 'tender_not_found');

  const r400 = await handleRequest(authedReq('/v1/tenders/invalid-id-OR-1'), ENV, {}, { nowMs: NOW });
  assert.equal(r400.status, 400);
});

test('Input validation rejects bad parameters and neutralizes TED query injection', async () => {
  const badUrls = [
    '/v1/tenders?country=XX',
    '/v1/tenders?cpv=72abc',
    '/v1/tenders?deadline_from=2026-02-30',
    '/v1/tenders?deadline_from=2027-02-01&deadline_to=2027-01-01',
    '/v1/tenders?limit=51',
    '/v1/tenders?limit=0',
    '/v1/tenders?page=101',
    '/v1/tenders?sort=invalid',
    '/v1/tenders?lang=zz',
    '/v1/tenders?contract_nature=weapons',
    '/v1/tenders?q=%22%22%22',
  ];
  for (const path of badUrls) {
    const r = await handleRequest(authedReq(path), ENV, {}, { nowMs: NOW });
    assert.equal(r.status, 400, `Expected 400 for ${path}`);
  }

  const params = parseSearchQuery(new URLSearchParams('q=Cloud") OR (1=1) ; --'), NOW);
  const payload = buildTedSearchPayload(params);
  assert.equal(payload.query.includes('1=1'), false);
  assert.equal(payload.query.includes(';'), false);
  assert.match(payload.query, /FT ~ \("Cloud" AND "OR"\)/);
});

test('Best-effort PII redaction & strict field allowlist remove emails/phones without corrupting IDs, dates, or CPV codes', () => {
  const dirty = {
    ...SAMPLE_NOTICE,
    'buyer-name': { deu: ['Stadt Beispiel, Kontakt: max.mustermann@beispiel.de Tel +49 69 12345678 / (030) 9876543'] },
    'contact-email': 'officer@gov.de',
    'contact-phone': '+49 30 999999',
    'touchpoint-name': 'Max Mustermann',
    links: {
      html: { DEU: 'https://evil.example/phish' },
      pdf: { DEU: 'javascript:alert(1)' },
      xml: { MUL: 'http://ted.europa.eu/insecure' },
    },
  };
  const clean = sanitizeNotice(dirty, 'de');
  assert.equal('contact-email' in clean, false);
  assert.equal('contact-phone' in clean, false);
  assert.equal('touchpoint-name' in clean, false);
  assert.equal(clean.buyer_name.includes('max.mustermann@beispiel.de'), false);
  assert.equal(clean.buyer_name.includes('+49 69 12345678'), false);
  assert.equal(clean.buyer_name.includes('(030) 9876543'), false);
  assert.equal(clean.source_url, 'https://ted.europa.eu/de/notice/-/detail/894758-2026');
  assert.equal(clean.pdf_url, null);
  assert.equal(clean.xml_url, null);
  assert.equal(safeTedUrl('https://ted.europa.eu/en/notice/1-2026/pdf'), 'https://ted.europa.eu/en/notice/1-2026/pdf');
  assert.equal(safeTedUrl('https://169.254.169.254/latest/meta-data/'), null);

  // Verify DACH & international phones are redacted while tender IDs, ISO dates, and CPV codes are preserved
  assert.equal(stripPiiText('Call 0049 30 123456 or 069/12345678 or a@b.de'), 'Call [redacted] or [redacted] or [redacted]');
  assert.equal(
    stripPiiText('Tender 894758-2026 due 2027-01-19 CPV 72200000'),
    'Tender 894758-2026 due 2027-01-19 CPV 72200000'
  );
});

test('SSRF / Allowlist & Upstream error/size/timeout hardening (including hanging body stream -> 504)', async () => {
  assert.throws(() => assertAllowedUpstreamUrl('http://api.ted.europa.eu/v3/notices/search'));
  assert.throws(() => assertAllowedUpstreamUrl('https://169.254.169.254/latest/meta-data/'));
  assert.throws(() => assertAllowedUpstreamUrl('https://127.0.0.1/v3/notices/search'));
  assert.throws(() => assertAllowedUpstreamUrl('https://evil.example/v3/notices/search'));
  assert.throws(() => assertAllowedUpstreamUrl('https://user:pass@api.ted.europa.eu/v3/notices/search'));
  assert.equal(
    assertAllowedUpstreamUrl('https://api.ted.europa.eu/v3/notices/search'),
    'https://api.ted.europa.eu/v3/notices/search'
  );

  // Oversized upstream body rejected
  const huge = new Response('x'.repeat(1024), { headers: { 'content-length': '99999999' } });
  await assert.rejects(() => readBoundedText(huge, 512), { code: 'upstream_response_too_large' });

  // Upstream fetch timeout -> 504
  const rTimeout = await handleRequest(
    authedReq('/v1/tenders'),
    ENV, {}, {
      fetchImpl: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; },
      cacheImpl: null,
      isolateCacheImpl: new IsolateLruCache(),
      nowMs: NOW,
    }
  );
  assert.equal(rTimeout.status, 504);

  // Hanging body stream after 200 headers -> must abort via timeout and return 504 upstream_timeout
  const rStreamTimeout = await handleRequest(
    authedReq('/v1/tenders?country=CH'),
    { ...ENV, UPSTREAM_TIMEOUT_MS: '1000' },
    {},
    {
      fetchImpl: async () => {
        const hangingStream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"notices":['));
            // Never closes -> AbortController timer must cancel it and map to 504
          },
        });
        return new Response(hangingStream, { status: 200, headers: { 'content-type': 'application/json' } });
      },
      cacheImpl: null,
      isolateCacheImpl: new IsolateLruCache(),
      nowMs: NOW,
    }
  );
  assert.equal(rStreamTimeout.status, 504);
  assert.equal((await rStreamTimeout.json()).error.code, 'upstream_timeout');

  // Upstream 429 -> 503
  const r429 = await handleRequest(
    authedReq('/v1/tenders'),
    ENV, {}, {
      fetchImpl: async () => new Response('rate limited', { status: 429 }),
      cacheImpl: null,
      isolateCacheImpl: new IsolateLruCache(),
      nowMs: NOW,
    }
  );
  assert.equal(r429.status, 503);

  // Upstream 500 -> 502 without leaking upstream body
  const r502 = await handleRequest(
    authedReq('/v1/tenders'),
    ENV, {}, {
      fetchImpl: async () => new Response('SECRET_STACK_TRACE_INTERNAL', { status: 500 }),
      cacheImpl: null,
      isolateCacheImpl: new IsolateLruCache(),
      nowMs: NOW,
    }
  );
  assert.equal(r502.status, 502);
  const text502 = await r502.text();
  assert.equal(text502.includes('SECRET_STACK_TRACE_INTERNAL'), false);
});
