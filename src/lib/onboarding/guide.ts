/**
 * First-Cycle Guide — pure stage derivation (no React, no browser APIs).
 *
 * A nurse manager's first cycle runs Setup → Staff → create Schedule → Generate
 * → Publish. This module turns raw counts + local flags into a single Stage and
 * the surfaces each stage drives (sidebar beacon, Generate/Publish dots, the
 * one-line nudge, the celebration modal, the Learn card). Keeping it pure means
 * every surface reads one source of truth and the derivation is unit-testable.
 *
 * The `celebrated` latch is sticky: once the first schedule is published we stop
 * pointing at S0–S5 for good (until the flags are reset via the onboarding-reset
 * event), so unpublishing or deleting a schedule never resurrects the beacon.
 */

export interface OnboardingCounts {
  staffCount: number;
  unitsCount: number;
  scheduleCount: number;
  generatedCount: number;
  publishedCount: number;
  activeSchedule: {
    id: string;
    status: string;
    hasAssignments: boolean;
  } | null;
}

export interface GuideFlags {
  staffReviewed: boolean;
  celebrated: boolean;
  dismissed: boolean;
}

export type Stage = "S0" | "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7";

/**
 * Status of the seeded practice chain (GET /api/practice-examples). The
 * generated records appear only after the manager approves the practice leaves:
 * approving Leave A creates `generatedCallout`, Leave B creates
 * `generatedOpenShift`. This is what makes the causal chain the curriculum.
 */
export interface PracticeStatus {
  active: boolean;
  items: {
    /** staffName + date are joined server-side so the nudge can name the actual
     *  nurse and shift; both may be null for older seeded data (pre-join). */
    leaveA: {
      id: string;
      status: string;
      staffName?: string | null;
      date?: string | null;
    } | null;
    leaveB: {
      id: string;
      status: string;
      staffName?: string | null;
      date?: string | null;
    } | null;
    swap: {
      id: string;
      status: string;
      requestingName?: string | null;
      targetName?: string | null;
    } | null;
    generatedCallout: { id: string; status: string } | null;
    generatedOpenShift: { id: string; status: string } | null;
  };
}

/** Local per-step visit flags set once a page is seen while practice is active. */
export interface LearnVisitFlags {
  callouts: boolean;
  openShifts: boolean;
  census: boolean;
  audit: boolean;
}

export interface Guide {
  stage: Stage;
  beaconHref: string | null;
  activeScheduleId: string | null;
  dot: "generate" | "publish" | null;
  showCelebration: boolean;
  showLearn: boolean;
  dismissed: boolean;
}

/**
 * True once the staff-review step is behind the manager: they pressed "Staff
 * look good", or any later step proves it (a schedule exists, was generated, or
 * was published, or the first publish was celebrated). The dashboard checklist
 * and deriveGuide share this so the tick can never disagree with the stage.
 */
export function isPastStaffReview(
  flags: GuideFlags,
  o: Pick<
    OnboardingCounts,
    "scheduleCount" | "generatedCount" | "publishedCount"
  >,
): boolean {
  return (
    flags.staffReviewed ||
    flags.celebrated ||
    o.scheduleCount > 0 ||
    o.generatedCount > 0 ||
    o.publishedCount > 0
  );
}

/**
 * Derive the current first-cycle stage. Ordered, first-match-wins.
 *
 * S3/S4 key on the *active* schedule's own assignments, not the global
 * generatedCount — a brand-new empty schedule while an older one already has
 * assignments must land in S3 (generate this one), not skip ahead.
 */
