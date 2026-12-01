import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const NOE_URL = "https://www.noel.gv.at/wasserstand/kidata/maplist/MapList.json";
const BUND_URL =
  "https://gis.lfrz.gv.at/api/geodata/i000501/ogc/features/v1/collections/i000501:pegel_aktuell/items?f=json&limit=200";
const OOE_W = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_OG.zrxp";
const OOE_T = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_WT.zrxp";

type Quelle = "noe" | "ooe" | "bund";
type Tendenz = "steigend" | "sinkend" | "gleich";

type Reading = {
  quelle: Quelle;
  id: string;
  name: string;
  wasserstandCm: number | null;
  abflussM3s: number | null;
  temperaturC: number | null;
  gemessenUm: string | null;
  tendenz: Tendenz | null;
  gesamtcode: number | null;
};

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function blank(quelle: Quelle, id: string, name = id): Reading {
  return { quelle, id, name, wasserstandCm: null, abflussM3s: null, temperaturC: null, gemessenUm: null, tendenz: null, gesamtcode: null };
}

function touch(reading: Reading, zeit: string | null, tendenz?: Tendenz | null) {
  if (zeit && (!reading.gemessenUm || zeit > reading.gemessenUm)) reading.gemessenUm = zeit;
  if (tendenz && !reading.tendenz) reading.tendenz = tendenz;
}

