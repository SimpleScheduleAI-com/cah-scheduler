/** How somebody is employed, as the Staff page says it. */
export const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: "Full Time",
  part_time: "Part Time",
  per_diem: "Per Diem",
  float: "Float",
  agency: "Agency",
};

/**
 * Display label for a stored role. Stored values stay "RN" | "LPN" | "CNA";
 * "LPN" is shown as "LVN" unless NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL is "LPN".
 * The env var is read at call time, not at module load.
 */
export function roleLabel(role: string): string {
  if (role === "LPN") {
    return process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL === "LPN"
      ? "LPN"
      : "LVN";
  }
  return role;
}
