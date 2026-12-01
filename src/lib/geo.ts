export function airKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radius = 6371;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dphi = ((lat2 - lat1) * Math.PI) / 180;
  const dlmb = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dlmb / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatKm(km: number | null | undefined): string {
  if (km == null || Number.isNaN(km)) return "—";
  if (km < 10) return `${new Intl.NumberFormat("de-AT", { maximumFractionDigits: 1 }).format(km)} km`;
  return `${new Intl.NumberFormat("de-AT", { maximumFractionDigits: 0 }).format(km)} km`;
}

export function formatZahl(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("de-AT", { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}

export function formatZeit(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("de-AT", {
    timeZone: "Europe/Vienna",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function originKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}