export function deriveGuide(
  o: OnboardingCounts,
  flags: GuideFlags,
  practice?: PracticeStatus | null,
  visits?: LearnVisitFlags,
): Guide {
  const s = o.activeSchedule;
  const activeScheduleId = s?.id ?? null;

  const base = {
    activeScheduleId,
    dot: null as Guide["dot"],
    showCelebration: false,
    showLearn: false,
    dismissed: flags.dismissed,
  };

  // S0 — no staff or no units imported yet.
  if (o.staffCount === 0 || o.unitsCount === 0) {
    return { ...base, stage: "S0", beaconHref: "/setup" };
  }

  // S1 — imported, but the manager hasn't reviewed the staff list yet. The
  // "Staff look good" button is the only thing that sets staffReviewed, so any
  // later step (a schedule exists, was generated, or was published) counts as
  // proof the staff step is behind them; otherwise a manager who skipped the
  // button would be told to "review your staff list" after publishing.
  if (!isPastStaffReview(flags, o)) {
    return { ...base, stage: "S1", beaconHref: "/staff" };
  }

  // S2 — staff reviewed, but no schedule period exists.
  if (o.scheduleCount === 0) {
    return { ...base, stage: "S2", beaconHref: "/schedule" };
  }

  // S3 — active schedule exists but hasn't been generated (no assignments).
  if (
    s &&
    !s.hasAssignments &&
    s.status !== "published" &&
    o.publishedCount === 0 &&
    !flags.celebrated
  ) {
    return { ...base, stage: "S3", beaconHref: "/schedule", dot: "generate" };
  }

  // S4 — active schedule is generated (has assignments) but not yet published.
  if (
    s &&
    s.hasAssignments &&
    s.status !== "published" &&
    o.publishedCount === 0 &&
    !flags.celebrated
  ) {
    return { ...base, stage: "S4", beaconHref: "/schedule", dot: "publish" };
  }

  // S5 — first publish landed; show the celebration (until it latches celebrated).
  if (o.publishedCount > 0 && !flags.celebrated) {
    return { ...base, stage: "S5", beaconHref: null, showCelebration: true };
  }

  // S6 — celebrated latch is set; surface the daily-ops Learn card and run the
  // guided practice loop. While practice is active, the beacon points at the
  // first incomplete step; before practice starts, it points at the dashboard
  // Learn card. Once every step is done, nothing is beaconed.
  if (flags.celebrated) {
    let beaconHref: string | null = null;
    if (practice?.active) {
      const next = nextIncompleteStep(practice, visits);
      beaconHref = next
        ? LEARN_STEPS.find((st) => st.key === next)!.href
        : null;
    } else if (practice && !practice.active) {
      // Learn card offered but practice not started yet → point at the dashboard.
      beaconHref = "/dashboard";
    }
    return { ...base, stage: "S6", beaconHref, showLearn: true };
  }

  // S7 — fallback (e.g. scheduleCount > 0 but activeSchedule is null): nothing to nudge.
  return { ...base, stage: "S7", beaconHref: null };
}

/** The schedule a page shows. */
export interface OpenSchedule {
  id?: string;
  status: string;
  hasAssignments: boolean;
  /** Broken rules that lock Publish, and open gaps; left out until checked. */
  blocking?: number;
  gaps?: number;
}

/** What is on screen, where the next step depends on it. */
export interface NudgePage {
  /** A schedule's own page, or the one chosen on the variants page. */
  open?: OpenSchedule;
  /** The schedule list: every draft on it. */
  drafts?: readonly {
    id: string;
    name: string;
    hasAssignments: boolean;
    /** Broken rules that lock Publish; left out until checked. */
    blocking?: number;
  }[];
}

/**
 * The guide on the page of one schedule. The stage is derived from the app's
 * active schedule, which may be another one than the page shows; asking to
 * generate or publish must go by the schedule that is open, or following it
 * would replace a finished schedule because another is still empty. While
 * Publish is locked no dot points at it.
 */
export function guideForSchedule(guide: Guide, open: OpenSchedule): Guide {
  if (guide.stage !== "S3" && guide.stage !== "S4") return guide;
  if (open.status !== "draft") return { ...guide, stage: "S7", dot: null };
  return open.hasAssignments
    ? { ...guide, stage: "S4", dot: open.blocking ? null : "publish" }
    : { ...guide, stage: "S3", dot: "generate" };
}

export interface GettingStartedStep {
  label: string;
  done: boolean;
  href: string;
}

/**
 * The dashboard's "Getting Started" list. A step is done when the app holds what it
 * asks for now: that a schedule was published once (`celebrated`) ticks nothing.
 */
