import {
  formatDayRange,
  formatDayYear,
  rangesInWords,
} from "@/lib/date/display";

/**
 * What the change log stores as codes, in words (1.33.2): used by every list
 * that shows it (dashboard, change log and its download, history windows).
 */

const ENTITIES: Record<string, string> = {
  assignment: "Assignment",
  schedule: "Schedule",
  shift: "Shift",
  unit: "Unit",
  staff: "Staff",
  rule: "Rule",
  scenario: "Schedule option",
  callout: "Callout",
  leave: "Leave",
  swap_request: "Swap request",
  open_shift: "Open shift",
  prn_availability: "PRN availability",
};

/** "open_shift" as "Open shift". */
export function entityWords(entityType: string): string {
  const known = ENTITIES[entityType];
  if (known) return known;
  const words = entityType.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PERFORMERS: Record<string, string> = {
  nurse_manager: "the nurse manager",
  charge_nurse: "the charge nurse",
  system: "the app",
};

/** Who did it, to read after "by": the name when one was stored, else the role. */
export const performerWords = (performedBy: string): string =>
  PERFORMERS[performedBy] ?? performedBy;

const CODES: Record<string, string> = {
  pending_approval: "pending approval",
  no_candidates: "no candidates",
  unfilled_approved: "closed without a replacement",
  called_out: "called out",
  leave_approved: "approved leave",
  schedule_change: "schedule change",
  callout_replacement: "callout replacement",
  auto_generated: "generated",
  full_time: "full time",
  part_time: "part time",
  per_diem: "per diem",
  on_call: "on call",
};
const CODE = new RegExp(
  `(?<![\\w@.])(${Object.keys(CODES).join("|")})(?![\\w@])`,
  "g",
);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A record number, with the word before it that says what it numbers. */
const RECORD = new RegExp(
  `\\b(?:(staff|shift) ([\\w-]+)|(${UUID}))(?![\\w-])`,
  "g",
);
const IS_UUID = new RegExp(`^${UUID}$`);

/** Every text in an entry that may be a record number. */
export function recordIdsIn(text: string): string[] {
  return [...text.matchAll(RECORD)].map((m) => m[2] ?? m[3]);
}

/**
 * The text of an entry as the pages show it. Entries of older versions hold
 * record numbers ("staff 0b0c…"), codes ("pending_approval") and dates like
 * 2027-01-08; they are changed here, when read, never in the log. `nameOf` gives
 * the name of a nurse or the words for a shift (entry-names.ts).
 */
export function entryWords(
  text: string,
  nameOf: (id: string) => string | undefined,
): string {
  const words = text
    .replace(RECORD, (all, kind?: string, id?: string, bare?: string) => {
      const name = nameOf((id ?? bare)!);
      if (name) return name;
      if (bare) return "a deleted record";
      if (!IS_UUID.test(id!)) return all;
      return kind === "staff"
        ? "a former staff member"
        : "a shift that was deleted";
    })
    .replace(CODE, (code) => CODES[code])
    // "vacation from 2027-01-04 to 2027-01-06", also of one day.
    .replace(/ from (?=\d{4}-\d{2}-\d{2} to \d{4}-)/g, ", ");
  return rangesInWords(words, (start, end) => formatDayRange(start, end, true))
    .replace(/(?<![\w-])\d{4}-\d{2}-\d{2}(?![\w-])/g, formatDayYear)
    .replace(/\.;(?= |$)/g, ".");
}
