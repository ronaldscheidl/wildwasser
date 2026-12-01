import { NextResponse } from "next/server";
import { getPegelSnapshot, pegelKey } from "@/lib/gauges";
import { storeReadings } from "@/lib/persist";
import { loadSections } from "@/lib/sections";
import { supabaseRead } from "@/lib/supabase";
import type { PegelReading, PegelSnapshot } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function wantedKeys(ids: Set<string>) {
  return (readings: Record<string, PegelReading>) =>
    Object.fromEntries(Object.entries(readings).filter(([key, reading]) => ids.has(key) || ids.has(pegelKey(reading.quelle, reading.id)) || [...ids].some((item) => item.endsWith(`:${reading.id}`))));
}

async function assignedIds() {
  const sections = await loadSections();
  const ids = new Set<string>();
  for (const section of sections) {
    if (section.gauge) ids.add(pegelKey(section.gauge.quelle, section.gauge.id));
  }
  return ids;
}

async function fromDatabase(ids: Set<string>): Promise<PegelSnapshot | null> {
  const client = supabaseRead();
  if (!client) return null;
  const { data, error } = await client
    .from("ww_pegel_aktuell")
    .select("quelle,pegel_id,pegel_name,wasserstand_cm,abfluss_m3s,temperatur_c,tendenz,gesamtcode,gemessen_um");
  if (error || !data?.length) return null;
  const readings: Record<string, PegelReading> = {};
  let newest = 0;
  for (const row of data) {
    const gemessenUm = typeof row.gemessen_um === "string" ? row.gemessen_um : null;
    const time = gemessenUm ? new Date(gemessenUm).getTime() : 0;
    if (time > newest) newest = time;
    const quelle = row.quelle as PegelReading["quelle"];
    if (quelle !== "noe" && quelle !== "ooe" && quelle !== "bund") continue;
    readings[pegelKey(quelle, String(row.pegel_id))] = {
      quelle,
      id: String(row.pegel_id),
      name: String(row.pegel_name ?? row.pegel_id),
      wasserstandCm: row.wasserstand_cm == null ? null : Number(row.wasserstand_cm),
      abflussM3s: row.abfluss_m3s == null ? null : Number(row.abfluss_m3s),
      temperaturC: row.temperatur_c == null ? null : Number(row.temperatur_c),
      gemessenUm,
      tendenz: row.tendenz,
      gesamtcode: row.gesamtcode == null ? null : Number(row.gesamtcode),
      quelleLabel: quelle === "noe" ? "Land Niederösterreich" : quelle === "ooe" ? "Land Oberösterreich" : "Pegel aktuell, Bund (eHYD/LFRZ)",
    };
  }
  if (Date.now() - newest > 30 * 60 * 1000) return null;
  return { geholtUm: new Date(newest).toISOString(), ausDatenbank: true, hinweis: null, readings: wantedKeys(ids)(readings) };
}

export async function GET() {
  try {
    const ids = await assignedIds();
    const stored = await fromDatabase(ids);
    if (stored && Object.keys(stored.readings).length > 0) return NextResponse.json(stored);
    const live = await getPegelSnapshot();
    void storeReadings(live.readings);
    return NextResponse.json({ ...live, readings: wantedKeys(ids)(live.readings) });
  } catch {
    return NextResponse.json(
      { geholtUm: null, ausDatenbank: false, hinweis: "Pegel konnten nicht geladen werden.", readings: {} },
      { status: 200 },
    );
  }
}
