import fs from "node:fs";
import path from "node:path";
import { supabaseRead } from "./supabase";
import type { CountryCode, Poi, Section } from "./types";

type Cache = { at: number; rows: Section[] };
const memory = globalThis as unknown as { __wwSections?: Cache };

const COLUMNS =
  "id,source,source_id,country,river,name,kind,put_in_lat,put_in_lng,take_out_lat,take_out_lng,grade,grade_min,grade_max,spot_grades,station_uuid,cal_lw,cal_mw,cal_hw,cal_mw_min,cal_mw_max,cal_unit,cal_indirect,external_url,links,notes,gauge_quelle,gauge_id,gauge_name,gauge_river,gauge_lat,gauge_lon,gauge_distanz_km,gauge_parameter,gauge_einheit,gauge_verified,gauge_herkunft";

function asLinks(value: unknown): Section["links"] {
  if (!Array.isArray(value)) return [];
  const links: Section["links"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const label = String((item as { label?: unknown }).label ?? "").trim();
    const href = String((item as { href?: unknown }).href ?? "").trim();
    if (!label || !/^https?:\/\//.test(href) || links.some((link) => link.href === href)) continue;
    links.push({ label, href });
  }
  return links;
}

function asNotes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}

function asCountry(value: unknown): CountryCode {
  if (value === "AT" || value === "DE" || value === "CH" || value === "IT" || value === "FR") return value;
  return "AT";
}

function mapRow(row: Record<string, unknown>): Section {
  const quelle = row.gauge_quelle;
  const gauge: Section["gauge"] =
    quelle === "noe" || quelle === "ooe" || quelle === "bund"
      ? {
          quelle,
          id: String(row.gauge_id ?? ""),
          name: String(row.gauge_name ?? ""),
          river: String(row.gauge_river ?? ""),
          lat: row.gauge_lat == null ? null : Number(row.gauge_lat),
          lon: row.gauge_lon == null ? null : Number(row.gauge_lon),
          distanzKm: row.gauge_distanz_km == null ? null : Number(row.gauge_distanz_km),
          parameter: row.gauge_parameter === "W" ? "W" : "Q",
          einheit: row.gauge_einheit === "cm" ? "cm" : "m3s",
          verified: Boolean(row.gauge_verified),
          herkunft: row.gauge_herkunft === "manual" ? "manual" : "auto",
        }
      : null;
  return {
    id: String(row.id),
    source: row.source === "osm" ? "osm" : "rivermap",
    sourceId: String(row.source_id ?? ""),
    country: asCountry(row.country),
    river: String(row.river ?? ""),
    name: String(row.name ?? ""),
    kind: String(row.kind ?? "section"),
    putInLat: Number(row.put_in_lat),
    putInLng: Number(row.put_in_lng),
    takeOutLat: row.take_out_lat == null ? null : Number(row.take_out_lat),
    takeOutLng: row.take_out_lng == null ? null : Number(row.take_out_lng),
    grade: String(row.grade ?? ""),
    gradeMin: row.grade_min == null ? null : Number(row.grade_min),
    gradeMax: row.grade_max == null ? null : Number(row.grade_max),
    spotGrades: row.spot_grades == null ? null : String(row.spot_grades),
    stationUuid: row.station_uuid == null ? null : String(row.station_uuid),
    calLw: row.cal_lw == null ? null : Number(row.cal_lw),
    calMw: row.cal_mw == null ? null : Number(row.cal_mw),
    calHw: row.cal_hw == null ? null : Number(row.cal_hw),
    calMwMin: row.cal_mw_min == null ? null : Number(row.cal_mw_min),
    calMwMax: row.cal_mw_max == null ? null : Number(row.cal_mw_max),
    calUnit: row.cal_unit === "cm" || row.cal_unit === "m3s" ? row.cal_unit : null,
    calIndirect: Boolean(row.cal_indirect),
    externalUrl: row.external_url == null ? null : String(row.external_url),
    links: asLinks(row.links),
    notes: asNotes(row.notes),
    gauge,
  };
}

export function readSectionsFile(): Section[] {
  const file = path.join(process.cwd(), "data", "sections.json");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { sections: Section[] };
  return parsed.sections;
}

export async function loadSections(): Promise<Section[]> {
  const cached = memory.__wwSections;
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.rows;
  const client = supabaseRead();
  if (client) {
    const rows: Section[] = [];
    for (let from = 0; from < 10000; from += 1000) {
      const { data, error } = await client
        .from("ww_sections_public")
        .select(COLUMNS)
        .order("id")
        .range(from, from + 999);
      if (error || !data?.length) break;
      rows.push(...data.map((row) => mapRow(row as Record<string, unknown>)));
      if (data.length < 1000) break;
    }
    if (rows.length > 0) {
      memory.__wwSections = { at: Date.now(), rows };
      return rows;
    }
  }
  const rows = readSectionsFile();
  memory.__wwSections = { at: Date.now(), rows };
  return rows;
}

export function readPath(id: string): [number, number][] | null {
  const file = path.join(process.cwd(), "data", "paths.json");
  if (!fs.existsSync(file)) return null;
  const paths = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, [number, number][]>;
  return paths[id] ?? null;
}

let poiCache: Poi[] | null = null;

export function nearbyPois(lat: number, lon: number, km = 8): Poi[] {
  if (!poiCache) {
    const file = path.join(process.cwd(), "data", "pois.json");
    if (!fs.existsSync(file)) return [];
    poiCache = (JSON.parse(fs.readFileSync(file, "utf8")) as { pois: Poi[] }).pois;
  }
  const span = km / 111;
  return poiCache
    .filter((poi) => Math.abs(poi.lat - lat) <= span && Math.abs(poi.lon - lon) <= span)
    .slice(0, 40);
}