function tendenzAusCode(code: number | null): Tendenz | null {
  if (code == null || code < 100) return null;
  const digit = Math.floor(code / 10) % 10;
  if (digit === 1) return "steigend";
  if (digit === 2) return "sinkend";
  if (digit === 0 || digit === 3) return "gleich";
  return null;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { headers: { "User-Agent": "wildwasser/0.1", Accept: "*/*" } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function parseNoe(raw: string, into: Map<string, Reading>) {
  const rows = JSON.parse(raw) as Array<Record<string, string>>;
  for (const row of rows) {
    const parameter = row.Parameter;
    if (parameter !== "Wasserstand" && parameter !== "Durchfluss" && parameter !== "Wassertemperatur") continue;
    const id = String(row.Stationnumber ?? "");
    if (!id) continue;
    const reading = into.get(`noe:${id}`) ?? blank("noe", id, row.Stationname || id);
    reading.name = row.Stationname || reading.name;
    const value = num(row.Value);
    if (parameter === "Wasserstand") reading.wasserstandCm = value;
    if (parameter === "Durchfluss") reading.abflussM3s = value;
    if (parameter === "Wassertemperatur") reading.temperaturC = value;
    touch(reading, row.Timestamp || null);
    into.set(`noe:${id}`, reading);
  }
}

function parseBund(raw: string, into: Map<string, Reading>) {
  const data = JSON.parse(raw) as {
    features?: Array<{ properties: Record<string, unknown> }>;
    links?: Array<{ rel?: string; href?: string }>;
  };
  for (const feature of data.features ?? []) {
    const props = feature.properties;
    const id = String(props.hzbnr ?? "");
    if (!id) continue;
    const reading = into.get(`bund:${id}`) ?? blank("bund", id, String(props.messstelle ?? id));
    reading.name = String(props.messstelle ?? reading.name);
    const parameter = String(props.parameter ?? "");
    const value = num(props.wert);
    if (parameter === "W") reading.wasserstandCm = value;
    if (parameter === "Q") reading.abflussM3s = value;
    const code = num(props.gesamtcode);
    if (code != null) {
      reading.gesamtcode = code;
      reading.tendenz = tendenzAusCode(code) ?? reading.tendenz;
    }
    touch(reading, typeof props.zeitpunkt === "string" ? props.zeitpunkt : null);
    into.set(`bund:${id}`, reading);
  }
  return data.links?.find((link) => link.rel === "next")?.href ?? null;
}

function stamp(raw: string): string {
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}+01:00`;
}

function parseZrxp(raw: string, into: Map<string, Reading>) {
  let id = "";
  let name = "";
  let cname = "";
  let last: { t: string; v: number } | null = null;
  let prev: { t: string; v: number } | null = null;
  const flush = () => {
    if (!id || !last || !cname) return;
    const low = cname.toLowerCase();
    const reading = into.get(`ooe:${id}`) ?? blank("ooe", id, name || id);
    reading.name = name || reading.name;
    if (low.includes("wasserstand")) reading.wasserstandCm = last.v;
    else if (low.includes("durchfluss") || low.includes("abfluss")) reading.abflussM3s = last.v;
    else if (low.includes("temperatur")) reading.temperaturC = last.v;
    else return;
    let tendenz: Tendenz | null = null;
    if (prev) {
      const delta = last.v - prev.v;
      tendenz = delta > 0.5 ? "steigend" : delta < -0.5 ? "sinkend" : "gleich";
    }
    touch(reading, stamp(last.t), tendenz);
    into.set(`ooe:${id}`, reading);
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("#")) {
      if (line.includes("SANR") && id && last) {
        flush();
        id = "";
        name = "";
        cname = "";
        last = null;
        prev = null;
      }
      const take = (key: string) => line.match(new RegExp(`${key}([^|*\\r\\n]+)`))?.[1]?.trim() ?? "";
      if (line.includes("SANR")) id = take("SANR") || id;
      if (line.includes("SNAME")) name = take("SNAME") || name;
      if (line.includes("CNAME")) cname = take("CNAME") || cname;
      continue;
    }
    const match = line.match(/^(\d{14})\s+(-?\d+(?:\.\d+)?)/);
    if (!match) continue;
    const point = { t: match[1], v: Number(match[2]) };
    if (point.v === -777) continue;
    if (last) prev = last;
    last = point;
  }
  flush();
}

Deno.serve(async (request) => {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return Response.json({ ok: false, hinweis: "Supabase-Umgebung fehlt" }, { status: 500 });
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { data: secretRow } = await admin.from("ww_job_secret").select("secret").eq("id", 1).maybeSingle();
  const expected = secretRow?.secret;
  if (!expected || request.headers.get("x-ww-cron") !== expected) return Response.json({ ok: false }, { status: 401 });

  const { data: pegelRows, error: pegelError } = await admin.from("ww_section_gauge").select("quelle,pegel_id");
  if (pegelError) return Response.json({ ok: false, hinweis: pegelError.message }, { status: 500 });
  const wanted = new Set<string>();
  for (const row of pegelRows ?? []) wanted.add(`${row.quelle}:${row.pegel_id}`);

  const into = new Map<string, Reading>();
  const problems: string[] = [];
  await Promise.all([
    fetchText(NOE_URL).then((raw) => parseNoe(raw, into)).catch(() => problems.push("Niederösterreich")),
    (async () => {
      try {
        let next: string | null = BUND_URL;
        for (let guard = 0; next && guard < 6; guard += 1) {
          const raw = await fetchText(next);
          next = parseBund(raw, into);
        }
      } catch {
        problems.push("Bund");
      }
    })(),
    fetchText(OOE_W).then((raw) => parseZrxp(raw, into)).catch(() => problems.push("Oberösterreich Wasserstand")),
    fetchText(OOE_T).then((raw) => parseZrxp(raw, into)).catch(() => problems.push("Oberösterreich Temperatur")),
  ]);

  const rows = [...into.values()]
    .filter((reading) => wanted.has(`${reading.quelle}:${reading.id}`) && reading.gemessenUm)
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

  if (rows.length === 0) return Response.json({ ok: true, gespeichert: 0, hinweis: problems.join(", ") || null });
  const { error } = await admin.from("ww_pegel_messungen").upsert(rows, { onConflict: "quelle,pegel_id,gemessen_um" });
  if (error) return Response.json({ ok: false, hinweis: error.message }, { status: 500 });
  return Response.json({ ok: true, gespeichert: rows.length, hinweis: problems.join(", ") || null });
});
