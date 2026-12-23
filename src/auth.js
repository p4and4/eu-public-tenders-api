// Authentication: RapidAPI Proxy Secret OR optional Direct Partner X-API-Key.
// Strictly fail-closed: if no valid secret (>= 16 chars) or API keys are configured, responds HTTP 503.
import { LIMITS } from './constants.js';

const encoder = new TextEncoder();

// Constant-time string comparison (pads to max length, no early exit).
export function safeEqual(a, b) {
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) {
    diff |= (x[i] || 0) ^ (y[i] || 0);
  }
  return diff === 0;
}

// Parse optional comma-separated API_KEYS ("label:key" or "key"). Keys < 16 chars are ignored.
export function parseApiKeys(raw) {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const idx = entry.indexOf(':');
      const label = idx > 0 ? entry.slice(0, idx).trim() : 'key';
      const key = idx > 0 ? entry.slice(idx + 1).trim() : entry;
      return { label, key };
    })
    .filter((entry) => entry.key.length >= LIMITS.MIN_SECRET_LENGTH);
}

export function authenticate(request, env) {
  const rawSecret = typeof env?.RAPIDAPI_PROXY_SECRET === 'string' ? env.RAPIDAPI_PROXY_SECRET.trim() : '';
  const secret = rawSecret.length >= LIMITS.MIN_SECRET_LENGTH ? rawSecret : '';
  const keys = parseApiKeys(env?.API_KEYS);

  if (!secret && keys.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'auth_not_configured',
      message: 'Service authentication is not configured.',
    };
  }

  const proxyHeader = request.headers.get('x-rapidapi-proxy-secret');
  if (secret && proxyHeader && safeEqual(proxyHeader, secret)) {
    return { ok: true, method: 'rapidapi', label: 'rapidapi' };
  }

  const apiKeyHeader = request.headers.get('x-api-key');
  if (apiKeyHeader && keys.length > 0) {
    let matched = null;
    for (const k of keys) {
      if (safeEqual(apiKeyHeader, k.key)) matched = k; // evaluate all keys, no early break
    }
    if (matched) {
      return { ok: true, method: 'api_key', label: matched.label };
    }
  }

  return {
    ok: false,
    status: 401,
    code: 'unauthorized',
    message: 'Invalid or missing credentials.',
  };
}
