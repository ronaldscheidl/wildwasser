# Wildwasser

Streckenverzeichnis für Wildwasser in Österreich, Deutschland, der Schweiz, Italien und Frankreich. Am Laptop eine filter- und sortierbare Tabelle mit Karte, am Handy eine installierbare Seite. Startpunkt frei wählbar (Adresse oder eigener Standort), dazu die Luftlinie und auf Wunsch die Fahrzeit. Für österreichische Strecken ein Live-Pegel, wenn einer am selben Fluss in der Nähe liegt.

Die App ist ein eigenes Projekt. Sie benutzt die bestehende Supabase-Datenbank (Kraftbuch, `jzsbjlhueqfeocwqqksk`), weil ein weiteres Gratis-Projekt nicht mehr möglich ist. Die Tabellen heißen `ww_*`.

## Lokal starten

```bash
npm install
npm run dev
```

Die Seite liegt auf [http://127.0.0.1:4328](http://127.0.0.1:4328).

Ohne Supabase-Schlüssel kommen die Strecken aus `data/sections.json`. Die Pegel kommen direkt von den öffentlichen Schnittstellen. Vorlage für die Schlüssel: `.env.example`.

## Daten

Import, jederzeit wiederholbar:

```bash
python3 scripts/fetch_osm.py
python3 scripts/import_sections.py
```

`--offline` verwendet nur die Dateien unter `data/source`. Jede Zeile behält `source` und `source_id`.

- Rivermap RCSD ODbL Extract und der Pfadexport, Länder AT, DE, CH, IT, FR.
- OpenStreetMap ergänzt Strecken mit `whitewater:section_grade`, die nicht schon in Rivermap liegen (gleicher Flussname und nahe Geometrie gelten als Duplikat), dazu Gefahren, Wehre und Umtragen.
- Pegel Österreich: Pegel aktuell des Bundes (eHYD-Nummern über LFRZ, Hydrodienst der Länder), MapList.json aus Niederösterreich, ZRXP aus Oberösterreich.
- Die Rivermap-Station bleibt eine interne UUID. Der Import schlägt den nächsten Pegel am selben Fluss vor und markiert ihn als ungeprüft (`ww_section_gauge.herkunft = auto`).
- Fahrzeit: öffentlicher OSRM-Dienst, gedrosselt und zwischengespeichert. Nominatim sucht die Adresse.

Nicht verwendet, weil die Rechte nicht frei sind: LFC, 4-paddlers, eauxvives, kajaktour, RiverApp, American Whitewater. Ein Link auf eine Beschreibung steht nur in `ww_section_overrides.external_url`, und nur wenn ihn jemand einträgt.

## Pegelverlauf

Vercel-Cron (`/api/cron/refresh`) läuft im Hobby-Tarif einmal täglich um 04:00 UTC. Mit `SUPABASE_SERVICE_ROLE_KEY` schreibt der Job nach `ww_pegel_messungen`.

Häufiger misst Supabase: `pg_cron` ruft alle 15 Minuten die Edge Function `ww-pegel` auf.

Die Seite holt live nach, sobald der gespeicherte Stand älter als 30 Minuten ist.

## Was noch von Hand einzutragen ist

In Vercel, bei den Environment Variables des Projekts `wildwasser`:

- `NEXT_PUBLIC_SUPABASE_URL` = `https://jzsbjlhueqfeocwqqksk.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` = der Publishable- oder Anon-Key dieses Supabase-Projekts
- `SUPABASE_SERVICE_ROLE_KEY` = der service_role-Key, nur damit Verlauf und Fahrzeit-Cache gespeichert werden
- `CRON_SECRET` = optional, ein selbst gewähltes Geheimnis für den Cron-Aufruf

Den service_role-Key nicht ins Frontend und nicht ins Git legen.

Korrekturen an einzelnen Strecken: Zeile in `ww_section_overrides`. Eine geprüfte Pegelzuordnung: `ww_section_gauge` mit `herkunft = manual` und `verified = true`. Beides übersteht den nächsten Import.

Schwierigkeitsgrade, Pegel und Koordinaten sind unverbindlich.
