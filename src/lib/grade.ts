const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };

export function parseGrade(raw: string | null | undefined): { grade: string; min: number | null; max: number | null } {
  const grade = (raw ?? "").trim();
  if (!grade) return { grade: "", min: null, max: null };
  const cleaned = grade.toUpperCase().replace(/[–—]/g, "-").replace(/[;/]/g, "-");
  const parts = cleaned
    .split("-")
    .map((part) => part.trim())
    .filter(Boolean);

  const one = (part: string): number | null => {
    const token = part.replace(/^WW\s*/, "").replace(/\+/g, "").trim();
    if (/^[1-6]$/.test(token)) return Number(token);
    const roman = token.match(/^(VI|IV|V|III|II|I)/);
    if (roman) return ROMAN[roman[1]];
    return null;
  };

  if (parts.length === 0) return { grade, min: null, max: null };
  if (parts.length === 1) {
    const value = one(parts[0]);
    return { grade, min: value, max: value };
  }
  const left = one(parts[0]);
  const right = one(parts[parts.length - 1]);
  if (left != null && right != null) return { grade, min: Math.min(left, right), max: Math.max(left, right) };
  const value = left ?? right;
  return { grade, min: value, max: value };
}

export function overlapsGrade(
  sectionMin: number | null,
  sectionMax: number | null,
  filterMin: number | null,
  filterMax: number | null,
): boolean {
  if (filterMin == null && filterMax == null) return true;
  if (sectionMin == null || sectionMax == null) return false;
  const low = filterMin ?? 1;
  const high = filterMax ?? 6;
  return sectionMax >= low && sectionMin <= high;
}
