"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { airKm, formatKm, formatZahl, formatZeit } from "@/lib/geo";
import { overlapsGrade } from "@/lib/grade";
import { lage } from "@/lib/level";
import { tendenzZeichen } from "@/lib/tendenz";
import type { Fahrzeit, PegelLage, PegelReading, PegelSnapshot, Poi, Section, Startpunkt } from "@/lib/types";

const SectionMap = dynamic(() => import("./section-map").then((mod) => mod.SectionMap), {
  ssr: false,
  loading: () => <div className="h-[320px] animate-pulse rounded-xl bg-stone-200 lg:h-[560px]" />,
});

const STORAGE = "wildwasser-start";
const LAND: Record<string, string> = {
  alle: "alle Länder",
  AT: "Österreich",
  DE: "Deutschland",
  CH: "Schweiz",
  IT: "Italien",
  FR: "Frankreich",
  SI: "Slowenien",
  CZ: "Tschechien",
  SK: "Slowakei",
  HU: "Ungarn",
  HR: "Kroatien",
  PL: "Polen",
  NO: "Norwegen",
  ES: "Spanien",
  GB: "Vereinigtes Königreich",
  GR: "Griechenland",
  TR: "Türkei",
  NL: "Niederlande",
  BE: "Belgien",
  LU: "Luxemburg",
  BA: "Bosnien und Herzegowina",
  ME: "Montenegro",
  AL: "Albanien",
  BG: "Bulgarien",
  RO: "Rumänien",
  RS: "Serbien",
  PT: "Portugal",
  DK: "Dänemark",
  UA: "Ukraine",
  GE: "Georgien",
  NZ: "Neuseeland",
  US: "Vereinigte Staaten",
  CR: "Costa Rica",
  EC: "Ecuador",
  DO: "Dominikanische Republik",
  IN: "Indien",
  KG: "Kirgisistan",
};
const ART: Record<string, string> = {
  section: "Abschnitt",
  playspot: "Spielstelle",
  slalom: "Slalom",
  drop: "Gefälle",
  other: "sonst",
};
const LAGE: Record<PegelLage, string> = { niedrig: "niedrig", passend: "passend", hoch: "hoch" };
const LAGE_CLASS: Record<PegelLage, string> = {
  niedrig: "bg-sky-800 text-white",
  passend: "bg-emerald-700 text-white",
  hoch: "bg-red-700 text-white",
};
const STUFEN = [
  [1, "I"],
  [2, "II"],
  [3, "III"],
  [4, "IV"],
  [5, "V"],
  [6, "VI"],
] as const;

type SortKey = "fluss" | "name" | "land" | "ww" | "entfernung" | "fahrzeit" | "pegel";

function readingFor(section: Section, readings: Record<string, PegelReading>): PegelReading | null {
  if (!section.gauge) return null;
  const primary = readings[`${section.gauge.quelle}:${section.gauge.id}`];
  const sibling = Object.values(readings).find((item) => item.id === section.gauge?.id);
  if (!primary && !sibling) return null;
  const base = primary ?? sibling!;
  return {
    ...base,
    wasserstandCm: primary?.wasserstandCm ?? sibling?.wasserstandCm ?? null,
    abflussM3s: primary?.abflussM3s ?? sibling?.abflussM3s ?? null,
    tendenz: primary?.tendenz ?? sibling?.tendenz ?? null,
    gemessenUm: primary?.gemessenUm ?? sibling?.gemessenUm ?? null,
  };
}

function pegelWert(section: Section, reading: PegelReading | null): { value: number | null; unit: "cm" | "m3s" | null } {
  if (!section.gauge || !reading) return { value: null, unit: null };
  if (section.gauge.parameter === "W" && reading.wasserstandCm != null) return { value: reading.wasserstandCm, unit: "cm" };
  if (section.gauge.parameter === "Q" && reading.abflussM3s != null) return { value: reading.abflussM3s, unit: "m3s" };
  if (reading.wasserstandCm != null) return { value: reading.wasserstandCm, unit: "cm" };
  if (reading.abflussM3s != null) return { value: reading.abflussM3s, unit: "m3s" };
  return { value: null, unit: null };
}

