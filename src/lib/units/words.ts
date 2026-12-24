/** Plain words for a unit's stored settings on the Units page (1.38.0). */
const CALLOUT_ORDER: Record<string, string> = {
  float: "float pool",
  per_diem: "PRN staff",
  overtime: "own staff on overtime",
  agency: "agency",
};

const LOW_CENSUS_ORDER: Record<string, string> = {
  voluntary: "volunteers",
  overtime: "staff on overtime",
  per_diem: "PRN staff",
  full_time: "full-time staff",
};

/** "Float pool, then PRN staff, then agency"; a code without words is shown without its underscore. */
function inTurn(codes: string[], words: Record<string, string>): string {
  const line = codes
    .map((c) => words[c] ?? c.replaceAll("_", " "))
    .join(", then ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export const calloutOrderWords = (codes: string[]) =>
  inTurn(codes, CALLOUT_ORDER);
export const lowCensusOrderWords = (codes: string[]) =>
  inTurn(codes, LOW_CENSUS_ORDER);

/** "1 patient", "3 – 5 patients": one number when a band holds one. */
export function patientsText(min: number, max: number): string {
  if (min !== max) return `${min} – ${max} patients`;
  return `${min} ${min === 1 ? "patient" : "patients"}`;
}
