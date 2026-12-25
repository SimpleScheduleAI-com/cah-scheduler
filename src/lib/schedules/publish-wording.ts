/**
 * What the schedule page says about publishing: the button, the helper line
 * under it and the compliance cards. Pure, so each wording is unit-tested; the
 * decision itself comes from `publishGate` (publish-gate.ts).
 */
import { isWorkingStatus } from "@/lib/staffing/working-status";
import type { PublishGate } from "./publish-gate";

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
  /** Show the "short of a role?" hint (a minimum-staff gap exists). */
  showShortRoleHint: boolean;
  /** The "Compliance Rules Broken" summary card. */
  card: { showCount: boolean; subline: string };
  /** The red list card ("Compliance Rules Broken — N total"). */
  showViolationList: boolean;
  /** Ending of the red list card's heading. */
  listSuffix: string;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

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
}): PublishWording {
  const { assignmentCount, gate, published } = input;

  if (assignmentCount === 0) {
    return {
      canPublish: false,
      label: "Publish",
      title: "Generate the schedule before publishing",
      helper: "Nothing to publish yet — generate the schedule first",
      showLock: true,
      showShortRoleHint: false,
      card: {
        showCount: false,
        subline: "Generate the schedule to check the rules",
      },
      showViolationList: false,
      listSuffix: "(must fix)",
    };
  }

  const base = {
    showShortRoleHint: false,
    showViolationList: true,
    listSuffix: "(must fix)",
  };
  const mustFixCard = {
    showCount: true,
    subline: published ? "Needs cover or a fix" : "Must fix before publishing",
  };

  if (!gate || gate.mode === "clear" || published) {
    return {
      ...base,
      canPublish: true,
      label: "Publish",
      showLock: false,
      card: mustFixCard,
    };
  }

  const hasShortRole = gate.gaps.some((g) => g.ruleId === "min-staff");

  if (gate.mode === "needs_reason") {
    const n = gate.gaps.length;
    return {
      ...base,
      canPublish: true,
      label: `Publish with ${n} open ${plural(n, "gap", "gaps")}`,
      helper: `${n} open staffing ${plural(n, "gap", "gaps")} — fix ${plural(n, "it", "them")}, or publish with a recorded reason`,
      showLock: false,
      showShortRoleHint: hasShortRole,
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
    helper: `${n} ${plural(n, "issue must", "issues must")} be fixed first`,
    showLock: true,
    showShortRoleHint: hasShortRole,
    card:
      open === 0
        ? mustFixCard
        : {
            showCount: true,
            subline: `${n} to fix before publishing, ${open} open ${plural(open, "gap", "gaps")}`,
          },
  };
}

/** Added to the success toast after a publish with open gaps. */
export function gapsRecordedMessage(n: number): string {
  return `${n} open ${plural(n, "gap", "gaps")} recorded with your reason.`;
}
