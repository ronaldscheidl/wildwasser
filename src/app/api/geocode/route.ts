import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Hit = { label: string; lat: number; lon: number };
type Cache = { at: number; hits: Hit[] };
const memory = globalThis as unknown as { __wwGeo?: Map<string, Cache>; __wwGeoAt?: number };

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length < 3) return NextResponse.json({ hits: [] });
  const key = query.toLocaleLowerCase("de");
  const cache = (memory.__wwGeo ??= new Map());
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return NextResponse.json({ hits: hit.hits });

  const wait = Math.max(0, 1100 - (Date.now() - (memory.__wwGeoAt ?? 0)));
  if (wait) await sleep(wait);
  memory.__wwGeoAt = Date.now();

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`;
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "wildwasser/0.1 (https://github.com/ronaldscheidl/wildwasser)",
        Accept: "application/json",
        "Accept-Language": "de",
      },
    });
    if (!response.ok) return NextResponse.json({ hits: [], hinweis: "Suche gerade nicht erreichbar." }, { status: 200 });
    const rows = (await response.json()) as Array<{ display_name?: string; lat?: string; lon?: string }>;
    const hits = rows
      .map((row) => ({
        label: row.display_name ?? "",
        lat: Number(row.lat),
        lon: Number(row.lon),
      }))
      .filter((row) => row.label && Number.isFinite(row.lat) && Number.isFinite(row.lon));
    cache.set(key, { at: Date.now(), hits });
    return NextResponse.json({ hits });
  } catch {
    return NextResponse.json({ hits: [], hinweis: "Suche gerade nicht erreichbar." }, { status: 200 });
  }
}