function einheitText(unit: "cm" | "m3s" | null) {
  if (unit === "cm") return "cm";
  if (unit === "m3s") return "m³/s";
  return "";
}

export function Explorer({ sections }: { sections: Section[] }) {
  const [suche, setSuche] = useState("");
  const [fluss, setFluss] = useState("");
  const [land, setLand] = useState("alle");
  const [von, setVon] = useState("");
  const [bis, setBis] = useState("");
  const [maxKm, setMaxKm] = useState("alle");
  const [nurAbschnitt, setNurAbschnitt] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("fluss");
  const [sortDir, setSortDir] = useState<"auf" | "ab">("auf");
  const [start, setStart] = useState<Startpunkt | null>(null);
  const [ort, setOrt] = useState("");
  const [treffer, setTreffer] = useState<Startpunkt[]>([]);
  const [ortHinweis, setOrtHinweis] = useState<string | null>(null);
  const [karte, setKarte] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PegelSnapshot | null>(null);
  const [pegelStatus, setPegelStatus] = useState<"laden" | "ok" | "fehler">("laden");
  const [fahrzeiten, setFahrzeiten] = useState<Record<string, Fahrzeit>>({});
  const [fahrHinweis, setFahrHinweis] = useState<string | null>(null);
  const [fahrLaden, setFahrLaden] = useState(false);
  const [path, setPath] = useState<[number, number][] | null>(null);
  const [pois, setPois] = useState<Poi[]>([]);

  useEffect(() => {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Startpunkt;
      if (typeof parsed?.lat === "number" && typeof parsed?.lon === "number" && parsed.label) setStart(parsed);
    } catch {
      /* ignore broken local storage */
    }
  }, []);

  useEffect(() => {
    let gone = false;
    fetch("/api/pegel")
      .then((response) => response.json() as Promise<PegelSnapshot>)
      .then((data) => {
        if (gone) return;
        setSnapshot(data);
        setPegelStatus(Object.keys(data.readings ?? {}).length === 0 && data.hinweis ? "fehler" : "ok");
      })
      .catch(() => {
        if (!gone) setPegelStatus("fehler");
      });
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => {
    const query = ort.trim();
    if (query.length < 3) {
      setTreffer([]);
      return;
    }
    const timer = setTimeout(() => {
      fetch(`/api/geocode?q=${encodeURIComponent(query)}`)
        .then((response) => response.json() as Promise<{ hits: Startpunkt[]; hinweis?: string }>)
        .then((data) => {
          setTreffer(data.hits ?? []);
          setOrtHinweis(data.hinweis ?? null);
        })
        .catch(() => setOrtHinweis("Suche gerade nicht erreichbar."));
    }, 400);
    return () => clearTimeout(timer);
  }, [ort]);

  useEffect(() => {
    if (!gewaehlt) {
      setPath(null);
      setPois([]);
      return;
    }
    const section = sections.find((item) => item.id === gewaehlt);
    let gone = false;
    fetch(`/api/paths?id=${encodeURIComponent(gewaehlt)}`)
      .then((response) => response.json() as Promise<{ path: [number, number][] | null }>)
      .then((data) => {
        if (!gone) setPath(data.path);
      })
      .catch(() => {
        if (!gone) setPath(null);
      });
    if (section) {
      fetch(`/api/pois?lat=${section.putInLat}&lon=${section.putInLng}`)
        .then((response) => response.json() as Promise<{ pois: Poi[] }>)
        .then((data) => {
          if (!gone) setPois(data.pois ?? []);
        })
        .catch(() => {
          if (!gone) setPois([]);
        });
    }
    return () => {
      gone = true;
    };
  }, [gewaehlt, sections]);

  const readings = useMemo(() => snapshot?.readings ?? {}, [snapshot]);

  const sichtbar = useMemo(() => {
    const query = suche.trim().toLocaleLowerCase("de");
    const river = fluss.trim().toLocaleLowerCase("de");
    const filterMin = von ? Number(von) : null;
    const filterMax = bis ? Number(bis) : null;
    const liste = sections.filter((section) => {
      if (land !== "alle" && section.country !== land) return false;
      if (nurAbschnitt && section.kind !== "section") return false;
      if (!overlapsGrade(section.gradeMin, section.gradeMax, filterMin, filterMax)) return false;
      if (river && !section.river.toLocaleLowerCase("de").includes(river)) return false;
      if (start && maxKm !== "alle") {
        const km = airKm(start.lat, start.lon, section.putInLat, section.putInLng);
        if (km > Number(maxKm)) return false;
      }
      if (!query) return true;
      return `${section.name} ${section.river} ${section.grade}`.toLocaleLowerCase("de").includes(query);
    });
    const factor = sortDir === "auf" ? 1 : -1;
    const value = (section: Section): number | string | null => {
      if (sortKey === "fluss") return section.river;
      if (sortKey === "name") return section.name;
      if (sortKey === "land") return section.country;
      if (sortKey === "ww") return section.gradeMin ?? 99;
      if (sortKey === "entfernung") {
        return start ? airKm(start.lat, start.lon, section.putInLat, section.putInLng) : null;
      }
      if (sortKey === "fahrzeit") return fahrzeiten[section.id]?.minuten ?? null;
      return pegelWert(section, readingFor(section, readings)).value;
    };
    return liste.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      if (left == null && right == null) return a.river.localeCompare(b.river, "de");
      if (left == null) return 1;
      if (right == null) return -1;
      if (typeof left === "number" && typeof right === "number") return (left - right) * factor;
      return String(left).localeCompare(String(right), "de") * factor;
    });
  }, [sections, suche, fluss, land, von, bis, maxKm, nurAbschnitt, sortKey, sortDir, start, fahrzeiten, readings]);

  function sortieren(key: SortKey) {
    if (sortKey === key) setSortDir((dir) => (dir === "auf" ? "ab" : "auf"));
    else {
      setSortKey(key);
      setSortDir("auf");
    }
  }

  function waehleStart(point: Startpunkt) {
    setStart(point);
    localStorage.setItem(STORAGE, JSON.stringify(point));
    setOrt("");
    setTreffer([]);
    setSortKey("entfernung");
    setSortDir("auf");
    setFahrzeiten({});
  }

  function standort() {
    if (!navigator.geolocation) {
      setOrtHinweis("Dieser Browser liefert keinen Standort.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => waehleStart({ label: "Mein Standort", lat: position.coords.latitude, lon: position.coords.longitude }),
      () => setOrtHinweis("Standort nicht verfügbar."),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }

  async function fahrzeitHolen() {
    if (!start) return;
    setFahrLaden(true);
    setFahrHinweis(null);
    try {
      const response = await fetch("/api/fahrzeit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: start.lat, lon: start.lon, ids: sichtbar.map((section) => section.id) }),
      });
      const data = (await response.json()) as { fahrzeiten: Record<string, Fahrzeit>; hinweis: string | null };
      setFahrzeiten((prev) => ({ ...prev, ...data.fahrzeiten }));
      setFahrHinweis(data.hinweis);
      setSortKey("fahrzeit");
      setSortDir("auf");
    } catch {
      setFahrHinweis("Fahrzeit gerade nicht erreichbar.");
    } finally {
      setFahrLaden(false);
    }
  }

  const selected = sections.find((section) => section.id === gewaehlt) ?? null;
  const kartenStrecken = sichtbar.slice(0, 400);

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-[#f7f4ee]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-3 px-4 py-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#1f4e5f]">Wildwasser</p>
            <h1 className="font-display text-3xl text-stone-900 sm:text-4xl">Strecken</h1>
            <p className="mt-1 max-w-2xl text-sm text-stone-600">
              Abschnitte aus Rivermap und OpenStreetMap, dazu alle Führer des Linzer Faltboot Clubs (früher kajak.at). Schwierigkeit, Entfernung ab einem freien Startpunkt, Pegel als Orientierung.
            </p>
          </div>
          <Link href="/daten" className="text-sm font-medium text-[#1f4e5f] underline-offset-2 hover:underline">
            Offene Daten
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-4 px-4 py-4">
        <section className="rounded-xl border border-stone-200 bg-white p-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="flex-1 text-sm">
              <span className="mb-1 block text-stone-600">Startpunkt, Adresse oder Ort</span>
              <input
                value={ort}
                onChange={(event) => setOrt(event.target.value)}
                placeholder="z. B. Innsbruck oder 5020 Salzburg"
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </label>
            <button type="button" onClick={standort} className="self-end rounded-lg bg-[#1f4e5f] px-3 py-2 text-sm text-white">
              Mein Standort
            </button>
            <button
              type="button"
              onClick={fahrzeitHolen}
              disabled={!start || fahrLaden}
              className="self-end rounded-lg border border-[#1f4e5f] px-3 py-2 text-sm text-[#1f4e5f] disabled:opacity-40"
            >
              {fahrLaden ? "Fahrzeit…" : "Fahrzeit"}
            </button>
          </div>
          {treffer.length > 0 ? (
            <ul className="mt-2 divide-y divide-stone-100 rounded-lg border border-stone-200">
              {treffer.map((hit) => (
                <li key={`${hit.lat},${hit.lon}`}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-stone-50" onClick={() => waehleStart(hit)}>
                    {hit.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-xs text-stone-600">
            {start ? `Start: ${start.label}` : "Noch kein Startpunkt. Die Luftlinie und die Fahrzeit brauchen einen."}
            {ortHinweis ? ` ${ortHinweis}` : ""}
            {fahrHinweis ? ` ${fahrHinweis}` : ""}
          </p>
        </section>

        <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">Land</span>
            <select value={land} onChange={(event) => setLand(event.target.value)} className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2">
              <option value="alle">alle Länder</option>
              {[...new Set(sections.map((section) => section.country))]
                .sort((a, b) => (LAND[a] ?? a).localeCompare(LAND[b] ?? b, "de"))
                .map((code) => (
                  <option key={code} value={code}>
                    {LAND[code] ?? code}
                  </option>
                ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">WW von</span>
            <select value={von} onChange={(event) => setVon(event.target.value)} className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2">
              <option value="">alle</option>
              {STUFEN.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">WW bis</span>
            <select value={bis} onChange={(event) => setBis(event.target.value)} className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2">
              <option value="">alle</option>
              {STUFEN.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">Fluss</span>
            <input value={fluss} onChange={(event) => setFluss(event.target.value)} className="w-full rounded-lg border border-stone-300 px-2 py-2" placeholder="z. B. Enns" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">Entfernung</span>
            <select value={maxKm} onChange={(event) => setMaxKm(event.target.value)} disabled={!start} className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2 disabled:opacity-50">
              <option value="alle">alle</option>
              {[25, 50, 100, 150, 250].map((km) => (
                <option key={km} value={km}>
                  bis {km} km
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">Suche</span>
            <input value={suche} onChange={(event) => setSuche(event.target.value)} className="w-full rounded-lg border border-stone-300 px-2 py-2" placeholder="Abschnitt" />
          </label>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
          <p>
            {sichtbar.length} Strecken
            {pegelStatus === "laden" ? " · Pegel werden geladen" : ""}
            {pegelStatus === "fehler" ? " · Pegel gerade nicht erreichbar" : ""}
            {snapshot?.hinweis ? ` · ${snapshot.hinweis}` : ""}
          </p>
          <div className="flex gap-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={nurAbschnitt} onChange={(event) => setNurAbschnitt(event.target.checked)} />
              nur Abschnitte
            </label>
            <button type="button" className="rounded-lg border border-stone-300 px-3 py-1 lg:hidden" onClick={() => setKarte((value) => !value)}>
              {karte ? "Liste" : "Karte"}
            </button>
          </div>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-5">
          <div className={`${karte ? "block" : "hidden"} lg:col-span-2 lg:block`}>
            <SectionMap sections={kartenStrecken} selected={selected} start={start} path={path} pois={pois} onSelect={setGewaehlt} />
            {sichtbar.length > kartenStrecken.length ? (
              <p className="mt-1 text-xs text-stone-500">Die Karte zeigt {kartenStrecken.length} von {sichtbar.length}. Filter grenzen sie ein.</p>
            ) : null}
          </div>
          <div className={`${karte ? "hidden" : "block"} lg:col-span-3 lg:block`}>
            <div className="hidden overflow-x-auto rounded-xl border border-stone-200 bg-white md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-stone-200 text-stone-600">
                  <tr>
                    <Kopf label="Fluss" active={sortKey === "fluss"} dir={sortDir} onClick={() => sortieren("fluss")} />
                    <Kopf label="Abschnitt" active={sortKey === "name"} dir={sortDir} onClick={() => sortieren("name")} />
                    <Kopf label="Land" active={sortKey === "land"} dir={sortDir} onClick={() => sortieren("land")} />
                    <Kopf label="WW" active={sortKey === "ww"} dir={sortDir} onClick={() => sortieren("ww")} />
                    <Kopf label="Entfernung" active={sortKey === "entfernung"} dir={sortDir} onClick={() => sortieren("entfernung")} />
                    <Kopf label="Fahrzeit" active={sortKey === "fahrzeit"} dir={sortDir} onClick={() => sortieren("fahrzeit")} />
                    <Kopf label="Pegel" active={sortKey === "pegel"} dir={sortDir} onClick={() => sortieren("pegel")} />
                  </tr>
                </thead>
                <tbody>
                  {sichtbar.map((section) => {
                    const reading = readingFor(section, readings);
                    const wert = pegelWert(section, reading);
                    const stufe = section.gauge && wert.unit === section.gauge.einheit ? lage(wert.value, section.gauge.einheit, section) : null;
                    const km = start ? airKm(start.lat, start.lon, section.putInLat, section.putInLng) : null;
                    return (
                      <tr
                        key={section.id}
                        className={`cursor-pointer border-b border-stone-100 ${section.id === gewaehlt ? "bg-stone-100" : "hover:bg-stone-50"}`}
                        onClick={() => setGewaehlt(section.id)}
                      >
                        <td className="px-2 py-2 font-medium">{section.river}</td>
                        <td className="px-2 py-2">
                          <div>{section.name}</div>
                          <Beschreibungen section={section} />
                        </td>
                        <td className="px-2 py-2">{section.country}</td>
                        <td className="px-2 py-2">{section.grade || "–"}</td>
                        <td className="px-2 py-2">{formatKm(km)}</td>
                        <td className="px-2 py-2">{fahrzeiten[section.id]?.minuten != null ? `${fahrzeiten[section.id].minuten} min` : "—"}</td>
                        <td className="px-2 py-2">
                          {wert.value == null ? (
                            section.gauge ? "kein Wert" : "—"
                          ) : (
                            <span>
                              {formatZahl(wert.value, wert.unit === "m3s" ? 1 : 0)} {einheitText(wert.unit)} {tendenzZeichen(reading?.tendenz ?? null)}
                              {stufe ? <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${LAGE_CLASS[stufe]}`}>{LAGE[stufe]}</span> : null}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 md:hidden">
              {sichtbar.map((section) => {
                const reading = readingFor(section, readings);
                const wert = pegelWert(section, reading);
                const stufe = section.gauge && wert.unit === section.gauge.einheit ? lage(wert.value, section.gauge.einheit, section) : null;
                const km = start ? airKm(start.lat, start.lon, section.putInLat, section.putInLng) : null;
                return (
                  <li key={section.id}>
                    <button type="button" onClick={() => setGewaehlt(section.id)} className="w-full rounded-xl border border-stone-200 bg-white p-3 text-left">
                      <span className="flex items-start justify-between gap-2">
                        <span>
                          <span className="block font-medium">{section.river}</span>
                          <span className="text-sm text-stone-600">{section.name}</span>
                        </span>
                        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">WW {section.grade || "–"}</span>
                      </span>
                      <span className="mt-2 flex flex-wrap gap-2 text-xs text-stone-600">
                        <span>{section.country}</span>
                        <span>{formatKm(km)}</span>
                        {fahrzeiten[section.id]?.minuten != null ? <span>{fahrzeiten[section.id].minuten} min</span> : null}
                        {wert.value != null ? (
                          <span>
                            {formatZahl(wert.value, wert.unit === "m3s" ? 1 : 0)} {einheitText(wert.unit)}
                          </span>
                        ) : null}
                        {stufe ? <span className={`rounded-full px-2 py-0.5 ${LAGE_CLASS[stufe]}`}>{LAGE[stufe]}</span> : null}
                      </span>
                      <Beschreibungen section={section} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {sichtbar.length === 0 ? <p className="p-4 text-sm text-stone-600">Keine Strecke für diese Filter.</p> : null}
          </div>
        </div>

        {selected ? <Detail section={selected} reading={readingFor(selected, readings)} start={start} fahrzeit={fahrzeiten[selected.id]} /> : null}

        <footer className="border-t border-stone-200 pt-4 text-xs leading-relaxed text-stone-600">
          <p>Daten: Rivermap, Riverzone, J. Riddell – ODbL; © OpenStreetMap contributors.</p>
          <p className="mt-1">
            Schwierigkeitsgrade, Pegel und Koordinaten sind unverbindlich. Die Anzeige ist keine Befahrungsfreigabe. Pegelvorschläge ohne Häkchen „geprüft“ sind automatisch und können danebenliegen.
          </p>
        </footer>
      </div>
    </div>
  );
}

function Kopf({ label, active, dir, onClick }: { label: string; active: boolean; dir: "auf" | "ab"; onClick: () => void }) {
  return (
    <th className="px-2 py-2 font-medium">
      <button type="button" onClick={onClick} className="inline-flex items-center gap-1">
        {label}
        {active ? <span aria-hidden>{dir === "auf" ? "↑" : "↓"}</span> : null}
      </button>
    </th>
  );
}

function Detail({
  section,
  reading,
  start,
  fahrzeit,
}: {
  section: Section;
  reading: PegelReading | null;
  start: Startpunkt | null;
  fahrzeit: Fahrzeit | undefined;
}) {
  const wert = pegelWert(section, reading);
  const stufe = section.gauge && wert.unit === section.gauge.einheit ? lage(wert.value, section.gauge.einheit, section) : null;
  const km = start ? airKm(start.lat, start.lon, section.putInLat, section.putInLng) : null;
  const kaliber = [
    section.calLw != null ? `NW ${formatZahl(section.calLw, section.calUnit === "m3s" ? 1 : 0)}` : null,
    section.calMw != null ? `MW ${formatZahl(section.calMw, section.calUnit === "m3s" ? 1 : 0)}` : null,
    section.calMwMin != null || section.calMwMax != null
      ? `MW ${section.calMwMin ?? "–"}–${section.calMwMax ?? "–"}`
      : null,
    section.calHw != null ? `HW ${formatZahl(section.calHw, section.calUnit === "m3s" ? 1 : 0)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="rounded-xl border border-stone-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-stone-500">{LAND[section.country] ?? section.country} · {ART[section.kind] ?? section.kind}</p>
      <h2 className="font-display text-2xl">
        {section.river}
        <span className="text-stone-500"> · {section.name}</span>
      </h2>
      <p className="mt-1 text-sm">WW {section.grade || "ohne Angabe"}{section.spotGrades ? ` · Stellen ${section.spotGrades}` : ""}</p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-stone-500">Einstieg</dt>
          <dd>
            {formatZahl(section.putInLat, 5)}, {formatZahl(section.putInLng, 5)}
          </dd>
        </div>
        <div>
          <dt className="text-stone-500">Ausstieg</dt>
          <dd>
            {section.takeOutLat == null
              ? "nicht angegeben"
              : `${formatZahl(section.takeOutLat, 5)}, ${formatZahl(section.takeOutLng, 5)}`}
          </dd>
        </div>
        <div>
          <dt className="text-stone-500">Luftlinie</dt>
          <dd>{formatKm(km)}{fahrzeit?.minuten != null ? ` · ${fahrzeit.minuten} min, ${formatKm(fahrzeit.km)} Fahrweg` : ""}</dd>
        </div>
        <div>
          <dt className="text-stone-500">Quelle</dt>
          <dd>{section.source === "rivermap" ? "Rivermap" : section.source === "lfc" ? "LFC, früher kajak.at" : "OpenStreetMap"}</dd>
        </div>
      </dl>
      <div className="mt-3 rounded-lg bg-stone-50 p-3 text-sm">
        {section.gauge ? (
          <>
            <p>
              Pegel {section.gauge.name}
              {section.gauge.river ? ` an der ${section.gauge.river}` : ""}
              {section.gauge.distanzKm != null ? `, ${formatKm(section.gauge.distanzKm)} von der Strecke` : ""}.
              {section.gauge.verified ? " Geprüft." : " Vorschlag, ungeprüft."}
            </p>
            <p className="mt-1">
              {wert.value == null
                ? "Gerade kein Messwert."
                : `${formatZahl(wert.value, wert.unit === "m3s" ? 2 : 0)} ${einheitText(wert.unit)} ${tendenzZeichen(reading?.tendenz ?? null)}`}
              {reading?.gemessenUm ? ` · ${formatZeit(reading.gemessenUm)}` : ""}
              {stufe ? <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${LAGE_CLASS[stufe]}`}>{LAGE[stufe]}</span> : null}
            </p>
            {section.gauge.einheit !== section.calUnit && section.calUnit ? (
              <p className="mt-1 text-stone-600">Die Eichung und der Messwert haben verschiedene Einheiten. Deshalb keine Einordnung niedrig/passend/hoch.</p>
            ) : null}
            {kaliber ? (
              <p className="mt-1 text-stone-600">
                Eichung Rivermap: {kaliber} {einheitText(section.calUnit)}
                {section.calIndirect ? " · indirekt" : ""}
              </p>
            ) : null}
            <p className="mt-1 text-xs text-stone-500">Zuordnung über Flussname und Entfernung, nicht über die interne Rivermap-Station.</p>
          </>
        ) : (
          <p>
            Kein Pegel zugeordnet.
            {section.stationUuid ? " Rivermap nennt eine Station, die hier nicht aufgelöst ist." : ""}
            {kaliber ? ` Eichung: ${kaliber} ${einheitText(section.calUnit)}.` : ""}
          </p>
        )}
      </div>
      <Beschreibungen section={section} ausführlich />
    </article>
  );
}

function Beschreibungen({ section, ausführlich = false }: { section: Section; ausführlich?: boolean }) {
  const links = section.links ?? [];
  const notes = section.notes ?? [];
  const extra =
    section.externalUrl && !links.some((link) => link.href === section.externalUrl)
      ? [{ label: "Extern", href: section.externalUrl }]
      : [];
  const alle = [...links, ...extra];
  if (alle.length === 0 && notes.length === 0) return null;
  return (
    <div className={ausführlich ? "mt-3 text-sm" : "mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs"}>
      {ausführlich && notes.length > 0 ? (
        <div className="mb-2 space-y-1 text-stone-700">
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      ) : null}
      {alle.length > 0 ? (
        <p className={ausführlich ? "flex flex-wrap gap-x-3 gap-y-1" : "contents"}>
          {ausführlich ? <span className="text-stone-500">Beschreibungen:</span> : null}
          {alle.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noreferrer"
              className="text-[#1f4e5f] underline"
              onClick={(event) => event.stopPropagation()}
            >
              {link.label}
            </a>
          ))}
        </p>
      ) : null}
    </div>
  );
}
