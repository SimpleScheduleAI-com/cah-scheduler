/**
 * A nurse cannot work before she is employed (1.35.1): the one definition, read
 * by the hard-rule gate (`hardRuleBlocks`), the contract target and the checks
 * for places nobody took.
 *
 * "Not yet hired" is said only of a nurse whose hire date is still ahead of
 * today at the hospital (1.36.0). A hire date of today or before blocks
 * nothing: she is at work, and the date may be the day she was typed in or
 * imported. Without a hire date nothing is known and nothing is blocked.
 */
import { formatDateAs } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";

let known = { minute: NaN, today: "" };
/** Today at the hospital, asked of the clock once a minute: the generator asks for every nurse and shift. */
function todayNow(): string {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== known.minute) known = { minute, today: hospitalToday() };
  return known.today;
}

export const notYetHired = (
  person: { hireDate?: string | null },
  date: string,
  today?: string,
): boolean =>
  !!person.hireDate &&
  date < person.hireDate &&
  person.hireDate > (today ?? todayNow());

/** "starts Mon, Feb 1" */
export const startsOn = (hireDate: string): string =>
  `starts ${formatDateAs(hireDate, "EEE, MMM d")}`;
