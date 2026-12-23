// Hardened EU TED API v3 client: strict host allowlist, end-to-end AbortController timeout
// (covering fetch + body streaming), no redirects, bounded stream read, in-isolate LRU burst cache + optional Edge Cache API.
import {
  ALLOWED_UPSTREAM_HOSTS, LIMITS, TED_REQUEST_FIELDS, TED_SEARCH_URL,
} from './constants.js';

export class UpstreamError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.code = code;
  }
}

// Bounded in-memory isolate LRU cache for burst protection on *.workers.dev
// (where caches.default is a no-op until a custom domain is attached).
export class IsolateLruCache {
  constructor(maxEntries = LIMITS.LRU_MAX_ENTRIES, maxEntryBytes = LIMITS.LRU_MAX_ENTRY_BYTES) {
    this.maxEntries = maxEntries;
    this.maxEntryBytes = maxEntryBytes;
    this.store = new Map();
  }

  get(key, nowMs = Date.now()) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= nowMs) {
      this.store.delete(key);
      return null;
    }
    // Refresh recency (LRU)
    this.store.delete(key);
    this.store.set(key, entry);
    return JSON.parse(entry.serialized);
  }

  set(key, value, ttlSeconds, nowMs = Date.now()) {
    if (ttlSeconds <= 0) return false;
    const serialized = JSON.stringify(value);
    if (new TextEncoder().encode(serialized).byteLength > this.maxEntryBytes) {
      return false;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      serialized,
      expiresAt: nowMs + ttlSeconds * 1000,
    });
    return true;
  }

  get size() {
    return this.store.size;
  }

  clear() {
    this.store.clear();
  }
}

// Shared per-isolate cache for public non-user-specific EU TED Open Data responses only.
export const defaultIsolateCache = new IsolateLruCache();

export function assertAllowedUpstreamUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UpstreamError(500, 'invalid_upstream_url', 'Upstream URL configuration is invalid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new UpstreamError(500, 'disallowed_upstream_protocol', 'Upstream protocol is not allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new UpstreamError(500, 'disallowed_upstream_credentials', 'Upstream URL must not contain credentials.');
  }
  if (!ALLOWED_UPSTREAM_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new UpstreamError(500, 'disallowed_upstream_host', 'Upstream host is not on the allowlist.');
  }
  return parsed.toString();
}

