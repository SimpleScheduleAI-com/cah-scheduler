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