export function gettingStartedSteps(
  o: OnboardingCounts | null,
  flags: GuideFlags,
): GettingStartedStep[] {
  const active = o?.activeSchedule ?? null;
  const activeHref = active ? `/schedule/${active.id}` : "/schedule";
  const generated = (o?.generatedCount ?? 0) > 0;
  // The active schedule is the one furthest from done: with another generated,
  // an empty one is still to do, and the one to publish is on the list.
  const oneStillEmpty =
    generated &&
    active !== null &&
    active.status !== "published" &&
    !active.hasAssignments;
  return [
    {
      label: "Import your staff roster",
      done: (o?.staffCount ?? 0) > 0,
      href: "/setup",
    },
    {
      label: "Review your staff",
      done: o ? isPastStaffReview(flags, o) : flags.staffReviewed,
      href: "/staff",
    },
    {
      label: "Set up units & rules",
      done: (o?.unitsCount ?? 0) > 0,
      href: "/settings/units",
    },
    {
      label: "Create a schedule period",
      done: (o?.scheduleCount ?? 0) > 0,
      href: "/schedule",
    },
    ...(oneStillEmpty
      ? [
          {
            label: "Generate the first schedule",
            done: true,
            href: "/schedule",
          },
          {
            label: "Generate the schedule that is still empty",
            done: false,
            href: activeHref,
          },
        ]
      : [
          { label: "Generate the schedule", done: generated, href: activeHref },
        ]),
    {
      label: oneStillEmpty
        ? "Review and publish what is generated"
        : "Review and publish it",
      done: (o?.publishedCount ?? 0) > 0,
      href: oneStillEmpty ? "/schedule" : activeHref,
    },
  ];
}

// ===========================================================================
// LEARN-PHASE GUIDED LOOP (S6)
// ===========================================================================

export type LearnStepKey =
  "leave" | "callouts" | "open-shifts" | "swaps" | "census" | "audit";

export interface LearnStep {
  key: LearnStepKey;
  order: number;
  href: string;
  title: string;
  /** Dashboard Learn-card blurb. */
  blurb: string;
}

/**
 * The six daily tools, in the order the tutorial teaches them. The order is the
 * causal chain: approving a short-notice leave makes a callout; a planned one
 * makes an open shift; then swaps, census, and finally the audit trail that
 * recorded everything.
 */
export const LEARN_STEPS: readonly LearnStep[] = [
  {
    key: "leave",
    order: 1,
    href: "/leave",
    title: "Approve time off",
    blurb:
      "Two example requests. Approve the short-notice one and it becomes a callout; approve the planned one and it becomes an open shift.",
  },
  {
    key: "callouts",
    order: 2,
    href: "/callouts",
    title: "Handle a callout",
    blurb:
      "The callout you just created. Open it to review the ranked replacement candidates, the way you would for a real short-notice gap.",
  },
  {
    key: "open-shifts",
    order: 3,
    href: "/open-shifts",
    title: "Fill an open shift",
    blurb:
      "The planned leave landed here instead of Callouts — beyond the 7-day callout threshold, so you have time to plan coverage, not escalate.",
  },
  {
    key: "swaps",
    order: 4,
    href: "/swaps",
    title: "Review a shift swap",
    blurb:
      "Two nurses want to trade. Approve or deny — compliance rules (60-hour caps, rest, competency) are checked automatically first.",
  },
  {
    key: "census",
    order: 5,
    href: "/census",
    title: "Adjust the census",
    blurb:
      "Raise a shift's census tier and watch required staffing change and the schedule flag new gaps. Set it back when you are done.",
  },
  {
    key: "audit",
    order: 6,
    href: "/audit",
    title: "Read the audit trail",
    blurb:
      "Every change — publishes, callouts, swaps, overrides — is saved here automatically. Nothing gets lost.",
  },
] as const;

export interface LearnProgress {
  /** Completed step keys. */
  done: Record<LearnStepKey, boolean>;
  /** First incomplete step in order, or null when the tutorial is finished. */
  next: LearnStepKey | null;
  /** How many of the six steps are complete. */
  completedCount: number;
  /** All six done. */
  allComplete: boolean;
}

const NO_VISITS: LearnVisitFlags = {
  callouts: false,
  openShifts: false,
  census: false,
  audit: false,
};

/**
 * Derive per-step completion from the practice status + local visit flags.
 * Pure: pass everything in.
 *
 * 1 leave       — both practice leaves approved (that is what generates 2 & 3).
 * 2 callouts    — the generated callout exists AND the page was visited (or it
 *                 was acted on, i.e. status moved off "open").
 * 3 open-shifts — the generated open shift exists AND the page was visited (or
 *                 it was acted on, i.e. status moved off "pending_approval").
 * 4 swaps       — the practice swap is no longer pending (approved or denied).
 * 5 census      — the census page was visited while practice was active.
 * 6 audit       — the audit page was visited while practice was active.
 */