// Stream response with strict byte cap + AbortSignal awareness to avoid hanging or unbounded buffering.
export async function readBoundedText(response, maxBytes = LIMITS.MAX_UPSTREAM_BYTES, signal = null) {
  if (signal?.aborted) {
    const err = new Error('Stream aborted');
    err.name = 'AbortError';
    throw err;
  }
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new UpstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded size limit.');
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (signal?.aborted) {
      const err = new Error('Stream aborted');
      err.name = 'AbortError';
      throw err;
    }
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > maxBytes) {
      throw new UpstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded size limit.');
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    while (true) {
      if (signal?.aborted) {
        const err = new Error('Stream aborted');
        err.name = 'AbortError';
        throw err;
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        const err = new Error('Stream aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new UpstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded size limit.');
      }
      chunks.push(value);
    }
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

function resolveTimeoutMs(env) {
  const raw = Number(env?.UPSTREAM_TIMEOUT_MS);
  if (!Number.isFinite(raw)) return LIMITS.DEFAULT_UPSTREAM_TIMEOUT_MS;
  return Math.min(LIMITS.MAX_UPSTREAM_TIMEOUT_MS, Math.max(LIMITS.MIN_UPSTREAM_TIMEOUT_MS, Math.trunc(raw)));
}

function resolveTtl(env, key, fallback) {
  const raw = Number(env?.[key]);
  if (!Number.isFinite(raw) || raw < 0) return fallback;
  return Math.min(86400, Math.trunc(raw));
}

function makeCacheRequest(cacheKey) {
  return new Request(`https://cache.eu-public-tenders-api.internal/${encodeURIComponent(cacheKey)}`, {
    method: 'GET',
  });
}

export async function queryTed(payload, {
  env,
  ctx,
  fetchImpl = fetch,
  cacheImpl,
  isolateCacheImpl = defaultIsolateCache,
  cacheKey,
  cacheTtlKey,
  defaultTtl,
  upstreamUrl = TED_SEARCH_URL,
  nowMs = Date.now(),
}) {
  const safeUrl = assertAllowedUpstreamUrl(upstreamUrl);
  const ttl = resolveTtl(env, cacheTtlKey, defaultTtl);

  // Layer 1: Bounded in-isolate LRU burst cache (active on *.workers.dev and custom domains).
  if (isolateCacheImpl && ttl > 0 && cacheKey) {
    const lruHit = isolateCacheImpl.get(cacheKey, nowMs);
    if (lruHit) {
      return { data: lruHit, cached: true, cacheLayer: 'isolate' };
    }
  }

  // Layer 2: Cloudflare Edge Cache API (active when a custom domain is attached; no-op on *.workers.dev).
  const cache = cacheImpl !== undefined ? cacheImpl : (typeof caches !== 'undefined' ? caches.default : null);
  const cacheReq = cache && ttl > 0 && cacheKey ? makeCacheRequest(cacheKey) : null;

  if (cacheReq) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) {
        const cachedData = await hit.json();
        if (isolateCacheImpl && ttl > 0) {
          isolateCacheImpl.set(cacheKey, cachedData, ttl, nowMs);
        }
        return { data: cachedData, cached: true, cacheLayer: 'edge' };
      }
    } catch {
      // Cache read failure is non-fatal; fall through to upstream.
    }
  }

  const controller = new AbortController();
  const timeoutMs = resolveTimeoutMs(env);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let text;
  try {
    const response = await fetchImpl(safeUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json',
        'user-agent': 'eu-public-tenders-api/0.1.0 (+https://ted.europa.eu)',
      },
      body: JSON.stringify({
        query: payload.query,
        fields: TED_REQUEST_FIELDS,
        limit: payload.limit,
        page: payload.page,
        scope: payload.scope,
      }),
      redirect: 'error',
      signal: controller.signal,
    });

    if (response.status === 429) {
      throw new UpstreamError(503, 'upstream_rate_limited', 'Upstream EU TED API is temporarily rate-limiting requests. Retry shortly.');
    }
    if (!response.ok) {
      throw new UpstreamError(502, 'upstream_error', `Upstream EU TED API returned HTTP ${response.status}.`);
    }

    // Timeout remains active throughout body streaming as well as initial fetch.
    text = await readBoundedText(response, LIMITS.MAX_UPSTREAM_BYTES, controller.signal);
  } catch (err) {
    if (err instanceof UpstreamError) {
      throw err;
    }
    if ((err && err.name === 'AbortError') || controller.signal.aborted) {
      throw new UpstreamError(504, 'upstream_timeout', 'Upstream EU TED API request timed out.');
    }
    throw new UpstreamError(502, 'upstream_unreachable', 'Unable to reach upstream EU TED API.');
  } finally {
    clearTimeout(timer);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UpstreamError(502, 'upstream_invalid_json', 'Upstream EU TED API returned malformed JSON.');
  }

  if (!parsed || !Array.isArray(parsed.notices)) {
    throw new UpstreamError(502, 'upstream_unexpected_schema', 'Upstream EU TED API response did not include notices array.');
  }

  const normalizedUpstream = {
    totalNoticeCount: typeof parsed.totalNoticeCount === 'number' ? parsed.totalNoticeCount : parsed.notices.length,
    notices: parsed.notices,
  };

  if (isolateCacheImpl && ttl > 0 && cacheKey) {
    isolateCacheImpl.set(cacheKey, normalizedUpstream, ttl, nowMs);
  }

  if (cacheReq && ttl > 0) {
    const cacheResp = new Response(JSON.stringify(normalizedUpstream), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': `public, max-age=${ttl}`,
      },
    });
    const putPromise = cache.put(cacheReq, cacheResp).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  return { data: normalizedUpstream, cached: false, cacheLayer: 'none' };
}
