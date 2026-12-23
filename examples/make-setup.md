# Make.com (Integromat) Setup — EU & DACH Public Tenders API

Automate daily public tender alerts into Slack, Notion, HubSpot, Airtable, or Google Sheets in 3 minutes.

## Module 1: Schedule Trigger
- Set to run every weekday at `08:00` (Europe/Berlin).

## Module 2: HTTP — Make a Request
- **URL:** `https://eu-public-tenders-api.p.rapidapi.com/v1/tenders`
- **Method:** `GET`
- **Headers:**
  - `X-RapidAPI-Key`: `<YOUR_RAPIDAPI_KEY>`
  - `X-RapidAPI-Host`: `eu-public-tenders-api.p.rapidapi.com`
- **Query String:**
  - `country`: `DE,AT,CH`
  - `cpv`: `72,48` (IT services & Software — use `/v1/meta/cpv` for all 45 divisions)
  - `status`: `open`
  - `lang`: `de`
  - `limit`: `20`
- **Parse response:** `Yes`

## Module 3: Iterator
- **Array:** `{{2.data.data}}`

## Module 4: Google Sheets / Slack / CRM
Map each tender item:
- **ID:** `{{3.id}}`
- **Title:** `{{3.title}}`
- **Buyer:** `{{3.buyer_name}}`
- **Country / City:** `{{3.country}} / {{3.city}}`
- **Deadline:** `{{3.deadline_at}}`
- **Estimated Value:** `{{3.estimated_value}} {{3.currency}}`
- **Official TED Link:** `{{3.source_url}}`