export function learnProgress(
  practice: PracticeStatus | null | undefined,
  visits: LearnVisitFlags = NO_VISITS,
): LearnProgress {
  const items = practice?.items;

  const leaveDone =
    items?.leaveA?.status === "approved" &&
    items?.leaveB?.status === "approved";

  const callout = items?.generatedCallout ?? null;
  const calloutDone =
    !!callout && (visits.callouts || callout.status !== "open");

  const os = items?.generatedOpenShift ?? null;
  const openShiftsDone =
    !!os && (visits.openShifts || os.status !== "pending_approval");

  const swapDone = !!items?.swap && items.swap.status !== "pending";

  const censusDone = visits.census;
  const auditDone = visits.audit;

  const done: Record<LearnStepKey, boolean> = {
    leave: !!leaveDone,
    callouts: !!calloutDone,
    "open-shifts": !!openShiftsDone,
    swaps: !!swapDone,
    census: !!censusDone,
    audit: !!auditDone,
  };

  const next = LEARN_STEPS.find((st) => !done[st.key])?.key ?? null;
  const completedCount = LEARN_STEPS.filter((st) => done[st.key]).length;

  return { done, next, completedCount, allComplete: completedCount === 6 };
}

/** The first incomplete learn step's key, or null when finished. */
export function nextIncompleteStep(
  practice: PracticeStatus | null | undefined,
  visits: LearnVisitFlags = NO_VISITS,
): LearnStepKey | null {
  return learnProgress(practice, visits).next;
}

export interface Nudge {
  message: string;
  href?: string;
  linkLabel?: string;
  action?: "staff-reviewed" | "learn-census-done" | "learn-audit-done";
  actionLabel?: string;
}

/** True when the pathname is the exact schedule list page (not a detail route). */
function isScheduleList(pathname: string): boolean {
  return pathname === "/schedule";
}

/** True when the pathname is a schedule detail route (/schedule/<id>). */
function isScheduleDetail(pathname: string): boolean {
  return /^\/schedule\/[^/]+$/.test(pathname);
}

/** Progress suffix shared by every learn-loop nudge: " Step n of 6." */
function stepSuffix(order: number): string {
  return ` Step ${order} of 6.`;
}

/**
 * Format a "YYYY-MM-DD" leave date as "Mon D" for nudge copy, in a pure, locale-
 * stable way (no date-fns — this module must stay browser/Node-agnostic and
 * unit-testable). Returns null for missing/malformed input so callers fall back
 * to the generic copy.
 */
function formatNudgeDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
  return `${months[monthIdx]} ${day}`;
}

/**
 * The S6 practice-loop nudge for a page. Each page's nudge says what to do, then
 * what happened, then where to go next; wherever the manager wanders, an
 * off-loop page pulls them back to the current step. Assumes practice.active.
 */
