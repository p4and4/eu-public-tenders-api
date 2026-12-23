#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-https://eu-public-tenders-api.p.rapidapi.com}"
RAPIDAPI_KEY="${RAPIDAPI_KEY:-YOUR_RAPIDAPI_KEY}"
RAPIDAPI_HOST="${RAPIDAPI_HOST:-eu-public-tenders-api.p.rapidapi.com}"

echo "1) Health check:"
curl -sS "${BASE_URL}/v1/health" \
  -H "X-RapidAPI-Key: ${RAPIDAPI_KEY}" \
  -H "X-RapidAPI-Host: ${RAPIDAPI_HOST}" | jq .

echo "2) Search open DACH IT & Software tenders (CPV 72, 48) in German:"
curl -sS "${BASE_URL}/v1/tenders?country=DE,AT,CH&cpv=72,48&status=open&lang=de&limit=5" \
  -H "X-RapidAPI-Key: ${RAPIDAPI_KEY}" \
  -H "X-RapidAPI-Host: ${RAPIDAPI_HOST}" | jq '.data[] | {id, country, buyer_name, title, deadline_at, source_url}'

echo "3) Search CPV divisions for 'software':"
curl -sS "${BASE_URL}/v1/meta/cpv?q=software" \
  -H "X-RapidAPI-Key: ${RAPIDAPI_KEY}" \
  -H "X-RapidAPI-Host: ${RAPIDAPI_HOST}" | jq .
