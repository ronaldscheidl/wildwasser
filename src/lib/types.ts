export type CountryCode = "AT" | "DE" | "CH" | "IT" | "FR";
export type CalUnit = "cm" | "m3s";
export type PegelQuelle = "noe" | "ooe" | "bund";
export type PegelParameter = "W" | "Q";
export type Tendenz = "steigend" | "sinkend" | "gleich";
export type PegelLage = "niedrig" | "passend" | "hoch";

export type GaugeLink = {
  quelle: PegelQuelle;
  id: string;
  name: string;
  river: string;
  lat: number | null;
  lon: number | null;
  distanzKm: number | null;
  parameter: PegelParameter;
  einheit: CalUnit;
  verified: boolean;
  herkunft: "auto" | "manual";
  hydrodienst?: string;
};

export type SectionLink = {
  label: string;
  href: string;
};

export type Section = {
  id: string;
  source: "rivermap" | "osm";
  sourceId: string;
  country: CountryCode;
  river: string;
  name: string;
  kind: string;
  putInLat: number;
  putInLng: number;
  takeOutLat: number | null;
  takeOutLng: number | null;
  grade: string;
  gradeMin: number | null;
  gradeMax: number | null;
  spotGrades: string | null;
  stationUuid: string | null;
  calLw: number | null;
  calMw: number | null;
  calHw: number | null;
  calMwMin: number | null;
  calMwMax: number | null;
  calUnit: CalUnit | null;
  calIndirect: boolean;
  externalUrl: string | null;
  links: SectionLink[];
  notes: string[];
  gauge: GaugeLink | null;
};

export type Poi = {
  id: string;
  country: string;
  kind: "hazard" | "weir" | "portage";
  name: string;
  lat: number;
  lon: number;
};

export type Startpunkt = {
  label: string;
  lat: number;
  lon: number;
};

export type PegelReading = {
  quelle: PegelQuelle;
  id: string;
  name: string;
  wasserstandCm: number | null;
  abflussM3s: number | null;
  temperaturC: number | null;
  gemessenUm: string | null;
  tendenz: Tendenz | null;
  gesamtcode: number | null;
  quelleLabel: string;
};

export type PegelSnapshot = {
  geholtUm: string | null;
  ausDatenbank: boolean;
  hinweis: string | null;
  readings: Record<string, PegelReading>;
};

export type Fahrzeit = {
  minuten: number | null;
  km: number | null;
};
