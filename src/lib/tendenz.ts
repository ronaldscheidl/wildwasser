import type { Tendenz } from "./types";

export function tendenzAusCode(code: number | null): Tendenz | null {
  if (code == null || code < 100) return null;
  const digit = Math.floor(code / 10) % 10;
  if (digit === 1) return "steigend";
  if (digit === 2) return "sinkend";
  if (digit === 0 || digit === 3) return "gleich";
  return null;
}

export function tendenzZeichen(tendenz: Tendenz | null): string {
  if (tendenz === "steigend") return "↑";
  if (tendenz === "sinkend") return "↓";
  if (tendenz === "gleich") return "→";
  return "";
}
