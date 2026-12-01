import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

export const dynamic = "force-dynamic";

export function GET() {
  const file = path.join(process.cwd(), "data", "opendata.json");
  if (!fs.existsSync(file)) {
    return Response.json({ hinweis: "Die abgeleitete Datenbank ist noch nicht erzeugt." }, { status: 404 });
  }
  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": "attachment; filename=wildwasser-strecken.json",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