function getLearnNudge(
  pathname: string,
  practice: PracticeStatus,
  visits: LearnVisitFlags,
): Nudge | null {
  const { items } = practice;
  const progress = learnProgress(practice, visits);
  const leaveA = items.leaveA;
  const leaveB = items.leaveB;

  // /leave — approve the two practice requests. Copy names the actual seeded
  // nurses (and Leave A's shift date) when the server-joined names are present,
  // so the manager acts on the PRACTICE rows and not a real imported request.
  if (pathname.startsWith("/leave")) {
    const aApproved = leaveA?.status === "approved";
    const bApproved = leaveB?.status === "approved";
    const aName = leaveA?.staffName ?? null;
    const bName = leaveB?.staffName ?? null;
    const aDate = formatNudgeDate(leaveA?.date);
    if (aApproved && bApproved) {
      return {
        message:
          "Done here. Next: handle the callout you just created." +
          stepSuffix(1),
        href: "/callouts",
        linkLabel: "Go to Callouts",
      };
    }
    if (aApproved) {
      const nextClause = bName
        ? `Now approve ${bName}'s planned PRACTICE leave too`
        : "Now approve the planned leave too";
      return {
        message:
          `That shift just became a callout (within 7 days of the shift, your unit's callout threshold). ${nextClause} — it's beyond 7 days, so it becomes an open shift instead.` +
          stepSuffix(1),
      };
    }
    if (aName) {
      const dateClause = aDate
        ? `the shift on ${aDate} is inside your 7-day callout threshold`
        : "the shift is inside your 7-day callout threshold";
      const thenClause = bName ? ` Then approve ${bName}'s.` : "";
      return {
        message:
          `Approve ${aName}'s PRACTICE request first — ${dateClause} (a unit setting), so approving creates a callout.${thenClause}` +
          stepSuffix(1),
      };
    }
    return {
      message:
        "Two [PRACTICE] requests below. Approve the short-notice one first — the nurse's shift is inside your 7-day callout threshold (a unit setting), so approving creates a callout." +
        stepSuffix(1),
    };
  }

  // /callouts — review the generated callout's ranked candidates.
  if (pathname.startsWith("/callouts")) {
    if (!items.generatedCallout) return null;
    if (visits.callouts || items.generatedCallout.status !== "open") {
      return {
        message: "Next: the open shift." + stepSuffix(2),
        href: "/open-shifts",
        linkLabel: "Go to Open Shifts",
      };
    }
    return {
      message:
        "This callout came from the leave you approved. Open it and review the ranked replacement candidates — that's how you'd fill a real one. Then continue." +
        stepSuffix(2),
    };
  }

  // /open-shifts — the planned-leave coverage request.
  if (pathname.startsWith("/open-shifts")) {
    if (!items.generatedOpenShift) return null;
    if (
      visits.openShifts ||
      items.generatedOpenShift.status !== "pending_approval"
    ) {
      return {
        message: "Next: review the shift swap." + stepSuffix(3),
        href: "/swaps",
        linkLabel: "Go to Shift Swaps",
      };
    }
    return {
      message:
        "This coverage request came from the planned leave — beyond the 7-day threshold, so it's an open shift, not a callout: you have time to plan instead of escalate. Review the candidates, then continue." +
        stepSuffix(3),
    };
  }

  // /swaps — approve or deny the practice swap.
  if (pathname.startsWith("/swaps")) {
    const swapActed = !!items.swap && items.swap.status !== "pending";
    if (swapActed) {
      return {
        message: "Next: adjust the census." + stepSuffix(4),
        href: "/census",
        linkLabel: "Go to Census",
      };
    }
    const requestingName = items.swap?.requestingName ?? null;
    const targetName = items.swap?.targetName ?? null;
    if (requestingName && targetName) {
      return {
        message:
          `${requestingName} wants to trade with ${targetName} — approve or deny the PRACTICE swap. Compliance rules (60-hour caps, rest, competency) are checked automatically first.` +
          stepSuffix(4),
      };
    }
    return {
      message:
        "Approve or deny the [PRACTICE] swap below — compliance rules (60-hour caps, rest, competency) are checked automatically before it can go through." +
        stepSuffix(4),
    };
  }

  // /census — raise a tier and watch staffing change. Completing this step is
  // explicit (the "Done" button below), so the ①②③ walkthrough stays on screen
  // until the manager has actually worked through it — a mere visit no longer
  // silently marks it done and kills the guidance.
  if (pathname.startsWith("/census")) {
    if (visits.census) {
      return {
        message: "Next: read the audit trail." + stepSuffix(5),
        href: "/audit",
        linkLabel: "Go to Audit Trail",
      };
    }
    return {
      message:
        "① Pick a date in your published schedule ② raise the census tier ③ watch required staffing change and the schedule flag new gaps. Set it back when you're done." +
        stepSuffix(5),
      action: "learn-census-done",
      actionLabel: "Done with census — continue",
    };
  }

  // /audit — the paper trail. Completing this = tutorial done. Explicit finish
  // so the audit step is no longer a dead end: the button marks it done and
  // returns the manager to the dashboard, where the Learn card shows completion.
  if (pathname.startsWith("/audit")) {
    if (visits.audit) {
      return {
        message:
          "That's the whole daily loop. Remove your practice entries from the dashboard Learn card whenever you're ready." +
          stepSuffix(6),
        href: "/dashboard",
        linkLabel: "Back to Dashboard",
      };
    }
    return {
      message:
        "Everything you just did — the approvals, the callout, the swap — was recorded here automatically. This is your paper trail for state surveys and staffing disputes." +
        stepSuffix(6),
      action: "learn-audit-done",
      actionLabel: "Finish tutorial — back to Dashboard",
    };
  }

  // Any OTHER page during S6 with practice active: pull them to the next step.
  if (progress.next) {
    const step = LEARN_STEPS.find((st) => st.key === progress.next)!;
    return {
      message: `Practice in progress — next: ${step.title}.`,
      href: step.href,
      linkLabel: `Go to ${step.title}`,
    };
  }
  return null;
}

