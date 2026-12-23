/**
 * The change-log words for a filled vacancy. `source` is the group the
 * candidate came from ("overtime" means regular staff taking an extra shift),
 * never a fact about her hours: whether the shift is overtime is said
 * separately, from the stored mark.
 */
const WHERE_FROM: Record<string, string> = {
  float: " from the float pool",
  per_diem: " as a PRN nurse",
  overtime: " as an extra shift",
  agency: " as an agency nurse",
};

export function assignedText(
  name: string,
  source: string | null | undefined,
  isOvertime: boolean,
): string {
  const from = (source && WHERE_FROM[source]) || "";
  return `${name} assigned${from} (${isOvertime ? "overtime" : "no overtime"})`;
}
