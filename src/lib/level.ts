import type { CalUnit, PegelLage, Section } from "./types";

export function lage(value: number | null, unit: CalUnit | null, section: Pick<Section, "calLw" | "calMw" | "calHw" | "calMwMin" | "calMwMax" | "calUnit">): PegelLage | null {
  if (value == null || unit == null || section.calUnit == null || unit !== section.calUnit) return null;
  const hasBound = section.calLw != null || section.calHw != null || section.calMwMin != null || section.calMwMax != null;
  if (!hasBound) return null;
  if (section.calHw != null && value >= section.calHw) return "hoch";
  if (section.calMwMax != null && value > section.calMwMax) return "hoch";
  if (section.calLw != null && value <= section.calLw) return "niedrig";
  if (section.calMwMin != null && value < section.calMwMin) return "niedrig";
  return "passend";
}
