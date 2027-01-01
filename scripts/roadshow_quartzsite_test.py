#!/usr/bin/env python3
import json
import unittest

from roadshow_quartzsite import (
    collect_roadshow_quartzsite,
    is_quartzsite_location,
    map_roadshow_unit,
    merge_roadshow_rows,
    roadshow_candidates,
    roadshow_urls_from_sitemap,
    stock_from_slug,
)
from scrape_rvcountry_rich import ScrapeBlocked, ScrapeFailed, extract_embedded_units


def item(stock, location="Quartzsite RV Show", price_current=None, price_msrp=195289.25, monthly=1424.15, attrs=True):
    raw = {
        "stock_number": stock,
        "vin": f"VIN{stock}",
        "year": 2026,
        "title": f"2026 Holiday Rambler Admiral {stock}",
        "price_msrp": price_msrp,
        "price_current": price_current,
        "price_monthly": monthly,
        "lot_status": "Available",
        "lot": "QRT",
        "images": [{"url": "https://example.com/1.jpg"}, {"url": "https://example.com/2.jpg"}],
        "display_image": "https://example.com/1.jpg",
        "company_location": {"name": location, "city": "Quartzsite", "state": "AZ"},
        "urls": [
            f"https://rvcountry.com/inventory/2026-holiday-rambler-admiral-{stock.lower()}",
            f"https://greatamericanrvroadshow.com/inventory/2026-holiday-rambler-admiral-29m-{stock.lower()}-quartzsite-az-1",
        ],
    }
    if attrs:
        raw["inventory_unit_attributes"] = [{"name": "Horsepower", "value": "335 hp", "brand_value": "335 hp"}]
    return {
        "stock_number": stock,
        "title": raw["title"],
        "company_location": {"name": location, "city": "Quartzsite", "state": "AZ"},
        "_raw": raw,
    }


def page(unit):
    return '<script>self.__next_f.push([1,' + json.dumps('"initialItem":' + json.dumps(unit)) + '])</script>'


def sitemap(slugs, host="greatamericanrvroadshow.com"):
    locs = "".join(f"<url><loc>https://{host}/inventory/{s}</loc></url>" for s in slugs)
    return f"<urlset>{locs}<loc>https://{host}/inventory</loc><loc>https://{host}/api/inventory/x-1</loc></urlset>"


class FakeResponse:
    def __init__(self, body, status=200):
        self.body = body.encode()
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self.body


class Getter:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def __call__(self, url):
        self.calls.append(url)
        value = self.pages[url]
        if isinstance(value, Exception):
            raise value
        return value


SITEMAP = "https://greatamericanrvroadshow.com/vehicle-sitemap.xml"


def road_url(slug):
    return f"https://greatamericanrvroadshow.com/inventory/{slug}"


class ParseTest(unittest.TestCase):
    def test_sitemap_keeps_only_roadshow_inventory_pages(self):
        xml = sitemap(["2026-holiday-rambler-admiral-46008", "2018-keystone-raptor-47296a"])
        xml += "<loc>https://rvcountry.com/inventory/2020-jayco-redhawk-44701b</loc>"
        self.assertEqual(
            roadshow_urls_from_sitemap(xml),
            [road_url("2026-holiday-rambler-admiral-46008"), road_url("2018-keystone-raptor-47296a")],
        )

    def test_stock_from_slug(self):
        self.assertEqual(stock_from_slug(road_url("2018-keystone-raptor-47296a")), "47296A")
        self.assertEqual(stock_from_slug(road_url("2017-thor-motor-coach-four-winds-super-c-upz9517")), "UPZ9517")

    def test_quartzsite_locations(self):
        self.assertTrue(is_quartzsite_location("Quartzsite RV Show"))
        self.assertTrue(is_quartzsite_location("Quartzsite RV Show 2"))
        self.assertFalse(is_quartzsite_location("Laughlin NV"))
        self.assertFalse(is_quartzsite_location(""))

    def test_maps_to_own_lot_schema_with_rvcountry_url(self):
        unit = extract_embedded_units(page(item("46008", price_current=180000)))[0]
        row = map_roadshow_unit(unit, "2026-12-30T06:00:00-07:00", road_url("2026-holiday-rambler-admiral-46008"))
        self.assertEqual(row["stock_number"], "46008")
        self.assertEqual(row["price"], 180000)
        self.assertEqual(row["price_monthly"], 1424.15)
        self.assertEqual(row["lot_status"], "Available")
        self.assertEqual(row["location"], "Quartzsite RV Show")
        self.assertEqual(row["image_count"], 2)
        self.assertEqual(row["url"], "https://rvcountry.com/inventory/2026-holiday-rambler-admiral-46008")
        self.assertEqual(row["source_page"], row["url"])
        self.assertEqual(row["source"], "own")
        self.assertEqual(row["dealer"], "RV Country")
        self.assertIn("Horsepower", row["raw"]["attributes"])

    def test_no_price_stays_empty(self):
        unit = item("46008", price_current=0, price_msrp=0, monthly=0)
        row = map_roadshow_unit(unit, "t", road_url("x-46008"))
        self.assertIsNone(row["price"])
        self.assertNotIn("price_monthly", row)

    def test_candidates_skip_stocks_already_on_rv_country(self):
        xml = sitemap(["a-46008", "b-44857a", "c-45718"])
        todo, skipped = roadshow_candidates(xml, {"44857A", "45718"})
        self.assertEqual(todo, [road_url("a-46008")])
        self.assertEqual(skipped, 2)