/** An open schedule with shifts filled, on its own page: what stands before publishing. */
function reviewNudge({ blocking, gaps = 0 }: Partial<OpenSchedule>): Nudge {
  if (blocking === undefined)
    return {
      message:
        "Review the grid. The Publish button (at the top of this page) says what is left to do.",
    };
  const list = { href: "#still-to-fix" };
  if (blocking > 0) {
    const one = blocking === 1;
    return {
      message: `${blocking} ${one ? "issue" : "issues"} must be fixed before you can publish. ${one ? "It is" : "They are"} listed under the grid.`,
      ...list,
      linkLabel: one ? "See it" : "See them",
    };
  }
  if (gaps > 0) {
    const one = gaps === 1;
    return {
      message: `${gaps} staffing ${one ? "gap is" : "gaps are"} still open. Fill ${one ? "it" : "them"}, or publish with a reason (at the top of this page).`,
      ...list,
      linkLabel: one ? "See it" : "See them",
    };
  }
  return {
    message:
      "Review the grid, then hit Publish (at the top of this page) to make it official.",
  };
}

/** "1 issue must be fixed before you can publish it". */
const issuesFirst = (n: number) =>
  `${n} ${n === 1 ? "issue" : "issues"} must be fixed before you can publish it`;
const fixIt = (n: number) => `open it to fix ${n === 1 ? "it" : "them"}.`;
/** Publishing is spoken of only once a check found nothing that locks it. */
const reviewIt = (blocking: number | undefined) =>
  blocking === 0 ? "review and publish it" : "review it";
const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);

/** One generated schedule that is not open: what it says before publishing. */
function generatedNudge(blocking: number | undefined): string {
  return blocking
    ? `Your schedule is generated, but ${issuesFirst(blocking)}. ${sentence(fixIt(blocking))}`
    : `Your schedule is generated. Open it to ${reviewIt(blocking)}.`;
}

/** Several generated schedules, none empty: the locked ones are named. */
function allGeneratedNudge(drafts: NonNullable<NudgePage["drafts"]>): Nudge {
  const locked = drafts.filter((d) => d.blocking);
  if (locked.length === 0) {
    const all = drafts.every((d) => d.blocking === 0) ? 0 : undefined;
    return {
      message: `Your schedules are generated. Open each one to ${reviewIt(all)}.`,
    };
  }
  const start = "Your schedules are generated, but";
  if (locked.length > 1)
    return {
      message: `${start} ${locked.length} of them (${locked.map((d) => d.name).join(", ")}) have issues that must be fixed before you can publish them. Open each one to review it.`,
    };
  const [{ id, name, blocking: n }] = locked;
  return {
    message: `${start} ${name} has ${n} ${n === 1 ? "issue" : "issues"} that must be fixed before you can publish it. Open each one to review it.`,
    href: `/schedule/${id}`,
    linkLabel: `Open ${name}`,
  };
}

/** The schedule list, by the drafts on it: some may be generated and some not. */
function listNudge(drafts: NonNullable<NudgePage["drafts"]>): Nudge {
  const empty = drafts.filter((d) => !d.hasAssignments);
  const filled = drafts.length - empty.length;
  if (filled === 0)
    return {
      message: `Open ${empty.length === 1 ? "your" : "a"} schedule below, then click Generate Schedule.`,
    };
  if (empty.length === 0)
    return filled === 1
      ? {
          message: generatedNudge(drafts[0].blocking),
          href: `/schedule/${drafts[0].id}`,
          linkLabel: "Open schedule",
        }
      : allGeneratedNudge(drafts);
  const rest = "The rest are ready to review.";
  return empty.length === 1
    ? {
        message: `${empty[0].name} has nothing generated yet: open it and click Generate Schedule. ${rest}`,
        href: `/schedule/${empty[0].id}`,
        linkLabel: `Open ${empty[0].name}`,
      }
    : {
        message: `${empty.length} schedules have nothing generated yet: open them and click Generate Schedule. ${rest}`,
      };
}

