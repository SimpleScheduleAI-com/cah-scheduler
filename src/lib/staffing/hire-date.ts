/**
 * A nurse cannot work before she is employed (1.35.1): the one definition, read
 * by the hard-rule gate (`hardRuleBlocks`), the contract target and the checks
 * for places nobody took. Without a hire date nothing is known and nothing is
 * blocked.
 */
import { formatDateAs } from "@/lib/date/display";

export const notYetHired = (
  person: { hireDate?: string | null },
  date: string,
): boolean => !!person.hireDate && date < person.hireDate;

/** "starts Mon, Feb 1" */
export const startsOn = (hireDate: string): string =>
  `starts ${formatDateAs(hireDate, "EEE, MMM d")}`;
