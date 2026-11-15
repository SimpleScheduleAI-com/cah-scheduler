/**
 * "Generate all units for these dates" replaces the current schedule of every
 * unit it generates: hand edits and an applied variant included. This decides
 * whether the manager is asked first, and what the question lists. Pure, so
 * the rule is tested without a page.
 */

export interface ConfirmMember {
  name: string;
  assignmentCount: number;
  /** Why this unit gets no job (no staff, no shifts); such a unit is not replaced. */
  skipped?: string | null;
  job?: { status: string } | null;
}

export interface ConfirmLine {
  name: string;
  assignmentCount: number;
}

export const CONFIRM_TITLE = "Generate all units for these dates?";
export const CONFIRM_BODY =
  "This replaces the current schedule of every unit listed, including any changes made by hand and any variant you applied.";

/**
 * The members whose schedule the run would replace, when at least one of them
 * already has assignments; null when the run can start at once. A member
 * that is skipped, or whose job is already pending or running, is not
 * replaced by this run and is not listed.
 */
export function membersToConfirm(
  members: readonly ConfirmMember[],
): ConfirmLine[] | null {
  const replaced = members.filter(
    (m) =>
      !m.skipped && m.job?.status !== "pending" && m.job?.status !== "running",
  );
  if (!replaced.some((m) => m.assignmentCount > 0)) return null;
  return replaced.map((m) => ({
    name: m.name,
    assignmentCount: m.assignmentCount,
  }));
}

/** "N assignments" (a single one reads "1 assignment"). */
export function assignmentsText(count: number): string {
  return `${count} ${count === 1 ? "assignment" : "assignments"}`;
}