class CollectTest(unittest.TestCase):
    def test_keeps_quartzsite_only_and_counts(self):
        pages = {
            SITEMAP: (200, sitemap(["a-46008", "b-46384b", "c-45718", "d-44857a"])),
            road_url("a-46008"): (200, page(item("46008"))),
            road_url("b-46384b"): (200, page(item("46384B", location="Quartzsite RV Show 2"))),
            road_url("c-45718"): (200, page(item("45718", location="Laughlin NV"))),
            road_url("d-44857a"): (200, page(item("44857A"))),
        }
        get = Getter(pages)
        result = collect_roadshow_quartzsite(get, {"44857A"}, "t")
        self.assertEqual(sorted(r["stock_number"] for r in result["rows"]), ["46008", "46384B"])
        self.assertEqual(result["skipped_known"], 1)
        self.assertEqual(result["fetched"], 3)
        self.assertEqual(result["not_quartzsite"], 1)
        self.assertNotIn(road_url("d-44857a"), get.calls)
        self.assertEqual(len(get.calls), 4)

    def test_slim_rows_are_passed_on_for_the_snapshot_slim_check(self):
        pages = {
            SITEMAP: (200, sitemap(["a-46008", "b-1", "c-2", "d-3"])),
            road_url("a-46008"): (200, page(item("46008", attrs=False))),
            road_url("b-1"): (200, page(item("1"))),
            road_url("c-2"): (200, page(item("2"))),
            road_url("d-3"): (200, page(item("3"))),
        }
        result = collect_roadshow_quartzsite(Getter(pages), set(), "t")
        self.assertEqual(result["slim"], 1)
        self.assertEqual(len(result["rows"]), 4)
        from scrape_rvcountry_rich import is_slim_row

        self.assertEqual(sum(1 for row in result["rows"] if is_slim_row(row)), 1)

    def test_block_stops_the_run(self):
        pages = {
            SITEMAP: (200, sitemap(["a-46008"])),
            road_url("a-46008"): ScrapeBlocked("scrape blocked (403)"),
        }
        with self.assertRaises(ScrapeBlocked):
            collect_roadshow_quartzsite(Getter(pages), set(), "t")

    def test_empty_sitemap_fails(self):
        with self.assertRaises(ScrapeFailed):
            collect_roadshow_quartzsite(Getter({SITEMAP: (200, "<urlset></urlset>")}), set(), "t")

    def test_mostly_unreadable_pages_fail(self):
        pages = {
            SITEMAP: (200, sitemap(["a-1", "b-2"])),
            road_url("a-1"): (200, "<html>nothing</html>"),
            road_url("b-2"): (200, page(item("2"))),
        }
        with self.assertRaises(ScrapeFailed):
            collect_roadshow_quartzsite(Getter(pages), set(), "t")

    def test_complete_duplicate_beats_slim_duplicate(self):
        pages = {
            SITEMAP: (200, sitemap(["a-46008", "b-46008"])),
            road_url("a-46008"): (200, page(item("46008", attrs=False))),
            road_url("b-46008"): (200, page(item("46008"))),
        }
        result = collect_roadshow_quartzsite(Getter(pages), set(), "t")
        self.assertEqual(len(result["rows"]), 1)
        self.assertIn("Horsepower", result["rows"][0]["raw"]["attributes"])


class DedupeTest(unittest.TestCase):
    def test_rv_country_row_wins_on_same_stock(self):
        rv = [{"stock_number": "45718", "location": "Laughlin NV"}, {"stock_number": "100", "location": "Mesa AZ"}]
        road = [
            {"stock_number": "45718", "location": "Quartzsite RV Show"},
            {"stock_number": "46008", "location": "Quartzsite RV Show"},
            {"stock_number": "46008", "location": "Quartzsite RV Show"},
        ]
        merged, duplicates = merge_roadshow_rows(rv, road)
        self.assertEqual([r["stock_number"] for r in merged], ["45718", "100", "46008"])
        self.assertEqual(merged[0]["location"], "Laughlin NV")
        self.assertEqual(duplicates, 2)

    def test_stock_match_ignores_case_and_spaces(self):
        merged, duplicates = merge_roadshow_rows([{"stock_number": "upz9517"}], [{"stock_number": " UPZ9517 "}])
        self.assertEqual(len(merged), 1)
        self.assertEqual(duplicates, 1)


if __name__ == "__main__":
    unittest.main()
