import { NextResponse } from "next/server";
import { loadLiveReadings } from "@/lib/gauges";
import { storeReadings } from "@/lib/persist";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function allowed(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!allowed(request)) return NextResponse.json({ ok: false }, { status: 401 });
  const { readings, hinweis } = await loadLiveReadings();
  const stored = await storeReadings(readings);
  return NextResponse.json({
    ok: true,
    pegel: Object.keys(readings).length,
    gespeichert: stored.stored,
    speicherHinweis: stored.reason,
    hinweis,
  });
}
