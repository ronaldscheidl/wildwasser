import type { Metadata } from "next";
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Offene Daten · Wildwasser",
  description: "Abgeleitete Streckendatenbank unter der Open Database License, mit Quellen und Hinweis.",
};

export const dynamic = "force-dynamic";

export default function DatenPage() {
  const file = path.join(process.cwd(), "data", "stats.json");
  const stats = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { generatedAt?: string; sections?: number }) : null;
  return (
    <main className="mx-auto max-w-3xl px-4 py-8 text-stone-800">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#1f4e5f]">Wildwasser</p>
      <h1 className="font-display text-4xl text-stone-900">Offene Daten</h1>
      <p className="mt-3 text-sm leading-relaxed">
        Die Strecken stammen aus dem Rivermap Collaborative Section Database ODbL Extract und, wo eine Strecke dort fehlt, aus OpenStreetMap. Pfade kommen aus dem Rivermap-Pfadexport und aus OSM-Linien. Beides steht unter der Open Database License (ODbL). Diese Seite gibt die abgeleitete Datenbank unter derselben Lizenz weiter.
      </p>
      <p className="mt-3 text-sm leading-relaxed">
        Daten: Rivermap, Riverzone, J. Riddell – ODbL; © OpenStreetMap contributors.
      </p>
      <p className="mt-3 text-sm">
        <a className="text-[#1f4e5f] underline" href="https://opendatacommons.org/licenses/odbl/1.0/">
          Open Database License 1.0
        </a>
        {" · "}
        <a className="text-[#1f4e5f] underline" href="https://rivermap.org/reuse.php#RMODBL">
          Rivermap, Weiterverwendung
        </a>
        {" · "}
        <a className="text-[#1f4e5f] underline" href="https://www.openstreetmap.org/copyright">
          OpenStreetMap-Urheberrecht
        </a>
      </p>
      <p className="mt-6">
        <a href="/api/opendata" className="inline-flex rounded-lg bg-[#1f4e5f] px-4 py-2 text-sm text-white">
          Streckendatenbank als JSON
        </a>
      </p>
      {stats ? (
        <p className="mt-2 text-xs text-stone-500">
          Stand {stats.generatedAt}, {stats.sections} Strecken in der Datei.
        </p>
      ) : null}

      <h2 className="mt-8 font-display text-2xl">Was von Hand bleibt</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">
        <li>Korrekturen an Name, Fluss, Schwierigkeit oder Koordinaten stehen in <code>ww_section_overrides</code>. Ein neuer Import überschreibt sie nicht.</li>
        <li>Eine geprüfte Pegelzuordnung ist eine Zeile in <code>ww_section_gauge</code> mit <code>herkunft = manual</code>. Automatische Vorschläge sind ungeprüft.</li>
        <li>Jede Strecke verlinkt ihre Beschreibung. Rivermap-Abschnitte öffnen Rivermap, OpenStreetMap-Abschnitte die OSM-Linie. Wo der Name eindeutig zusammenpasst, kommt zusätzlich der Führer des Linzer Faltboot Clubs dazu, die frühere kajak.at-Datenbank, mit Text, Fotos und Video auf deren Seite. Wikipedia oder eine Webseite kommen dazu, wenn sie in den offenen Daten stehen. Der Text und die Bilder bleiben dort, sie werden hier nicht kopiert. Weitere Links kann man in <code>ww_section_overrides.external_url</code> eintragen.</li>
      </ul>

      <h2 className="mt-8 font-display text-2xl">Hinweis</h2>
      <p className="mt-2 text-sm leading-relaxed">
        Schwierigkeitsgrade, Wasserstände, Abflüsse und Koordinaten sind unverbindlich und ohne Gewähr. Sie ersetzen weder die Einschätzung vor Ort noch eine aktuelle Auskunft. Die Ampel niedrig, passend oder hoch vergleicht nur den Messwert mit der Rivermap-Eichung, und nur wenn die Einheit zusammenpasst. Das ist keine Befahrungsfreigabe. Wildwasser ist gefährlich.
      </p>
      <p className="mt-6 text-sm">
        <Link href="/" className="text-[#1f4e5f] underline">
          Zurück zur Übersicht
        </Link>
      </p>
    </main>
  );
}
