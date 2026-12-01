import { tendenzAusCode } from "./tendenz";
import type { PegelQuelle, PegelReading, PegelSnapshot, Tendenz } from "./types";

const NOE_URL = "https://www.noel.gv.at/wasserstand/kidata/maplist/MapList.json";
const BUND_URL =
  "https://gis.lfrz.gv.at/api/geodata/i000501/ogc/features/v1/collections/i000501:pegel_aktuell/items?f=json&limit=200";
const OOE_W = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_OG.zrxp";
const OOE_T = "https://data.ooe.gv.at/files/hydro/HDOOE_Export_WT.zrxp";

const QUELLE_LABEL: Record<PegelQuelle, string> = {
  noe: "Land Niederösterreich",
  ooe: "Land Oberösterreich",
  bund: "Pegel aktuell, Bund (eHYD/LFRZ)",
};

type Cache = { at: number; snapshot: PegelSnapshot };
const globalCache = globalThis as unknown as { __wwPegel?: Cache };
const MAX_AGE_MS = 15 * 60 * 1000;

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function blank(quelle: PegelQuelle, id: string, name = id): PegelReading {
  return {
    quelle,
    id,
    name,
    wasserstandCm: null,
    abflussM3s: null,
    temperaturC: null,
    gemessenUm: null,
    tendenz: null,
    gesamtcode: null,
    quelleLabel: QUELLE_LABEL[quelle],
  };
}

function touch(reading: PegelReading, zeit: string | null, tendenz?: Tendenz | null) {
  if (zeit && (!reading.gemessenUm || zeit > reading.gemessenUm)) reading.gemessenUm = zeit;
  if (tendenz && !reading.tendenz) reading.tendenz = tendenz;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { "User-Agent": "wildwasser/0.1", Accept: "*/*" },
    next: { revalidate: 900 },
  });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function parseNoe(raw: string, into: Map<string, PegelReading>) {
  const rows = JSON.parse(raw) as Array<Record<string, string>>;
  for (const row of rows) {
    const parameter = row.Parameter;
    if (parameter !== "Wasserstand" && parameter !== "Durchfluss" && parameter !== "Wassertemperatur") continue;
    const id = String(row.Stationnumber ?? "");
    if (!id) continue;
    const key = `noe:${id}`;
    const reading = into.get(key) ?? blank("noe", id, row.Stationname || id);
    reading.name = row.Stationname || reading.name;
    const value = num(row.Value);
    if (parameter === "Wasserstand") reading.wasserstandCm = value;
    if (parameter === "Durchfluss") reading.abflussM3s = value;
    if (parameter === "Wassertemperatur") reading.temperaturC = value;
    touch(reading, row.Timestamp || null);
    into.set(key, reading);
  }
}

function parseBund(raw: string, into: Map<string, PegelReading>) {
  const data = JSON.parse(raw) as {
    features?: Array<{ properties: Record<string, unknown> }>;
    links?: Array<{ rel?: string; href?: string }>;
  };
  for (const feature of data.features ?? []) {
    const props = feature.properties;
    const id = String(props.hzbnr ?? "");
    if (!id) continue;
    const key = `bund:${id}`;
    const reading = into.get(key) ?? blank("bund", id, String(props.messstelle ?? id));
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
    into.set(key, reading);
  }
  return data.links?.find((link) => link.rel === "next")?.href ?? null;
}

function stamp(raw: string): string {
  if (raw.length < 14) return raw;
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}+01:00`;
}

function parseZrxp(raw: string, into: Map<string, PegelReading>) {
  let id = "";
  let name = "";
  let cname = "";
  let last: { t: string; v: number } | null = null;
  let prev: { t: string; v: number } | null = null;

  const flush = () => {
    if (!id || !last || last.v === -777 || !cname) return;
    const low = cname.toLowerCase();
    const key = `ooe:${id}`;
    const reading = into.get(key) ?? blank("ooe", id, name || id);
    reading.name = name || reading.name;
    if (low.includes("wasserstand")) reading.wasserstandCm = last.v;
    else if (low.includes("durchfluss") || low.includes("abfluss")) reading.abflussM3s = last.v;
    else if (low.includes("temperatur")) reading.temperaturC = last.v;
    else return;
    let tendenz: Tendenz | null = null;
    if (prev && prev.v !== -777) {
      const delta = last.v - prev.v;
      tendenz = delta > 0.5 ? "steigend" : delta < -0.5 ? "sinkend" : "gleich";
    }
    touch(reading, stamp(last.t), tendenz);
    into.set(key, reading);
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

export async function loadLiveReadings(): Promise<{ readings: Record<string, PegelReading>; hinweis: string | null }> {
  const into = new Map<string, PegelReading>();
  const problems: string[] = [];
  await Promise.all([
    fetchText(NOE_URL)
      .then((raw) => parseNoe(raw, into))
      .catch(() => {
        problems.push("Niederösterreich");
      }),
    (async () => {
      try {
        let url: string | null = BUND_URL;
        let guard = 0;
        while (url && guard < 6) {
          const raw = await fetchText(url);
          url = parseBund(raw, into);
          guard += 1;
        }
      } catch {
        problems.push("Bund");
      }
    })(),
    fetchText(OOE_W)
      .then((raw) => parseZrxp(raw, into))
      .catch(() => {
        problems.push("Oberösterreich Wasserstand");
      }),
    fetchText(OOE_T)
      .then((raw) => parseZrxp(raw, into))
      .catch(() => {
        problems.push("Oberösterreich Temperatur");
      }),
  ]);
  return {
    readings: Object.fromEntries(into),
    hinweis: problems.length ? `Gerade nicht erreichbar: ${problems.join(", ")}.` : null,
  };
}

export async function getPegelSnapshot(): Promise<PegelSnapshot> {
  const cached = globalCache.__wwPegel;
  if (cached && Date.now() - cached.at < MAX_AGE_MS) return cached.snapshot;
  const { readings, hinweis } = await loadLiveReadings();
  const snapshot: PegelSnapshot = {
    geholtUm: new Date().toISOString(),
    ausDatenbank: false,
    hinweis,
    readings,
  };
  if (Object.keys(readings).length > 0) globalCache.__wwPegel = { at: Date.now(), snapshot };
  return snapshot;
}

export function pegelKey(quelle: string, id: string) {
  return `${quelle}:${id}`;
}