/**
 * The one-line contextual nudge for a given stage + page. Audience is nurse
 * managers; copy never references a pilot. Returns null when the current page
 * has nothing stage-relevant to say.
 */
export function getNudge(
  stage: Stage,
  pathname: string,
  activeScheduleId: string | null,
  practice?: PracticeStatus | null,
  visits?: LearnVisitFlags,
  /** On the variants page: false while no options are on screen. */
  optionsShown = true,
  page: NudgePage = {},
): Nudge | null {
  // S6 guided practice loop — only speaks while practice is active.
  if (stage === "S6") {
    if (!practice?.active) return null;
    return getLearnNudge(pathname, practice, visits ?? NO_VISITS);
  }

  if (
    (stage === "S3" || stage === "S4") &&
    isScheduleList(pathname) &&
    page.drafts?.length
  )
    return listNudge(page.drafts);

  switch (stage) {
    case "S0":
      if (pathname === "/setup") {
        return {
          message:
            "Import your roster to begin — staff, units, and rules load from one Excel file.",
        };
      }
      return null;

    case "S1":
      if (pathname.startsWith("/staff")) {
        return {
          message:
            "Check roles, FTE and competency levels below. When your staff list looks right, continue.",
          action: "staff-reviewed",
          actionLabel: "Staff look good — continue",
        };
      }
      if (pathname !== "/setup") {
        return {
          message: "Next: review your staff list.",
          href: "/staff",
          linkLabel: "Go to Staff",
        };
      }
      return null;

    case "S2":
      if (pathname.startsWith("/staff")) {
        return {
          message: "Next: create a schedule period.",
          href: "/schedule",
          linkLabel: "Create schedule",
        };
      }
      if (isScheduleList(pathname)) {
        return {
          message: "Create a schedule period — pick the unit and date range.",
        };
      }
      return null;

    case "S3":
      if (isScheduleDetail(pathname)) {
        return {
          message:
            "Click Generate Schedule (at the top of this page). The app fills the grid for you and shows how far it is; a larger unit takes longer.",
        };
      }
      if (pathname.startsWith("/scenarios") && page.open) {
        return {
          message:
            "Click Generate Schedule. The options appear below; afterwards, publish it from the Schedule page.",
        };
      }
      if (pathname.startsWith("/scenarios")) {
        return {
          message:
            "Select your schedule and click Generate. Afterwards, publish it from the Schedule page.",
          href: "/schedule",
          linkLabel: "Go to Schedule",
        };
      }
      if (isScheduleList(pathname)) {
        return {
          message: "Open your schedule below, then click Generate Schedule.",
        };
      }
      return null;

    case "S4":
      if (isScheduleDetail(pathname)) {
        return reviewNudge(page.open ?? {});
      }
      if (pathname.startsWith("/scenarios") && page.open) {
        const { blocking } = page.open;
        const is = optionsShown
          ? "This schedule is generated"
          : "This schedule has staff on it";
        const next = blocking
          ? fixIt(blocking)
          : `open it to ${reviewIt(blocking)}.`;
        return {
          message: `${is}${blocking ? `, but ${issuesFirst(blocking)}` : ""}. ${optionsShown ? `See its options below, then ${next}` : sentence(next)}`,
          href: `/schedule/${page.open.id ?? activeScheduleId}`,
          linkLabel: "Open schedule",
        };
      }
      if (isScheduleList(pathname) || pathname.startsWith("/scenarios")) {
        return {
          message:
            optionsShown || !pathname.startsWith("/scenarios")
              ? generatedNudge(undefined)
              : "A schedule is generated. Choose it below to see its options, or open it to review it.",
          href: activeScheduleId
            ? `/schedule/${activeScheduleId}`
            : "/schedule",
          linkLabel: "Open schedule",
        };
      }
      return null;

    default:
      return null;
  }
}
