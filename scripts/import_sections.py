#!/usr/bin/env python3
"""Build the whitewater section database from Rivermap (ODbL) and OSM (ODbL).

Re-runnable. Each row keeps source and source_id. Rows in ww_section_overrides
are never written by this script. Gauge rows with herkunft = 'manual' are not
overwritten when a service-role key is present.

Inputs (downloaded if missing, unless --offline):
  data/source/rm_odbl.json      Rivermap RCSD ODbL extract
  data/source/rm_paths.json     Rivermap section paths
  data/source/osm/{CC}.json     Overpass extract, one file per country

Outputs:
  data/sections.json            slim sections, including suggested gauges
  data/paths.json               simplified lines, keyed by section id
  data/pois.json                hazards, weirs, portages
  data/opendata.json            derived database for the ODbL download
  data/stats.json               counts for the import report
  data/source/gauges.json       Austrian gauge catalog used for matching

With SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL the script upserts
ww_sections, ww_pois, ww_pegel and ww_section_gauge.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data" / "source"
DATA = ROOT / "data"
COUNTRIES = ("AT", "DE", "CH", "IT", "FR")
UA = {"User-Agent": "wildwasser-at/0.1 (https://github.com/ronaldscheidl/wildwasser)", "Accept": "*/*"}
RIVERMAP_URL = "https://rivermap.org/public/ODBL/extract.json"
PATHS_URL = "https://api.rivermap.org/v3/sections/paths/export"
NOE_URL = "https://www.noel.gv.at/wasserstand/kidata/maplist/MapList.json"
BUND_URL = "https://gis.lfrz.gv.at/api/geodata/i000501/ogc/features/v1/collections/i000501:pegel_aktuell/items?f=json&limit=200"
OOE_W = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_OG.zrxp"
OOE_T = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_WT.zrxp"
MAX_GAUGE_KM = 60.0
ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6}
PREFIXES = (
    "grosser",
    "grosse",
    "großer",
    "große",
    "kleiner",
    "kleine",
    "oberer",
    "obere",
    "unterer",
    "untere",
    "hinterer",
    "hintere",
    "vorderer",
    "vordere",
)


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def http_bytes(url: str, timeout: int = 120) -> bytes:
    request = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def http_json(url: str, timeout: int = 120):
    return json.loads(http_bytes(url, timeout))


def ensure_rivermap(offline: bool) -> tuple[dict, dict]:
    sections_path = SOURCE / "rm_odbl.json"
    paths_path = SOURCE / "rm_paths.json"
    if not sections_path.exists():
        if offline:
            raise SystemExit(f"fehlt: {sections_path}")
        print("lade Rivermap-Extract", flush=True)
        sections_path.write_bytes(http_bytes(RIVERMAP_URL, 180))
    if not paths_path.exists():
        if offline:
            raise SystemExit(f"fehlt: {paths_path}")
        print("lade Rivermap-Pfade", flush=True)
        paths_path.write_bytes(http_bytes(PATHS_URL, 180))
    return json.loads(sections_path.read_text()), json.loads(paths_path.read_text())


def norm_token(value: str) -> str:
    text = value.strip().lower()
    text = (
        text.replace("ß", "ss")
        .replace("ä", "ae")
        .replace("ö", "oe")
        .replace("ü", "ue")
        .replace("á", "a")
        .replace("à", "a")
        .replace("â", "a")
        .replace("é", "e")
        .replace("è", "e")
        .replace("ê", "e")
        .replace("í", "i")
        .replace("ó", "o")
        .replace("ô", "o")
        .replace("ú", "u")
        .replace("ç", "c")
        .replace("ñ", "n")
    )
    text = re.sub(r"[^a-z0-9]+", "", text)
    text = re.sub(r"ache$", "ach", text)
    text = re.sub(r"baches$", "bach", text)
    return text


def alias_set(name: str | None) -> set[str]:
    if not name:
        return set()
    parts = [name, re.sub(r"\([^)]*\)", " ", name)]
    parts.extend(re.findall(r"\(([^)]+)\)", name))
    forms: set[str] = set()
    for part in parts:
        token = norm_token(part)
        if len(token) >= 3:
            forms.add(token)
        for prefix in PREFIXES:
            if token.startswith(prefix) and len(token) - len(prefix) >= 5:
                forms.add(token[len(prefix) :])
    return {form for form in forms if len(form) >= 3}


def parse_grade(raw: str | None) -> tuple[str, int | None, int | None]:
    grade = (raw or "").strip()
    if not grade:
        return "", None, None
    cleaned = grade.upper().replace("–", "-").replace("—", "-").replace(";", "-").replace("/", "-")
    parts = [part.strip() for part in cleaned.split("-") if part.strip()]

    def one(part: str) -> int | None:
        token = re.sub(r"^WW\s*", "", part).replace("+", "").strip()
        if re.fullmatch(r"[1-6]", token):
            return int(token)
        match = re.match(r"^(VI|IV|V|III|II|I)", token)
        if match:
            return ROMAN[match.group(1)]
        return None

    if not parts:
        return grade, None, None
    if len(parts) == 1:
        value = one(parts[0])
        return grade, value, value
    left = one(parts[0])
    right = one(parts[-1])
    if left is not None and right is not None:
        return grade, min(left, right), max(left, right)
    value = left if left is not None else right
    return grade, value, value


def num(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        parsed = float(str(value).replace(",", "."))
    except ValueError:
        return None
    if not math.isfinite(parsed):
        return None
    return parsed


def cal_unit(value: str | None) -> str | None:
    if not value:
        return None
    text = value.lower().replace("³", "3").replace(" ", "")
    if "cm" in text:
        return "cm"
    if "m3" in text:
        return "m3s"
    return None


def hav(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * radius * math.asin(min(1, math.sqrt(a)))


def point_segment_km(lat: float, lon: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    # Equirectangular metres, good enough for a few dozen kilometres.
    lat0 = math.radians((lat + a[0] + b[0]) / 3)
    def xy(lat_v: float, lon_v: float) -> tuple[float, float]:
        return (
            math.radians(lon_v) * math.cos(lat0) * 6371,
            math.radians(lat_v) * 6371,
        )

    px, py = xy(lat, lon)
    ax, ay = xy(*a)
    bx, by = xy(*b)
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def section_distance(lat: float, lon: float, section: dict) -> float:
    put = (section["putInLat"], section["putInLng"])
    best = hav(lat, lon, put[0], put[1])
    take = section.get("takeOutLat"), section.get("takeOutLng")
    if take[0] is not None and take[1] is not None:
        take_t = (take[0], take[1])
        best = min(best, hav(lat, lon, take_t[0], take_t[1]))
        best = min(best, point_segment_km(lat, lon, put, take_t))
    return best


def simplify(points: list[list[float]], epsilon: float = 0.00018, limit: int = 80) -> list[list[float]]:
    def run(pts: list[list[float]], eps: float) -> list[list[float]]:
        if len(pts) < 3:
            return pts

        def segdist(p, a, b) -> float:
            dx, dy = b[0] - a[0], b[1] - a[1]
            if dx == 0 and dy == 0:
                return math.hypot(p[0] - a[0], p[1] - a[1])
            t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
            return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))

        worst = 0.0
        index = 0
        for i in range(1, len(pts) - 1):
            distance = segdist(pts[i], pts[0], pts[-1])
            if distance > worst:
                worst = distance
                index = i
        if worst > eps:
            return run(pts[: index + 1], eps)[:-1] + run(pts[index:], eps)
        return [pts[0], pts[-1]]

    current = points
    eps = epsilon
    for _ in range(6):
        current = run(points, eps)
        if len(current) <= limit:
            return current
        eps *= 1.8
    return current


def valid_coord(lat, lon) -> bool:
    return (
        isinstance(lat, (int, float))
        and isinstance(lon, (int, float))
        and math.isfinite(lat)
        and math.isfinite(lon)
        and abs(lat) <= 90
        and abs(lon) <= 180
        and not (lat == 0 and lon == 0)
    )


def load_paths(raw: dict) -> dict[str, list[list[float]]]:
    paths = {}
    for section in raw.get("sections") or []:
        uuid = section.get("sectionUuid")
        line = (section.get("path") or {}).get("coordinates") or []
        if not uuid or len(line) < 2:
            continue
        cleaned = [[lng, lat] for lng, lat in line if valid_coord(lat, lng)]
        if len(cleaned) >= 2:
            paths[uuid] = simplify(cleaned)
    return paths


def add_link(links: list[dict], label: str, href: str | None) -> None:
    if not href or not href.startswith(("http://", "https://")):
        return
    if any(link["href"] == href for link in links):
        return
    links.append({"label": label, "href": href})


def wikipedia_link(value: str | None, language: str | None = None) -> dict | None:
    if not value:
        return None
    text = value.strip()
    lang = language
    title = text
    if lang is None and ":" in text:
        maybe, rest = text.split(":", 1)
        if re.fullmatch(r"[a-z]{2,3}", maybe):
            lang, title = maybe, rest
    if not lang or not re.fullmatch(r"[a-z]{2,3}", lang) or not title.strip():
        return None
    slug = urllib.parse.quote(title.strip().replace(" ", "_"), safe="()_")
    return {"label": f"Wikipedia ({lang})", "href": f"https://{lang}.wikipedia.org/wiki/{slug}"}


def links_and_notes_from_tags(tags: dict, osm_id: int | str) -> tuple[list[dict], list[str]]:
    links: list[dict] = []
    add_link(links, "OpenStreetMap", f"https://www.openstreetmap.org/way/{osm_id}")
    for key, value in tags.items():
        if not isinstance(value, str):
            continue
        if key == "wikipedia":
            link = wikipedia_link(value)
        elif key.startswith("wikipedia:"):
            link = wikipedia_link(value, key.split(":", 1)[1])
        else:
            link = None
        if link:
            add_link(links, link["label"], link["href"])
    add_link(links, "Webseite", tags.get("website") or tags.get("contact:website"))
    add_link(links, "Weiterer Link", tags.get("url") if isinstance(tags.get("url"), str) else None)
    commons = tags.get("wikimedia_commons")
    if isinstance(commons, str) and commons.strip():
        slug = urllib.parse.quote(commons.strip().replace(" ", "_"), safe="()_:")
        add_link(links, "Wikimedia Commons", f"https://commons.wikimedia.org/wiki/{slug}")
    notes: list[str] = []
    for key in ("whitewater:description", "canoe:description", "description"):
        text = tags.get(key)
        if isinstance(text, str):
            cleaned = " ".join(text.split())
            if cleaned and cleaned not in notes and len(cleaned) <= 400:
                notes.append(cleaned)
    return links, notes


def rivermap_sections(raw: dict, paths: dict[str, list[list[float]]]) -> list[dict]:
    rows = []
    for item in raw["data"]["sections"]:
        if item.get("country") not in COUNTRIES:
            continue
        lat, lon = item.get("latstart"), item.get("lngstart")
        if not valid_coord(lat, lon):
            continue
        grade, grade_min, grade_max = parse_grade(item.get("generalGrade"))
        end_lat, end_lon = item.get("latend"), item.get("lngend")
        if not valid_coord(end_lat, end_lon):
            end_lat, end_lon = None, None
        calibration = item.get("calibration") or {}
        unit = cal_unit(calibration.get("units"))
        uuid = str(item["uuid"])
        links: list[dict] = []
        add_link(links, "Rivermap", item.get("url") if isinstance(item.get("url"), str) else None)
        rows.append(
            {
                "id": f"rivermap:{uuid}",
                "source": "rivermap",
                "sourceId": uuid,
                "country": item["country"],
                "river": (item.get("river") or "").strip() or "ohne Flussname",
                "name": (item.get("section") or "").strip() or "ohne Abschnittsname",
                "kind": item.get("type") or "section",
                "putInLat": lat,
                "putInLng": lon,
                "takeOutLat": end_lat,
                "takeOutLng": end_lon,
                "grade": grade,
                "gradeMin": grade_min,
                "gradeMax": grade_max,
                "spotGrades": (item.get("spotGrades") or None),
                "stationUuid": calibration.get("stationUuid") or None,
                "calLw": num(calibration.get("lw")),
                "calMw": num(calibration.get("mw")),
                "calHw": num(calibration.get("hw")),
                "calMwMin": num(calibration.get("mwMin")),
                "calMwMax": num(calibration.get("mwMax")),
                "calUnit": unit,
                "calIndirect": bool(calibration.get("isIndirect")) if calibration else False,
                "externalUrl": None,
                "links": links,
                "notes": [],
                "gauge": None,
                "path": paths.get(uuid),
            }
        )
    return rows


def way_coords(element: dict) -> list[list[float]]:
    geometry = element.get("geometry") or []
    coords = []
    for point in geometry:
        lat, lon = point.get("lat"), point.get("lon")
        if valid_coord(lat, lon):
            coords.append([lon, lat])
    return coords


def osm_sections(country: str, elements: list[dict]) -> tuple[list[dict], list[dict]]:
    nodes = {element["id"]: element for element in elements if element.get("type") == "node"}
    sections = []
    pois = []
    for element in elements:
        tags = element.get("tags") or {}
        kind = poi_kind(tags)
        if element.get("type") == "node" and kind:
            lat, lon = element.get("lat"), element.get("lon")
            if valid_coord(lat, lon):
                pois.append(poi_row(country, "node", element["id"], kind, tags, lat, lon))
        if element.get("type") == "way" and kind in {"hazard", "portage", "weir"}:
            coords = way_coords(element)
            if coords:
                lon, lat = coords[len(coords) // 2]
                pois.append(poi_row(country, "way", element["id"], kind, tags, lat, lon))
        if element.get("type") != "way" or "whitewater:section_grade" not in tags:
            continue
        coords = way_coords(element)
        center = element.get("center") or {}
        if len(coords) < 2 and valid_coord(center.get("lat"), center.get("lon")):
            coords = [[center["lon"], center["lat"]]]
        if not coords:
            continue
        put = coords[0]
        take = coords[-1] if len(coords) > 1 else None
        access = access_points(element, nodes)
        if access.get("put_in"):
            put = access["put_in"]
        if access.get("egress"):
            take = access["egress"]
        river = (tags.get("name") or tags.get("waterway:name") or "").strip() or "ohne Flussname"
        section_name = (tags.get("whitewater:section_name") or "").strip()
        if not section_name or norm_token(section_name) == norm_token(river):
            section_name = "ohne Abschnittsname"
        grade, grade_min, grade_max = parse_grade(str(tags.get("whitewater:section_grade")))
        links, notes = links_and_notes_from_tags(tags, element["id"])
        put_lon, put_lat = put
        take_lat = take_lon = None
        if take and (take[0] != put[0] or take[1] != put[1]):
            take_lon, take_lat = take
        sections.append(
            {
                "id": f"osm:{element['id']}",
                "source": "osm",
                "sourceId": str(element["id"]),
                "country": country,
                "river": river,
                "name": section_name,
                "kind": "section",
                "putInLat": put_lat,
                "putInLng": put_lon,
                "takeOutLat": take_lat,
                "takeOutLng": take_lon,
                "grade": grade,
                "gradeMin": grade_min,
                "gradeMax": grade_max,
                "spotGrades": None,
                "stationUuid": None,
                "calLw": None,
                "calMw": None,
                "calHw": None,
                "calMwMin": None,
                "calMwMax": None,
                "calUnit": None,
                "calIndirect": False,
                "externalUrl": None,
                "links": links,
                "notes": notes,
                "gauge": None,
                "path": simplify(coords) if len(coords) > 1 else None,
            }
        )
    return sections, pois


def access_points(element: dict, nodes: dict) -> dict[str, list[float]]:
    found: dict[str, list[float]] = {}
    for node_id in element.get("nodes") or []:
        node = nodes.get(node_id)
        if not node:
            continue
        tag = (node.get("tags") or {}).get("whitewater") or ""
        lat, lon = node.get("lat"), node.get("lon")
        if not valid_coord(lat, lon):
            continue
        point = [lon, lat]
        folded = tag.replace("-", "_")
        if "put_in" in folded and "put_in" not in found:
            found["put_in"] = point
        if "egress" in folded and "egress" not in found:
            found["egress"] = point
    return found


def poi_kind(tags: dict) -> str | None:
    whitewater = (tags.get("whitewater") or "").replace("-", "_")
    if "hazard" in whitewater or tags.get("whitewater:hazard"):
        return "hazard"
    if tags.get("waterway") == "weir":
        return "weir"
    if "portage" in whitewater or tags.get("portage") in {"yes", "designated"}:
        return "portage"
    return None


def poi_row(country: str, osm_type: str, osm_id, kind: str, tags: dict, lat: float, lon: float) -> dict:
    return {
        "id": f"osm:{osm_type}/{osm_id}",
        "source": "osm",
        "sourceId": f"{osm_type}/{osm_id}",
        "country": country,
        "kind": kind,
        "name": (tags.get("name") or "").strip(),
        "lat": lat,
        "lon": lon,
    }


def in_ring(lat: float, lon: float, ring: list) -> bool:
    inside = False
    if len(ring) < 3:
        return False
    previous = ring[-1]
    for point in ring:
        lon_a, lat_a = point[0], point[1]
        lon_b, lat_b = previous[0], previous[1]
        if ((lat_a > lat) != (lat_b > lat)) and (
            lon < (lon_b - lon_a) * (lat - lat_a) / ((lat_b - lat_a) or 1e-15) + lon_a
        ):
            inside = not inside
        previous = point
    return inside


def point_in_geometry(lat: float, lon: float, geometry: dict) -> bool:
    kind = geometry.get("type")
    coordinates = geometry.get("coordinates") or []
    polygons = coordinates if kind == "MultiPolygon" else [coordinates] if kind == "Polygon" else []
    for polygon in polygons:
        if not polygon or not in_ring(lat, lon, polygon[0]):
            continue
        if any(in_ring(lat, lon, hole) for hole in polygon[1:]):
            continue
        return True
    return False


def country_of(lat: float, lon: float, features: list[dict]) -> str | None:
    for feature in features:
        if point_in_geometry(lat, lon, feature["geometry"]):
            return feature["properties"]["country"]
    return None


def place_in_country(rows: list[dict], lat_key: str, lon_key: str) -> tuple[list[dict], int, int]:
    path = SOURCE / "countries.geojson"
    if not path.exists():
        return rows, 0, 0
    features = json.loads(path.read_text())["features"]
    kept = []
    changed = 0
    dropped = 0
    for row in rows:
        country = country_of(row[lat_key], row[lon_key], features)
        if country not in COUNTRIES:
            dropped += 1
            continue
        if country != row["country"]:
            changed += 1
            row["country"] = country
        kept.append(row)
    return kept, changed, dropped


def load_osm() -> tuple[list[dict], list[dict], dict]:
    sections: list[dict] = []
    pois: list[dict] = []
    report = {}
    seen_sections: set[str] = set()
    seen_pois: set[str] = set()
    for country in COUNTRIES:
        path = SOURCE / "osm" / f"{country}.json"
        elements = []
        origin = str(path.name)
        if path.exists():
            try:
                elements = json.loads(path.read_text()).get("elements") or []
            except json.JSONDecodeError:
                elements = []
        graded = sum(1 for element in elements if element.get("type") == "way" and "whitewater:section_grade" in (element.get("tags") or {}))
        if graded == 0 and country == "AT" and (SOURCE / "osm" / "AT-center.json").exists():
            elements = json.loads((SOURCE / "osm" / "AT-center.json").read_text()).get("elements") or []
            origin = "AT-center.json"
            graded = sum(1 for element in elements if element.get("type") == "way" and "whitewater:section_grade" in (element.get("tags") or {}))
        country_sections, country_pois = osm_sections(country, elements)
        added = 0
        for section in country_sections:
            if section["id"] in seen_sections:
                continue
            seen_sections.add(section["id"])
            sections.append(section)
            added += 1
        for poi in country_pois:
            if poi["id"] in seen_pois:
                continue
            seen_pois.add(poi["id"])
            pois.append(poi)
        report[country] = {"file": origin, "gradedWays": graded, "sections": added, "pois": len(country_pois)}
        print(f"OSM {country}: {origin} graded={graded} sections={added} pois={len(country_pois)}", flush=True)
    # The Austria center extract has hazards even when the geometry file is ways only.
    weirs = SOURCE / "osm" / "weirs.json"
    if weirs.exists():
        extra = json.loads(weirs.read_text()).get("elements") or []
        _ignored, extra_pois = osm_sections("AT", extra)
        added_pois = 0
        for poi in extra_pois:
            if poi["id"] in seen_pois:
                continue
            seen_pois.add(poi["id"])
            pois.append(poi)
            added_pois += 1
        report["weirs"] = added_pois
        print(f"OSM Wehre: +{added_pois}", flush=True)
    center = SOURCE / "osm" / "AT-center.json"
    if center.exists():
        extra = json.loads(center.read_text()).get("elements") or []
        _ignored, extra_pois = osm_sections("AT", extra)
        added_pois = 0
        for poi in extra_pois:
            if poi["id"] in seen_pois:
                continue
            seen_pois.add(poi["id"])
            pois.append(poi)
            added_pois += 1
        report.setdefault("AT", {})["poisFromCenterExtract"] = added_pois
        print(f"OSM AT center extract: +{added_pois} POIs", flush=True)
    return sections, pois, report


def dedupe_osm(osm_rows: list[dict], rivermap_rows: list[dict]) -> tuple[list[dict], int]:
    by_river: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for section in rivermap_rows:
        for alias in alias_set(section["river"]):
            by_river[(section["country"], alias)].append(section)
    kept = []
    dropped = 0
    for section in osm_rows:
        aliases = alias_set(section["river"])
        candidates = []
        seen = set()
        for alias in aliases:
            for other in by_river.get((section["country"], alias), []):
                if other["id"] in seen:
                    continue
                seen.add(other["id"])
                candidates.append(other)
        duplicate = False
        if candidates and section_distance(section["putInLat"], section["putInLng"], min(candidates, key=lambda item: section_distance(section["putInLat"], section["putInLng"], item))) <= 2.5:
            # nearest same-river Rivermap section is close to the put-in
            nearest = min(candidates, key=lambda item: section_distance(section["putInLat"], section["putInLng"], item))
            if section_distance(section["putInLat"], section["putInLng"], nearest) <= 2.5:
                duplicate = True
        if not duplicate and candidates and section.get("path"):
            samples = section["path"][:: max(1, len(section["path"]) // 8)]
            near = 0
            for lon, lat in samples:
                if any(section_distance(lat, lon, other) <= 1.2 for other in candidates):
                    near += 1
            if samples and near / len(samples) >= 0.5:
                duplicate = True
        if not duplicate:
            # Same line, different river spelling: both ends sit on one Rivermap section.
            for other in rivermap_rows:
                if other["country"] != section["country"]:
                    continue
                if hav(section["putInLat"], section["putInLng"], other["putInLat"], other["putInLng"]) > 0.6:
                    continue
                if section["takeOutLat"] is None or other["takeOutLat"] is None:
                    duplicate = True
                    break
                if hav(section["takeOutLat"], section["takeOutLng"], other["takeOutLat"], other["takeOutLng"]) <= 1.2:
                    duplicate = True
                    break
        if duplicate:
            dropped += 1
            continue
        kept.append(section)
    return kept, dropped


def header_value(line: str, key: str) -> str:
    match = re.search(rf"{key}([^|*\r\n]+)", line)
    return match.group(1).strip() if match else ""


def fetch_gauges(offline: bool) -> list[dict]:
    snapshot = SOURCE / "gauges.json"
    if offline and snapshot.exists():
        return json.loads(snapshot.read_text())["gauges"]
    gauges: dict[tuple[str, str], dict] = {}

    def touch(quelle: str, pegel_id: str, name: str, river: str, lat=None, lon=None, hydrodienst: str = "") -> dict:
        key = (quelle, pegel_id)
        row = gauges.get(key)
        if row is None:
            row = {
                "quelle": quelle,
                "id": pegel_id,
                "name": name or pegel_id,
                "river": river or "",
                "lat": lat,
                "lon": lon,
                "hasW": False,
                "hasQ": False,
                "hydrodienst": hydrodienst or "",
            }
            gauges[key] = row
        if name:
            row["name"] = name
        if river and not row["river"]:
            row["river"] = river
        if lat is not None and row["lat"] is None:
            row["lat"] = lat
            row["lon"] = lon
        if hydrodienst and not row["hydrodienst"]:
            row["hydrodienst"] = hydrodienst
        return row

    print("lade Pegel Bund/eHYD", flush=True)
    url = BUND_URL
    guard = 0
    while url and guard < 8:
        payload = http_json(url, 90)
        for feature in payload.get("features") or []:
            props = feature.get("properties") or {}
            pegel_id = str(props.get("hzbnr") or "")
            if not pegel_id:
                continue
            coords = (feature.get("geometry") or {}).get("coordinates") or [None, None]
            lon, lat = coords[0], coords[1]
            row = touch(
                "bund",
                pegel_id,
                str(props.get("messstelle") or pegel_id),
                str(props.get("gewaesser") or ""),
                lat if valid_coord(lat, lon) else None,
                lon if valid_coord(lat, lon) else None,
                str(props.get("hydrodienst") or ""),
            )
            parameter = str(props.get("parameter") or "")
            if parameter == "W":
                row["hasW"] = True
            if parameter == "Q":
                row["hasQ"] = True
        url = next((link.get("href") for link in payload.get("links") or [] if link.get("rel") == "next"), None)
        guard += 1

    print("lade Pegel Niederösterreich", flush=True)
    try:
        for item in http_json(NOE_URL, 90):
            parameter = item.get("Parameter")
            if parameter not in {"Wasserstand", "Durchfluss"}:
                continue
            pegel_id = str(item.get("Stationnumber") or "")
            if not pegel_id:
                continue
            lat, lon = num(item.get("Lat")), num(item.get("Long"))
            row = touch(
                "noe",
                pegel_id,
                item.get("Stationname") or pegel_id,
                item.get("Rivername") or "",
                lat if valid_coord(lat, lon) else None,
                lon if valid_coord(lat, lon) else None,
                "Niederösterreich",
            )
            if parameter == "Wasserstand":
                row["hasW"] = True
            if parameter == "Durchfluss":
                row["hasQ"] = True
    except Exception as error:  # noqa: BLE001
        print(f"NÖ nicht erreichbar: {error}", flush=True)

    print("lade Pegel Oberösterreich (nur Stationsköpfe)", flush=True)
    for url in (OOE_W, OOE_T):
        try:
            parse_ooe(url, touch)
        except Exception as error:  # noqa: BLE001
            print(f"OÖ nicht erreichbar ({url}): {error}", flush=True)

    borrow_ooe_coordinates(list(gauges.values()))
    rows = [row for row in gauges.values() if row["lat"] is not None and (row["hasW"] or row["hasQ"]) and row["river"]]
    snapshot.write_text(json.dumps({"fetchedAt": now(), "gauges": rows}, ensure_ascii=False))
    print(f"Pegel mit Koordinaten und Fluss: {len(rows)}", flush=True)
    return rows


def parse_ooe(url: str, touch) -> None:
    request = urllib.request.Request(url, headers=UA)
    current = {"id": "", "name": "", "river": "", "cname": ""}

    def flush() -> None:
        if not current["id"] or not current["cname"]:
            return
        row = touch("ooe", current["id"], current["name"], current["river"], hydrodienst="Oberösterreich")
        low = current["cname"].lower()
        if "wasserstand" in low:
            row["hasW"] = True
        elif "durchfluss" in low or "abfluss" in low:
            row["hasQ"] = True

    with urllib.request.urlopen(request, timeout=180) as response:
        for raw in response:
            line = raw.decode("latin-1", "replace")
            if not line.startswith("#"):
                continue
            if "SANR" in line and current["id"]:
                flush()
                current = {"id": "", "name": "", "river": "", "cname": ""}
            if "SANR" in line:
                current["id"] = header_value(line, "SANR") or current["id"]
            if "SNAME" in line:
                current["name"] = header_value(line, "SNAME") or current["name"]
            if "SWATER" in line:
                current["river"] = header_value(line, "SWATER") or current["river"]
            if "CNAME" in line:
                current["cname"] = header_value(line, "CNAME") or current["cname"]
    flush()


def borrow_ooe_coordinates(gauges: list[dict]) -> None:
    located = [gauge for gauge in gauges if gauge["quelle"] != "ooe" and gauge["lat"] is not None]
    by_alias: dict[str, list[dict]] = defaultdict(list)
    for gauge in located:
        for alias in alias_set(gauge["river"]) | alias_set(gauge["name"]):
            by_alias[alias].append(gauge)
    for gauge in gauges:
        if gauge["quelle"] != "ooe" or gauge["lat"] is not None:
            continue
        pool = []
        for alias in alias_set(gauge["river"]) | alias_set(gauge["name"]):
            pool.extend(by_alias.get(alias, []))
        same = [other for other in pool if norm_token(other["name"]) == norm_token(gauge["name"])]
        if len(same) == 1:
            gauge["lat"] = same[0]["lat"]
            gauge["lon"] = same[0]["lon"]


def squash_name(value: str) -> str:
    return re.sub(r"(.)\1+", r"\1", norm_token(value))


def name_parts(value: str) -> tuple[set[str], set[str]]:
    parens = re.findall(r"\(([^)]+)\)", value)
    base = re.sub(r"\([^)]*\)", " ", value)
    nick: list[str] = []
    ends: list[str] = []
    for part in parens:
        (ends if re.search(r"[-–—]", part) else nick).append(part)
    if re.search(r"[-–—]", base):
        ends.append(base)
    else:
        nick.append(base)
    nick_tokens = {token for token in (squash_name(part) for part in nick) if len(token) >= 6}
    end_tokens: set[str] = set()
    for block in ends:
        for piece in re.split(r"\s*[-–—/]\s*", block):
            token = squash_name(piece)
            for prefix in ("bahnhof", "gasthaus", "camping", "brucke", "kraftwerk"):
                if token.startswith(prefix) and len(token) > len(prefix) + 3:
                    token = token[len(prefix) :]
            if len(token) >= 5:
                end_tokens.add(token)
    return nick_tokens, end_tokens


def names_close(left: str, right: str) -> bool:
    if left == right or left in right or right in left:
        return True
    return len(left) >= 8 and len(right) >= 8 and left[:7] == right[:7]


def description_score(section: dict, entry: dict) -> int:
    nick_left, end_left = name_parts(section["name"])
    nick_right, end_right = name_parts(entry["section"])
    nick = 0
    for left in nick_left:
        for right in nick_right:
            if names_close(left, right):
                nick = max(nick, min(len(left), len(right)))
    shared_ends = 0
    for left in end_left:
        if any(names_close(left, right) for right in end_right):
            shared_ends += 1
    if nick >= 6:
        return 80 + min(20, nick)
    if shared_ends >= 2:
        return 70 + shared_ends
    return 0


def lfc_catalog_sections() -> list[dict]:
    path = SOURCE / "lfc_sections.json"
    if not path.exists():
        print("keine LFC-Streckenliste", flush=True)
        return []
    rows = []
    for item in json.loads(path.read_text()):
        lat, lon = item.get("putInLat"), item.get("putInLng")
        if not valid_coord(lat, lon):
            continue
        end_lat, end_lon = item.get("takeOutLat"), item.get("takeOutLng")
        if not valid_coord(end_lat, end_lon):
            end_lat, end_lon = None, None
        grade, grade_min, grade_max = parse_grade(item.get("grade") or "")
        bid = str(item["bid"])
        name = (item.get("section") or "").strip() or "ohne Abschnittsname"
        rows.append(
            {
                "id": f"lfc:{bid}",
                "source": "lfc",
                "sourceId": bid,
                "country": item.get("country") or "AT",
                "river": (item.get("river") or "").strip() or "ohne Flussname",
                "name": name,
                "kind": "section",
                "putInLat": lat,
                "putInLng": lon,
                "takeOutLat": end_lat,
                "takeOutLng": end_lon,
                "grade": grade,
                "gradeMin": grade_min,
                "gradeMax": grade_max,
                "spotGrades": None,
                "stationUuid": None,
                "calLw": None,
                "calMw": None,
                "calHw": None,
                "calMwMin": None,
                "calMwMax": None,
                "calUnit": None,
                "calIndirect": False,
                "externalUrl": None,
                "links": [{"label": f"LFC: {name}", "href": f"https://lfc.at/fluesse.php?bid={bid}"}],
                "notes": [],
                "gauge": None,
                "path": item.get("path") or None,
            }
        )
    print(f"LFC-Strecken aufgenommen: {len(rows)}", flush=True)
    return rows


def load_lfc_index() -> list[dict]:
    path = SOURCE / "lfc_index.json"
    if not path.exists():
        print("keine LFC-Linkliste, Beschreibungen von kajak.at/LFC werden nicht ergänzt", flush=True)
        return []
    return json.loads(path.read_text())


def attach_description_links(sections: list[dict]) -> dict:
    entries = [entry for entry in load_lfc_index() if entry.get("country") in COUNTRIES and entry.get("bid")]
    by_river: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for entry in entries:
        for alias in alias_set(entry.get("river")):
            by_river[(entry["country"], alias)].append(entry)
    linked = 0
    multi = 0
    for section in sections:
        found: list[tuple[int, dict]] = []
        seen: set[str] = set()
        for alias in alias_set(section["river"]):
            for entry in by_river.get((section["country"], alias), []):
                if entry["bid"] in seen:
                    continue
                seen.add(entry["bid"])
                score = description_score(section, entry)
                if score:
                    found.append((score, entry))
        if not found:
            continue
        found.sort(key=lambda item: -item[0])
        best = found[0][0]
        chosen = [entry for score, entry in found if score >= max(80, best - 5)][:3]
        if not chosen:
            continue
        links = section.setdefault("links", [])
        for entry in chosen:
            add_link(links, f"LFC: {entry['section']}", f"https://lfc.at/fluesse.php?bid={entry['bid']}")
        linked += 1
        if len(chosen) > 1:
            multi += 1
    print(f"LFC-Beschreibungen verlinkt: {linked}, davon mehrere: {multi}", flush=True)
    return {"linked": linked, "multiple": multi}


def assign_gauges(sections: list[dict], gauges: list[dict]) -> dict:
    by_alias: dict[str, list[dict]] = defaultdict(list)
    for gauge in gauges:
        for alias in alias_set(gauge["river"]):
            by_alias[alias].append(gauge)
    matched = 0
    unit_match = 0
    distances = []
    for section in sections:
        if section["country"] != "AT":
            continue
        candidates = []
        seen = set()
        for alias in alias_set(section["river"]):
            for gauge in by_alias.get(alias, []):
                key = (gauge["quelle"], gauge["id"])
                if key in seen:
                    continue
                seen.add(key)
                candidates.append(gauge)
        if not candidates:
            continue
        want = "W" if section["calUnit"] == "cm" else "Q" if section["calUnit"] == "m3s" else None

        def sort_key(gauge: dict) -> tuple:
            distance = section_distance(gauge["lat"], gauge["lon"], section)
            has = (want == "W" and gauge["hasW"]) or (want == "Q" and gauge["hasQ"]) or (want is None and (gauge["hasW"] or gauge["hasQ"]))
            order = {"noe": 0, "ooe": 1, "bund": 2} if want == "W" else {"bund": 0, "noe": 1, "ooe": 2}
            return (0 if has else 1, distance, order.get(gauge["quelle"], 9))

        ranked = sorted(candidates, key=sort_key)
        best = ranked[0]
        distance = section_distance(best["lat"], best["lon"], section)
        if distance > MAX_GAUGE_KM:
            continue
        if want == "W" and best["hasW"]:
            parameter, einheit = "W", "cm"
        elif want == "Q" and best["hasQ"]:
            parameter, einheit = "Q", "m3s"
        elif best["hasQ"]:
            parameter, einheit = "Q", "m3s"
        else:
            parameter, einheit = "W", "cm"
        section["gauge"] = {
            "quelle": best["quelle"],
            "id": best["id"],
            "name": best["name"],
            "river": best["river"],
            "lat": best["lat"],
            "lon": best["lon"],
            "distanzKm": round(distance, 1),
            "parameter": parameter,
            "einheit": einheit,
            "verified": False,
            "herkunft": "auto",
            "hydrodienst": best.get("hydrodienst") or "",
        }
        matched += 1
        distances.append(distance)
        if section["calUnit"] and section["calUnit"] == einheit:
            unit_match += 1
    at_total = sum(1 for section in sections if section["country"] == "AT")
    return {
        "atSections": at_total,
        "matched": matched,
        "unmatched": at_total - matched,
        "unitMatch": unit_match,
        "medianKm": round(sorted(distances)[len(distances) // 2], 1) if distances else None,
        "p90Km": round(sorted(distances)[int(len(distances) * 0.9)], 1) if distances else None,
    }


def slim(section: dict) -> dict:
    row = dict(section)
    row.pop("path", None)
    return row


def write_outputs(sections: list[dict], pois: list[dict], stats: dict) -> None:
    DATA.mkdir(exist_ok=True)
    paths = {section["id"]: section["path"] for section in sections if section.get("path")}
    (DATA / "sections.json").write_text(
        json.dumps(
            {
                "generatedAt": now(),
                "attribution": "Daten: Rivermap, Riverzone, J. Riddell – ODbL; © OpenStreetMap contributors",
                "sections": [slim(section) for section in sections],
            },
            ensure_ascii=False,
        )
    )
    (DATA / "paths.json").write_text(json.dumps(paths, ensure_ascii=False, separators=(",", ":")))
    (DATA / "pois.json").write_text(json.dumps({"generatedAt": now(), "pois": pois}, ensure_ascii=False))
    opendata = {
        "title": "Wildwasser-Streckendatenbank, abgeleitet",
        "license": "ODbL-1.0",
        "licenseUrl": "https://opendatacommons.org/licenses/odbl/1.0/",
        "attribution": "Daten: Rivermap, Riverzone, J. Riddell – ODbL; © OpenStreetMap contributors",
        "sources": [
            {"name": "Rivermap Collaborative Section Database ODbL Extract", "url": RIVERMAP_URL},
            {"name": "Rivermap section paths", "url": PATHS_URL},
            {"name": "OpenStreetMap", "url": "https://www.openstreetmap.org/copyright"},
        ],
        "disclaimer": "Schwierigkeitsgrade, Pegel und Koordinaten sind unverbindlich und ohne Gewähr. Keine Befahrungsfreigabe.",
        "generatedAt": now(),
        "sections": [
            {
                **slim(section),
                "path": section.get("path"),
            }
            for section in sections
        ],
    }
    (DATA / "opendata.json").write_text(json.dumps(opendata, ensure_ascii=False))
    (DATA / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2))


def upsert_supabase(sections: list[dict], pois: list[dict], gauges: list[dict]) -> None:
    url = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        print("kein SUPABASE_SERVICE_ROLE_KEY, Datenbank-Upsert übersprungen", flush=True)
        return
    import urllib.error

    def rest(table: str, rows: list[dict], on_conflict: str) -> None:
        for start in range(0, len(rows), 200):
            chunk = rows[start : start + 200]
            request = urllib.request.Request(
                f"{url}/rest/v1/{table}?on_conflict={urllib.parse.quote(on_conflict)}",
                data=json.dumps(chunk).encode(),
                headers={
                    "apikey": key,
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates,return=minimal",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    response.read()
            except urllib.error.HTTPError as error:
                detail = error.read().decode("utf-8", "replace")[:500]
                raise SystemExit(f"{table} {error.code}: {detail}") from error

    import urllib.parse

    section_rows = []
    gauge_rows = []
    for section in sections:
        section_rows.append(
            {
                "id": section["id"],
                "source": section["source"],
                "source_id": section["sourceId"],
                "country": section["country"],
                "river": section["river"],
                "name": section["name"],
                "kind": section["kind"],
                "put_in_lat": section["putInLat"],
                "put_in_lng": section["putInLng"],
                "take_out_lat": section["takeOutLat"],
                "take_out_lng": section["takeOutLng"],
                "grade": section["grade"],
                "grade_min": section["gradeMin"],
                "grade_max": section["gradeMax"],
                "spot_grades": section["spotGrades"],
                "station_uuid": section["stationUuid"],
                "cal_lw": section["calLw"],
                "cal_mw": section["calMw"],
                "cal_hw": section["calHw"],
                "cal_mw_min": section["calMwMin"],
                "cal_mw_max": section["calMwMax"],
                "cal_unit": section["calUnit"],
                "cal_indirect": section["calIndirect"],
                "links": section.get("links") or [],
                "notes": section.get("notes") or [],
                "path": {"type": "LineString", "coordinates": section["path"]} if section.get("path") else None,
            }
        )
        if section.get("gauge"):
            gauge = section["gauge"]
            gauge_rows.append(
                {
                    "section_id": section["id"],
                    "quelle": gauge["quelle"],
                    "pegel_id": gauge["id"],
                    "pegel_name": gauge["name"],
                    "gewaesser": gauge["river"],
                    "lat": gauge["lat"],
                    "lon": gauge["lon"],
                    "distanz_km": gauge["distanzKm"],
                    "parameter": gauge["parameter"],
                    "einheit": gauge["einheit"],
                    "verified": False,
                    "herkunft": "auto",
                }
            )
    rest("ww_pegel", [
        {
            "quelle": gauge["quelle"],
            "pegel_id": gauge["id"],
            "name": gauge["name"],
            "gewaesser": gauge["river"],
            "lat": gauge["lat"],
            "lon": gauge["lon"],
            "hydrodienst": gauge.get("hydrodienst") or "",
            "hat_wasserstand": gauge["hasW"],
            "hat_abfluss": gauge["hasQ"],
        }
        for gauge in gauges
    ], "quelle,pegel_id")
    rest("ww_sections", section_rows, "id")
    # Manual gauge rows stay. PostgREST merge would overwrite them, so skip ids already marked manual.
    request = urllib.request.Request(
        f"{url}/rest/v1/ww_section_gauge?herkunft=eq.manual&select=section_id",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        manual = {row["section_id"] for row in json.loads(response.read())}
    rest("ww_section_gauge", [row for row in gauge_rows if row["section_id"] not in manual], "section_id")
    rest(
        "ww_pois",
        [
            {
                "id": poi["id"],
                "source": poi["source"],
                "source_id": poi["sourceId"],
                "country": poi["country"],
                "kind": poi["kind"],
                "name": poi["name"],
                "lat": poi["lat"],
                "lon": poi["lon"],
            }
            for poi in pois
        ],
        "id",
    )
    print(f"Supabase upsert: {len(section_rows)} Strecken, {len(gauge_rows)} Pegelzuordnungen, {len(pois)} POIs", flush=True)


def self_check() -> None:
    samples = {
        "III-IV": (3, 4),
        "IV-": (4, 4),
        "III+": (3, 3),
        "3": (3, 3),
        "4-5": (4, 5),
        "VI": (6, 6),
        "I-II": (1, 2),
        "": (None, None),
    }
    for raw, expected in samples.items():
        _grade, low, high = parse_grade(raw)
        if (low, high) != expected:
            raise SystemExit(f"parse_grade({raw!r}) = {(low, high)} erwartet {expected}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true", help="keine Downloads, nur Dateien unter data/source")
    args = parser.parse_args()
    self_check()
    raw, path_raw = ensure_rivermap(args.offline)
    paths = load_paths(path_raw)
    base = rivermap_sections(raw, paths)
    osm_rows, pois, osm_report = load_osm()
    osm_rows, changed, dropped_country = place_in_country(osm_rows, "putInLat", "putInLng")
    pois, poi_changed, poi_dropped = place_in_country(pois, "lat", "lon")
    print(f"OSM Land korrigiert: Strecken {changed} geändert, {dropped_country} verworfen; POIs {poi_changed}/{poi_dropped}", flush=True)
    osm_report["countryFix"] = {"sectionsChanged": changed, "sectionsDropped": dropped_country, "poisChanged": poi_changed, "poisDropped": poi_dropped}
    osm_kept, dropped = dedupe_osm(osm_rows, base)
    sections = base + osm_kept
    lfc_stats = attach_description_links(sections)
    sections = sections + lfc_catalog_sections()
    gauges = fetch_gauges(args.offline)
    gauge_stats = assign_gauges(sections, gauges)
    by_country = Counter(section["country"] for section in sections)
    by_source = Counter((section["country"], section["source"]) for section in sections)
    stats = {
        "generatedAt": now(),
        "sections": len(sections),
        "byCountry": dict(by_country),
        "byCountrySource": {f"{country}:{source}": count for (country, source), count in sorted(by_source.items())},
        "rivermap": len(base),
        "osmKept": len(osm_kept),
        "osmDroppedAsDuplicate": dropped,
        "withPath": sum(1 for section in sections if section.get("path")),
        "withCalibration": sum(1 for section in sections if section["calUnit"]),
        "pois": dict(Counter(poi["kind"] for poi in pois)),
        "poiCountries": dict(Counter(poi["country"] for poi in pois)),
        "osm": osm_report,
        "gaugesLocated": len(gauges),
        "gaugeMatch": gauge_stats,
        "lfcLinks": lfc_stats,
        "lfcSections": sum(1 for section in sections if section["source"] == "lfc"),
    }
    write_outputs(sections, pois, stats)
    upsert_supabase(sections, pois, gauges)
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
