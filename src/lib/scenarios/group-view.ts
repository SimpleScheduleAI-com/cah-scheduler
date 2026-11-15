/**
 * Whether the Schedule Variants page shows the list of an all-units run (each
 * unit with its progress, outcome and links), and whether it should poll. Pure,
 * so the rule can be tested: the page calls it after every look at the group.
 */

export interface GroupViewMember {
  scheduleId: string;
  job: { status: "pending" | "running" | "completed" | "failed" } | null;
}

export interface GroupViewInput {
  /** The group of the schedule on screen, tightest unit first. */
  members: GroupViewMember[];
  /** The schedule on screen. */
  selectedScheduleId: string;
  /** The schedules of the run whose list is on screen now (empty: none). */
  shownIds: string[];
  /** The page was opened by "Generate all units" on the schedule page (`group=1`) and this is its first look. */
  arrivedFromGroupStart: boolean;
}

export interface GroupView {
  show: boolean;
  /** Some member is still pending or running: keep looking. */
  poll: boolean;
  /** The schedules of the run now shown (empty when nothing is shown). */
  shownIds: string[];
}

const isActive = (m: GroupViewMember) =>
  m.job?.status === "pending" || m.job?.status === "running";

export function groupView(input: GroupViewInput): GroupView {
  const { members, selectedScheduleId, shownIds, arrivedFromGroupStart } =
    input;
  const hidden: GroupView = { show: false, poll: false, shownIds: [] };
  if (members.length < 2) return hidden;
  const ids = members.map((m) => m.scheduleId);
  // A run under way is always shown and followed.
  if (members.some(isActive)) return { show: true, poll: true, shownIds: ids };
  // Arriving from the schedule page's button: the run may already be over (a
  // small hospital finishes before this page has loaded), so show each unit's
  // outcome.
  if (arrivedFromGroupStart && members.some((m) => m.job !== null))
    return { show: true, poll: false, shownIds: ids };
  // The list stays while the schedule on screen is one of the run's.
  if (shownIds.includes(selectedScheduleId))
    return { show: true, poll: false, shownIds };
  return hidden;
}

/**
 * What the result list says beside a unit's name. A unit the run skipped (no
 * staff, no shifts) reads "Skipped", whatever an older job of it says: the
 * reason is shown under it, and an old "Done" above would contradict it.
 */
export function memberStatusLabel(m: {
  skipped?: string | null;
  job: {
    status: "pending" | "running" | "completed" | "failed";
    currentPhase: string | null;
    progress: number;
  } | null;
}): string {
  if (m.skipped) return "Skipped";
  if (m.job === null) return "Not generated";
  if (m.job.status === "completed") return "Done";
  if (m.job.status === "failed") return "Failed";
  return `${m.job.currentPhase ?? "Queued"} (${m.job.progress}%)`;
}
