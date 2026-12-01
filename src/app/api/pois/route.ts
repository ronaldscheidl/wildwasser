import { NextResponse } from "next/server";
import { nearbyPois } from "@/lib/sections";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return NextResponse.json({ pois: [] });
  return NextResponse.json({ pois: nearbyPois(lat, lon, 8) });
}
