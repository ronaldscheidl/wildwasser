#!/usr/bin/env python3
"""Fetch OSM whitewater features for AT, DE, CH, IT and FR.

One request at a time against overpass.openstreetmap.fr. Ways and points of
interest are separate queries so a timeout does not drop the sections.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "source" / "osm"
SERVER = "https://overpass.openstreetmap.fr/api/interpreter"
UA = {
    "User-Agent": "wildwasser-at/0.1 (https://github.com/ronaldscheidl/wildwasser; ODbL import)",
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
}
COUNTRIES = ["AT", "DE", "CH", "IT", "FR"]
BBOXES = {
    "AT": [(46.35, 9.50, 49.05, 17.20)],
    "DE": [(47.25, 5.85, 51.50, 15.05), (51.50, 5.85, 55.10, 15.05)],
    "CH": [(45.80, 5.95, 47.85, 10.55)],
    "IT": [(36.60, 6.60, 42.50, 18.60), (42.50, 6.60, 47.15, 18.60)],
    "FR": [(41.30, -5.20, 45.50, 8.30), (45.50, -5.20, 51.20, 8.30)],
}


def query(body: str) -> str:
    return f"""[out:json][timeout:150];
{body}
out geom;
"""


def area(cc: str, selector: str) -> str:
    return query(
        f'area["ISO3166-1"="{cc}"][admin_level=2]->.a;\n{selector}(area.a);'
    )


def post(statement: str) -> dict:
    data = urllib.parse.urlencode({"data": statement}).encode()
    request = urllib.request.Request(SERVER, data=data, headers=UA)
    with urllib.request.urlopen(request, timeout=180) as response:
        payload = json.loads(response.read())
    if payload.get("remark"):
        raise RuntimeError(payload["remark"])
    return payload


def fetch_with_retry(statement: str) -> dict:
    last: Exception | None = None
    for attempt in range(3):
        try:
            return post(statement)
        except (urllib.error.URLError, TimeoutError, RuntimeError, json.JSONDecodeError) as error:
            last = error
            print(f"    retry {attempt + 1}: {type(error).__name__}: {error}", flush=True)
            time.sleep(20)
    raise RuntimeError(str(last))


def ways_and_pois(cc: str) -> list[dict]:
    way_selector = 'way["whitewater:section_grade"]'
    poi_selector = """(
  node["whitewater"~"hazard|portage"];
  way["whitewater"~"hazard|portage"];
  node["waterway"="weir"]["canoe"];
  way["waterway"="weir"]["canoe"];
)"""
    merged: list[dict] = []
    seen: set[tuple] = set()

    def add(elements: list[dict]) -> None:
        for element in elements:
            key = (element.get("type"), element.get("id"))
            if key in seen:
                continue
            seen.add(key)
            merged.append(element)

    try:
        ways = fetch_with_retry(area(cc, way_selector))
        add(ways.get("elements") or [])
        print(f"  {cc} ways {len(ways.get('elements') or [])}", flush=True)
        time.sleep(8)
        pois = fetch_with_retry(area(cc, poi_selector))
        add(pois.get("elements") or [])
        print(f"  {cc} pois {len(pois.get('elements') or [])}", flush=True)
        return merged
    except RuntimeError as error:
        print(f"  area failed ({error}), bbox fallback", flush=True)

    for south, west, north, east in BBOXES[cc]:
        box = f"({south},{west},{north},{east})"
        try:
            ways = fetch_with_retry(query(f"{way_selector}{box};"))
            add(ways.get("elements") or [])
            print(f"  bbox ways {len(ways.get('elements') or [])}", flush=True)
        except RuntimeError as error:
            print(f"  bbox ways failed {error}", flush=True)
        time.sleep(8)
        try:
            pois = fetch_with_retry(query(f"{poi_selector}{box};"))
            add(pois.get("elements") or [])
        except RuntimeError as error:
            print(f"  bbox pois failed {error}", flush=True)
        time.sleep(8)
    return merged


def useful(path: Path) -> bool:
    if not path.exists():
        return False
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError:
        return False
    return any(
        element.get("type") == "way" and "whitewater:section_grade" in (element.get("tags") or {})
        for element in data.get("elements") or []
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--only", nargs="*", choices=COUNTRIES)
    args = parser.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    countries = args.only or COUNTRIES
    for index, cc in enumerate(countries):
        target = OUT_DIR / f"{cc}.json"
        if target.exists() and not args.refresh and useful(target):
            print(f"{cc}: reuse {target}", flush=True)
            continue
        print(f"fetch {cc}", flush=True)
        elements = ways_and_pois(cc)
        graded = sum(1 for element in elements if element.get("type") == "way" and "whitewater:section_grade" in (element.get("tags") or {}))
        if graded == 0:
            print(f"{cc}: keine Abschnitte, Datei nicht überschrieben", flush=True)
            continue
        target.write_text(
            json.dumps(
                {
                    "elements": elements,
                    "osm3s": {
                        "copyright": "The data included in this document is from www.openstreetmap.org. The data is made available under ODbL."
                    },
                }
            )
        )
        print(f"{cc}: {graded} Abschnitte, {len(elements)} Elemente", flush=True)
        if index != len(countries) - 1:
            time.sleep(10)
    return 0


if __name__ == "__main__":
    sys.exit(main())
