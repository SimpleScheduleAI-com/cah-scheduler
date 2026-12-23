/**
 * The change-log words for a filled vacancy. `source` is the group the
 * candidate came from ("overtime" means regular staff taking an extra shift),
 * never a fact about her hours: those are said separately, as the overtime hours
 * the fill adds to her week (`overtimeHoursInWeek`, after minus before). Not from
 * the new shift's own mark: overtime is marked on the LAST shifts of a week, so a
 * fill on a Friday can put the mark on her Sunday.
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
  addedOvertimeHours: number,
): string {
  const from = (source && WHERE_FROM[source]) || "";
  const hours = Math.round(addedOvertimeHours * 10) / 10;
  const overtime =
    hours > 0
      ? `${hours} ${hours === 1 ? "hour" : "hours"} of overtime that week`
      : "no overtime";
  return `${name} assigned${from} (${overtime})`;
}
