import { NextResponse } from "next/server";
import { airKm, originKey } from "@/lib/geo";
import { loadSections } from "@/lib/sections";
import { supabaseAdmin } from "@/lib/supabase";
import type { Fahrzeit } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const LIMIT = 40;
const memory = globalThis as unknown as { __wwDrive?: Map<string, { at: number; value: Fahrzeit }>; __wwOsrmAt?: number };

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(request: Request) {
  let body: { lat?: number; lon?: number; ids?: string[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ fahrzeiten: {}, hinweis: "Anfrage unleserlich." }, { status: 400 });
  }
  const lat = Number(body.lat);
  const lon = Number(body.lon);
  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string").slice(0, 200) : [];
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || ids.length === 0) {
    return NextResponse.json({ fahrzeiten: {}, hinweis: "Startpunkt oder Strecken fehlen." }, { status: 400 });
  }

  const sections = await loadSections();
  const byId = new Map(sections.map((section) => [section.id, section]));
  const ranked = ids
    .map((id) => byId.get(id))
    .filter((section): section is NonNullable<typeof section> => Boolean(section))
    .map((section) => ({ section, km: airKm(lat, lon, section.putInLat, section.putInLng) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, LIMIT);

  const key = originKey(lat, lon);
  const cache = (memory.__wwDrive ??= new Map());
  const fahrzeiten: Record<string, Fahrzeit> = {};
  const missing: typeof ranked = [];
  const freshMs = 7 * 24 * 60 * 60 * 1000;

  const admin = supabaseAdmin();
  if (admin && ranked.length) {
    const { data } = await admin
      .from("ww_drive_cache")
      .select("section_id,km,minuten,geholt_um")
      .eq("origin_key", key)
      .in(
        "section_id",
        ranked.map((item) => item.section.id),
      );
    for (const row of data ?? []) {
      const at = new Date(row.geholt_um).getTime();
      if (Date.now() - at > freshMs) continue;
      fahrzeiten[row.section_id] = {
        minuten: row.minuten == null ? null : Number(row.minuten),
        km: row.km == null ? null : Number(row.km),
      };
    }
  }

  for (const item of ranked) {
    const cached = cache.get(`${key}|${item.section.id}`);
    if (cached && Date.now() - cached.at < freshMs) {
      fahrzeiten[item.section.id] = cached.value;
      continue;
    }
    if (!fahrzeiten[item.section.id]) missing.push(item);
  }

  if (missing.length === 0) {
    return NextResponse.json({ fahrzeiten, hinweis: null, berechnet: 0 });
  }

  const wait = Math.max(0, 2000 - (Date.now() - (memory.__wwOsrmAt ?? 0)));
  if (wait > 1500 && Object.keys(fahrzeiten).length > 0) {
    return NextResponse.json({ fahrzeiten, hinweis: "Kurz warten, dann die Fahrzeit noch einmal anfordern.", berechnet: 0 });
  }
  if (wait) await sleep(wait);
  memory.__wwOsrmAt = Date.now();

  const coords = [`${lon},${lat}`, ...missing.map((item) => `${item.section.putInLng},${item.section.putInLat}`)].join(";");
  const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`;
  try {
    const response = await fetch(url, { headers: { "User-Agent": "wildwasser/0.1 (https://github.com/ronaldscheidl/wildwasser)" } });
    if (!response.ok) {
      return NextResponse.json({ fahrzeiten, hinweis: "Fahrzeit gerade nicht erreichbar.", berechnet: 0 });
    }
    const data = (await response.json()) as { code?: string; durations?: Array<Array<number | null>>; distances?: Array<Array<number | null>> };
    if (data.code !== "Ok" || !data.durations?.[0]) {
      return NextResponse.json({ fahrzeiten, hinweis: "Für diese Punkte gibt es keine Route.", berechnet: 0 });
    }
    const rows: Array<{ origin_key: string; section_id: string; km: number | null; minuten: number | null }> = [];
    missing.forEach((item, index) => {
      const duration = data.durations?.[0]?.[index + 1];
      const distance = data.distances?.[0]?.[index + 1];
      const value: Fahrzeit = {
        minuten: duration == null ? null : Math.round(duration / 60),
        km: distance == null ? null : Math.round((distance / 1000) * 10) / 10,
      };
      fahrzeiten[item.section.id] = value;
      cache.set(`${key}|${item.section.id}`, { at: Date.now(), value });
      rows.push({ origin_key: key, section_id: item.section.id, km: value.km, minuten: value.minuten });
    });
    if (admin && rows.length) {
      await admin.from("ww_drive_cache").upsert(rows, { onConflict: "origin_key,section_id" });
    }
    const hinweis = ids.length > LIMIT ? `Fahrzeit für die ${LIMIT} nächstgelegenen Strecken der Auswahl.` : null;
    return NextResponse.json({ fahrzeiten, hinweis, berechnet: missing.length });
  } catch {
    return NextResponse.json({ fahrzeiten, hinweis: "Fahrzeit gerade nicht erreichbar.", berechnet: 0 });
  }
}
