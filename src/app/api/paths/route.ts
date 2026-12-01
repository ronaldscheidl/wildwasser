import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { supabaseRead } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const memory = globalThis as unknown as { __wwPaths?: Record<string, [number, number][]> };

function filePaths() {
  if (memory.__wwPaths) return memory.__wwPaths;
  const file = path.join(process.cwd(), "data", "paths.json");
  memory.__wwPaths = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, [number, number][]>) : {};
  return memory.__wwPaths;
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id")?.trim() ?? "";
  if (!id || id.length > 80) return NextResponse.json({ path: null }, { status: 400 });
  const client = supabaseRead();
  if (client) {
    const { data } = await client.from("ww_sections").select("path").eq("id", id).maybeSingle();
    const geometry = data?.path as { coordinates?: [number, number][] } | null;
    if (geometry?.coordinates && geometry.coordinates.length > 1) {
      return NextResponse.json({ path: geometry.coordinates });
    }
  }
  return NextResponse.json({ path: filePaths()[id] ?? null });
}
