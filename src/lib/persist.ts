import { pegelKey } from "./gauges";
import { loadSections } from "./sections";
import { supabaseAdmin } from "./supabase";
import type { PegelReading } from "./types";

export async function storeReadings(readings: Record<string, PegelReading>): Promise<{ stored: number; reason: string | null }> {
  const client = supabaseAdmin();
  if (!client) return { stored: 0, reason: "kein service_role" };
  const sections = await loadSections();
  const wanted = new Set<string>();
  for (const section of sections) {
    if (section.gauge) wanted.add(pegelKey(section.gauge.quelle, section.gauge.id));
  }
  const rows = Object.values(readings)
    .filter((reading) => wanted.has(pegelKey(reading.quelle, reading.id)) && reading.gemessenUm)
    .map((reading) => ({
      quelle: reading.quelle,
      pegel_id: reading.id,
      pegel_name: reading.name,
      gemessen_um: reading.gemessenUm,
      wasserstand_cm: reading.wasserstandCm,
      abfluss_m3s: reading.abflussM3s,
      temperatur_c: reading.temperaturC,
      tendenz: reading.tendenz,
      gesamtcode: reading.gesamtcode,
    }));
  if (rows.length === 0) return { stored: 0, reason: null };
  const { error } = await client.from("ww_pegel_messungen").upsert(rows, { onConflict: "quelle,pegel_id,gemessen_um" });
  if (error) return { stored: 0, reason: error.message };
  return { stored: rows.length, reason: null };
}
