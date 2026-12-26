/**
 * The notes at the top of the schedule page, "Worth a look before you publish"
 * (1.41.4): things a manager may want to know that are not a rule broken, a flag or
 * anything to fix. No count, gate or button reads them, and they are not printed.
 * Each is short and leads to the full sentence further down the page. A later note
 * is one more entry in `worthALook`.
 */
import type { PerDiemWeekends } from "@/lib/scenarios/per-diem-weekends";
import { perDiemWeekendsShort } from "@/lib/scenarios/variant-wording";

export interface WorthALook {
  /** The element on the schedule page that holds the full sentence. */
  id: string;
  text: string;
}

export const PER_DIEM_WEEKENDS_NOTE = "per-diem-weekends";

export function worthALook(facts: {
  perDiemWeekends: readonly PerDiemWeekends[];
}): WorthALook[] {
  const perDiem = perDiemWeekendsShort(facts.perDiemWeekends);
  return perDiem ? [{ id: PER_DIEM_WEEKENDS_NOTE, text: perDiem }] : [];
}
