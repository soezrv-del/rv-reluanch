#!/usr/bin/env python3
"""Quartzsite RV Show units from greatamericanrvroadshow.com, as a second own-lot source.

Since Dec 30, 2026, RV Country unit pages for Quartzsite RVs redirect to
greatamericanrvroadshow.com, and those units left the rvcountry.com sitemaps.
The Road Show site runs on the same platform, so its unit pages embed the same
unit JSON the RV Country scraper already reads.

Flow (paced like rvcountry.com, 2.5s between requests):
  1. Read the Road Show vehicle sitemap (1 request) for its /inventory/ pages.
  2. Skip pages whose stock number (last part of the slug) is already in the
     RV Country results. RV Country wins on duplicates.
  3. Fetch each remaining page and keep the unit only when its own location is
     "Quartzsite RV Show" or "Quartzsite RV Show 2". The Road Show site also
     lists units that RV Country still shows at a store.
  4. Map with the RV Country mapper, so the row has the same fields. Prices and
     monthly payments are copied from the page only; nothing is estimated.

The url stays the rvcountry.com unit page, the same as earlier snapshots. That
page now redirects to the Road Show listing.
"""

from __future__ import annotations

import re
from urllib.parse import urlparse

from scrape_rvcountry_rich import (
    ScrapeFailed,
    extract_embedded_units,
    is_api_url,
    map_unit,
)

ROADSHOW_HOST = "greatamericanrvroadshow.com"
ROADSHOW_VEHICLE_SITEMAP = f"https://{ROADSHOW_HOST}/vehicle-sitemap.xml"
QUARTZSITE_LOCATIONS = {"quartzsite rv show", "quartzsite rv show 2"}
# Refuse to merge when more than this share of fetched Road Show pages had no unit.
MAX_UNREADABLE_RATIO = 0.10


def stock_key(value) -> str:
    return str(value or "").strip().upper()


def stock_from_slug(url: str) -> str:
    path = urlparse(url).path.rstrip("/")
    slug = path.rsplit("/", 1)[-1]
    return stock_key(slug.rsplit("-", 1)[-1])


def roadshow_urls_from_sitemap(xml: str) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()
    for loc in re.findall(r"<loc>\s*([^<]+)\s*</loc>", xml or ""):
        parsed = urlparse(loc.strip())
        if parsed.hostname not in {ROADSHOW_HOST, f"www.{ROADSHOW_HOST}"}:
            continue
        if is_api_url(parsed.geturl()):
            continue
        if not re.fullmatch(r"/inventory/[^/]+", parsed.path or ""):
            continue
        href = f"https://{ROADSHOW_HOST}{parsed.path}"
        if href in seen:
            continue
        seen.add(href)
        urls.append(href)
    return urls


def is_quartzsite_location(name) -> bool:
    return str(name or "").strip().lower() in QUARTZSITE_LOCATIONS


def roadshow_page_url(row_url: str, fetched_url: str) -> str:
    """Keep the rvcountry.com unit page when the listing names it, else the Road Show page."""
    if isinstance(row_url, str) and re.search(r"rvcountry\.com/inventory/[^/?#]+", row_url):
        return row_url
    return fetched_url


def map_roadshow_unit(item: dict, scraped_at: str, page_url: str) -> dict:
    row = map_unit(item, scraped_at=scraped_at, page_url="")
    url = roadshow_page_url(row.get("url") or "", page_url)
    row["url"] = url
    row["source_page"] = url
    return row


def roadshow_candidates(sitemap_xml: str, known_stocks: set[str]) -> tuple[list[str], int]:
    """Road Show pages to fetch, and how many were skipped because RV Country already has the stock."""
    known = {stock_key(s) for s in known_stocks if stock_key(s)}
    todo: list[str] = []
    skipped = 0
    for url in roadshow_urls_from_sitemap(sitemap_xml):
        if stock_from_slug(url) in known:
            skipped += 1
            continue
        todo.append(url)
    return todo, skipped


def _attribute_count(row: dict) -> int:
    raw = row.get("raw")
    attrs = raw.get("attributes") if isinstance(raw, dict) else None
    return len(attrs) if isinstance(attrs, dict) else -1


def merge_roadshow_rows(rv_rows: list, roadshow_rows: list) -> tuple[list, int]:
    """Append Road Show rows whose stock number is not already present. Returns (rows, duplicates skipped)."""
    seen = {stock_key(row.get("stock_number") or row.get("id")) for row in rv_rows}
    merged = list(rv_rows)
    duplicates = 0
    for row in roadshow_rows:
        key = stock_key(row.get("stock_number") or row.get("id"))
        if not key or key in seen:
            duplicates += 1
            continue
        seen.add(key)
        merged.append(row)
    return merged, duplicates


def collect_roadshow_quartzsite(
    get,
    known_stocks: set[str],
    scraped_at: str,
    max_units: int | None = None,
    log=None,
) -> dict:
    """Fetch Road Show pages through `get(url) -> (status, body)` and return Quartzsite rows."""
    say = log or (lambda _line: None)
    status, sitemap = get(ROADSHOW_VEHICLE_SITEMAP)
    if status >= 400:
        raise ScrapeFailed(f"road show scrape failed ({status}) {ROADSHOW_VEHICLE_SITEMAP}")
    listed = roadshow_urls_from_sitemap(sitemap)
    if not listed:
        raise ScrapeFailed(f"road show scrape failed (no inventory pages) {ROADSHOW_VEHICLE_SITEMAP}")
    todo, skipped_known = roadshow_candidates(sitemap, known_stocks)
    if max_units is not None:
        todo = todo[:max_units]
    rows: list[dict] = []
    fetched = 0
    unreadable = 0
    not_quartzsite = 0
    slim = 0
    for url in todo:
        status, body = get(url)
        fetched += 1
        if status == 404:
            continue
        if status >= 400:
            raise ScrapeFailed(f"road show scrape failed ({status}) {url}")
        units = extract_embedded_units(body)
        if not units:
            unreadable += 1
            say(f"[roadshow] no embedded unit {url}")
            continue
        for unit in units:
            row = map_roadshow_unit(unit, scraped_at, url)
            if not is_quartzsite_location(row.get("location")):
                not_quartzsite += 1
                continue
            # Slim rows are kept here so the snapshot-wide slim check can count them.
            raw = row.get("raw")
            if not isinstance(raw, dict) or not isinstance(raw.get("attributes"), dict):
                slim += 1
            rows.append(row)
    if fetched and unreadable / fetched > MAX_UNREADABLE_RATIO:
        raise ScrapeFailed(f"road show scrape failed ({unreadable} of {fetched} pages had no unit)")
    deduped: dict[str, dict] = {}
    for row in rows:
        key = stock_key(row.get("stock_number") or row.get("id"))
        if not key:
            continue
        prev = deduped.get(key)
        # Same rule as the RV Country dedupe: the row with more spec-sheet entries wins.
        if prev is None or _attribute_count(row) > _attribute_count(prev):
            deduped[key] = row
    return {
        "rows": list(deduped.values()),
        "listed": len(listed),
        "skipped_known": skipped_known,
        "fetched": fetched,
        "unreadable": unreadable,
        "not_quartzsite": not_quartzsite,
        "slim": slim,
    }
