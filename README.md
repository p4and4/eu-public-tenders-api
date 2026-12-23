# EU & DACH Public Tenders API

Clean, zero-fixed-cost Cloudflare Worker REST API for official European Union & DACH (`DE`, `AT`, `CH`) public procurement tenders (*Ausschreibungen*), powered by the **Publications Office of the European Union — Tenders Electronic Daily (TED) Search API v3**.

- **100% Official Open Data:** Direct machine-readable EU TED API v3 (zero scraping, zero upstream API keys required).
- **Metadata only + best-effort PII redaction:** Requests only non-personal metadata fields from upstream (no contact-point, email, or phone fields) and applies best-effort email/phone redaction to free-text fields. Every item links directly to the official TED source notice, PDF, and XML.
- **0 € Fixed Costs & Honest Caching:** Runs on the Cloudflare Workers Free Tier (no KV, no D1, no Durable Objects). A bounded in-isolate LRU cache (max 100 entries, 15 min search TTL / 60 min detail TTL) protects upstream during bursts on `*.workers.dev`; global Cloudflare Edge caching (`caches.default`) activates additionally when a custom domain is attached.

## Endpoints

Base URL via RapidAPI: `https://eu-public-tenders-api.p.rapidapi.com`

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/v1/health` | Public | Liveness probe — returns strictly `{"status":"ok"}` |
| `GET` | `/v1/meta` | Required | Supported countries, filters, defaults, and Open Data attribution |
| `GET` | `/v1/meta/cpv` | Required | All 45 top-level 2-digit EU CPV procurement divisions (EN & DE, filterable via `?q=`) |
| `GET` | `/v1/tenders` | Required | Search EU & DACH public tenders (`country`, `cpv`, `q`, `status`, `contract_nature`, `deadline_from/to`, `published_from/to`, `lang`, `sort`, `limit`, `page`) |
| `GET` | `/v1/tenders/search` | Required | Alias for `GET /v1/tenders` |
| `GET` | `/v1/tenders/{id}` | Required | Fetch a single tender by official TED publication number (e.g. `894758-2026`) |

## Quickstart Examples

- **cURL:** `examples/curl.sh`
- **Python:** `examples/python_tenders.py`
- **n8n:** `examples/n8n-workflow.json`
- **Make.com:** `examples/make-setup.md`
- **OpenAPI 3.0.3 Spec:** `openapi.yaml`

## Local Development & Testing

```bash
npm install
npm test
cp .dev.vars.example .dev.vars
npm run dev
```

## Security & Authentication

- Protected by constant-time `X-RapidAPI-Proxy-Secret` verification (minimum 16 characters enforced; plus optional direct partner `X-API-Key` >= 16 characters).
- **Strictly fail-closed:** Returns HTTP `503` if no valid secret is configured, and HTTP `401` for unauthenticated requests to any non-health path (checked before route lookup).
- Hardcoded upstream allowlist (`api.ted.europa.eu` only, HTTPS only, `redirect: 'error'`, end-to-end `AbortController` timeout covering both fetch and body streaming, 2 MiB response cap).
- Strict input validation & safe tokenization prevent TED Expert Query injection.

## Data Source Attribution & License

- **Procurement Data:** Tenders Electronic Daily (TED), Publications Office of the European Union (`https://ted.europa.eu`), reused under **European Union Open Data — CC BY 4.0 / Commission Decision 2011/833/EU**.
- **Source Code:** MIT License — Copyright (c) 2026 `p4and4`. Support & takedown requests: `p4and4@outlook.de`.
