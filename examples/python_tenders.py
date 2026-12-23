"""Quickstart: Search open DACH & EU public tenders with Python via RapidAPI."""
import os
import requests

BASE_URL = os.getenv("TENDERS_API_URL", "https://eu-public-tenders-api.p.rapidapi.com")
RAPIDAPI_KEY = os.getenv("RAPIDAPI_KEY", "YOUR_RAPIDAPI_KEY")
RAPIDAPI_HOST = os.getenv("RAPIDAPI_HOST", "eu-public-tenders-api.p.rapidapi.com")

HEADERS = {
    "X-RapidAPI-Key": RAPIDAPI_KEY,
    "X-RapidAPI-Host": RAPIDAPI_HOST,
}


def search_open_tenders(country="DE,AT,CH", cpv="72,48", keyword="Cloud", lang="de", limit=10):
    params = {
        "country": country,
        "cpv": cpv,
        "q": keyword,
        "status": "open",
        "lang": lang,
        "sort": "deadline_asc",
        "limit": limit,
    }
    resp = requests.get(f"{BASE_URL}/v1/tenders", headers=HEADERS, params=params, timeout=15)
    resp.raise_for_status()
    return resp.json()


if __name__ == "__main__":
    result = search_open_tenders()
    print(f"Total matching open tenders: {result['pagination']['total']}")
    for t in result["data"]:
        print(f"- [{t['country']}] {t['id']} | Deadline: {t['deadline_at']} | {t['title']}")
        print(f"  Buyer: {t['buyer_name']} | URL: {t['source_url']}")
