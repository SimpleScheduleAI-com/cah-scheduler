/**
 * What the schedule page says about publishing: the button, the helper line
 * under it and the compliance cards. Pure, so each wording is unit-tested; the
 * decision itself comes from `publishGate` (publish-gate.ts).
 */
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { splitWords, type PublishGate } from "./publish-gate";

/**
 * Over every count of hard rules broken (1.40.2): an open staffing gap is
 * counted too, and may be published with a reason.
 */
export const RULES_AND_GAPS = "Rules Broken and Open Gaps";

export interface PublishWording {
  /** The Publish button is enabled. */
  canPublish: boolean;
  /** Button text. */
  label: string;
  /** Button tooltip, when there is something to say. */
  title?: string;
  /** Small helper line under the button. */
  helper?: string;
  /** Show the lock icon on the button. */
  showLock: boolean;
  /**
   * The line under the helper, about the open gaps: how to cover a shift short of
   * a role, or, under a lock, that they are not what locks. Null when neither.
   */
  gapHint: string | null;
  /** The summary card (RULES_AND_GAPS). */
  card: { showCount: boolean; subline: string };
  /** The red list card (RULES_AND_GAPS, "N total"). */
  showViolationList: boolean;
  /** Ending of the red list card's heading. */
  listSuffix: string;
}

const BEING_GENERATED = "Being generated now";
const SHORT_OF_A_ROLE =
  "Short of a role? Assign a nurse of that role, a per-diem or agency nurse, or a higher license to cover.";

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The open gaps of a schedule that `blocking` issues lock (1.41.6). No gap ever
 * locks Publish (every shortage rule is in GAP_RULE_IDS), so beside a lock how to
 * fill one is not the way to open it.
 */
const gapsDoNotLock = (gaps: number, blocking: number) =>
  `The ${plural(gaps, "open gap does", `${gaps} open gaps do`)} not stop publishing: fill ${plural(gaps, "it", "them")} too, or publish with a recorded reason once the ${plural(blocking, "issue is", `${blocking} issues are`)} fixed.`;

/** The assignments somebody works; a cancelled, given-away or called-out record is not one. */
export function workingAssignmentCount(
  shifts: { assignments: { status: string }[] }[],
): number {
  return shifts
    .flatMap((s) => s.assignments)
    .filter((a) => isWorkingStatus(a.status)).length;
}

export function publishWording(input: {
  /** Assignments on the schedule (the page's own shifts data). */
  assignmentCount: number;
  /** null until the evaluation has loaded. */
  gate: PublishGate<{ ruleId: string }> | null;
  /** The schedule is already published: its own wording, whatever the gate says. */
  published?: boolean;
  /** A run is making it now. */
  generating?: boolean;
}): PublishWording {
  const { assignmentCount, gate, published, generating } = input;

  if (assignmentCount === 0) {
    return {
      canPublish: false,
      label: "Publish",
      title: generating
        ? BEING_GENERATED
        : "Generate the schedule before publishing",
      helper: generating
        ? BEING_GENERATED
        : "Nothing to publish yet — generate the schedule first",
      showLock: true,
      gapHint: null,
      card: {
        showCount: false,
        subline: generating
          ? BEING_GENERATED
          : "Generate the schedule to check the rules",
      },
      showViolationList: false,
      listSuffix: "(must fix)",
    };
  }

  const base = {
    gapHint: null,
    showViolationList: true,
    listSuffix: published ? "(needs cover or a fix)" : "(must fix)",
  };
  const total = gate ? gate.blocking.length + gate.gaps.length : null;

  if (!gate || gate.mode === "clear" || published) {
    return {
      ...base,
      canPublish: true,
      label: "Publish",
      showLock: false,
      card: {
        showCount: true,
        subline:
          total === null
            ? "Checking the rules"
            : total === 0
              ? "Nothing to fix"
              : "Needs cover or a fix",
      },
    };
  }

  if (gate.mode === "needs_reason") {
    const n = gate.gaps.length;
    return {
      ...base,
      canPublish: true,
      label: `Publish with ${n} open ${plural(n, "gap", "gaps")}`,
      helper: `${n} open staffing ${plural(n, "gap", "gaps")} — fix ${plural(n, "it", "them")}, or publish with a recorded reason`,
      showLock: false,
      gapHint: gate.gaps.some((g) => g.ruleId === "min-staff")
        ? SHORT_OF_A_ROLE
        : null,
      card: {
        showCount: true,
        subline: "Fix, or publish with a recorded reason",
      },
      listSuffix: "(fix, or publish with a reason)",
    };
  }

  const n = gate.blocking.length;
  // The red count includes the open gaps, which do not lock Publish.
  const open = gate.gaps.length;
  return {
    ...base,
    canPublish: false,
    label: "Publish",
    title: `Fix ${n} ${plural(n, "issue", "issues")} before publishing`,
    helper: `${n} ${plural(n, "issue must", "issues must")} be fixed first: see "Still to fix" under the grid`,
    showLock: true,
    gapHint: open > 0 ? gapsDoNotLock(open, n) : null,
    card: {
      showCount: true,
      subline: open === 0 ? "Must fix before publishing" : splitWords(n, open),
    },
    listSuffix: open === 0 ? base.listSuffix : `(${splitWords(n, open)})`,
  };
}

/**
 * The badge and the line over what is broken or short on one shift. `locks`: how
 * many issues lock Publish on the whole schedule; one on another shift locks it
 * for this shift's gap too.
 */
export function shiftIssuesWords(
  { blocking, gaps }: PublishGate<{ ruleId: string }>,
  published: boolean,
  locks: number,
): { badge: string; text: string } {
  if (published) return { badge: "To fix", text: "Needs cover or a fix." };
  const split = splitWords(blocking.length, gaps.length);
  if (blocking.length > 0)
    return {
      badge: "Must Fix",
      text:
        gaps.length === 0
          ? "To be fixed before the schedule can be published."
          : `${split}. ${gapsDoNotLock(gaps.length, locks)}`,
    };
  return {
    badge: split,
    text:
      locks > 0
        ? `${locks} ${plural(locks, "issue", "issues")} elsewhere in this schedule must be fixed first. ${gapsDoNotLock(gaps.length, locks)}`
        : `Fill ${plural(gaps.length, "it", "them")}, or publish with a recorded reason.`,
  };
}

/** Added to the success toast after a publish with open gaps. */
export function gapsRecordedMessage(n: number): string {
  return `${n} open ${plural(n, "gap", "gaps")} recorded with your reason.`;
}
