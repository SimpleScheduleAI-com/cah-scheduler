import { formatDateAs } from "@/lib/date/display";

/**
 * The example in the name field of a new schedule: the unit and the months of
 * the chosen dates ("ICU Feb/Mar 2027"), or the month after `today` when no
 * date is chosen yet. `unit` is null when none, or all, are selected.
 */
export function exampleScheduleName(
  unit: string | null,
  startDate: string,
  endDate: string,
  today: string,
): string {
  const [year, month] = today.split("-").map(Number);
  const coming =
    month === 12
      ? `${year + 1}-01-01`
      : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const first = startDate || coming;
  const last = startDate && endDate ? endDate : first;
  const end = formatDateAs(last, "MMM yyyy");
  const months =
    first.slice(0, 7) === last.slice(0, 7)
      ? end
      : `${formatDateAs(first, first.slice(0, 4) === last.slice(0, 4) ? "MMM" : "MMM yyyy")}/${end}`;
  return unit ? `${unit} ${months}` : months;
}
