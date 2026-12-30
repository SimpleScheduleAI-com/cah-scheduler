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

/** A practice leave, with the unit's callout threshold in days. */
interface PracticeLeave {
  id: string;
  status: string;
  staffName?: string | null;
  date?: string | null;
  thresholdDays?: number;
}

/** A step practice mode has no example for: "Skipped: <why>." */
export interface PracticeSkip {
  step: LearnStepKey;
  why: string;
}

/**
 * Status of the seeded practice chain (GET /api/practice-examples). When the
 * schedule has a shift inside the callout threshold, approving Leave A creates
 * `generatedCallout`; otherwise there is no Leave A and the callout is a sick call
 * made at the start (`direct`). Approving Leave B creates `generatedOpenShift`.
 */
export interface PracticeStatus {
  active: boolean;
  items: {
    /** Names and dates let the nudge name the actual nurse and shift; they may be
     *  absent in older data. */
    leaveA: PracticeLeave | null;
    leaveB: PracticeLeave | null;
    swap: {
      id: string;
      status: string;
      requestingName?: string | null;
      targetName?: string | null;
      /** Why approving would be refused now: a rule, or a shift that changed since. */
      blocked?: "rule" | "changed" | null;
    } | null;
    generatedCallout: (PracticeLeave & { direct?: boolean }) | null;
    generatedOpenShift: { id: string; status: string } | null;
  };
  /** Steps the schedule has no shift for, decided at the start. */
  skipped?: PracticeSkip[];
}

/**
 * What the manager said with a button of the banner, never by opening a page: "move
 * on" from an example that is still open, or "done" with the census and the audit
 * trail.
 */
export interface LearnVisitFlags {
  callouts: boolean;
  openShifts: boolean;
  swaps?: boolean;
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
 * recorded everything. The blurbs are true before practice starts; `learnSteps`
 * says what was made.
 */
export const LEARN_STEPS: readonly LearnStep[] = [
  {
    key: "leave",
    order: 1,
    href: "/leave",
    title: "Approve time off",
    blurb:
      "Approve an example request and the app asks for cover: a callout when the shift is close, an open shift when there is time to plan.",
  },
  {
    key: "callouts",
    order: 2,
    href: "/callouts",
    title: "Handle a callout",
    blurb:
      "A nurse is out at short notice. Open the callout to review the ranked replacement candidates, the way you would for a real gap.",
  },
  {
    key: "open-shifts",
    order: 3,
    href: "/open-shifts",
    title: "Fill an open shift",
    blurb:
      "Planned leave lands here instead of Callouts. The shift is beyond your unit's callout threshold, so you have time to plan coverage, not escalate.",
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

const DEFAULT_THRESHOLD = 7;

/** "1 day", "7 days". */
export const dayCount = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;

/** What the examples of this run are, where the general blurb does not say it. */
function blurbFor(key: LearnStepKey, items: PracticeStatus["items"]) {
  const { leaveA, leaveB, generatedCallout } = items;
  const within = `within ${dayCount(leaveB?.thresholdDays ?? DEFAULT_THRESHOLD)} of the shift`;
  if (key === "leave" && leaveA && leaveB)
    return "Two example requests. Approve the short-notice one and it becomes a callout; approve the planned one and it becomes an open shift.";
  if (key === "leave" && leaveA)
    return "One short-notice example request. Approve it and it becomes a callout.";
  if (key === "leave" && leaveB)
    return `One planned example request. Approve it and it becomes an open shift. Leave approved ${within} (your unit's setting) goes to Callouts in the same way.`;
  if (key === "callouts" && generatedCallout?.direct)
    return "A nurse called in sick for a coming shift. Open the callout to review the ranked replacement candidates, the way you would for a real gap.";
  if (key === "callouts")
    return "The callout your approval creates. Open it to review the ranked replacement candidates, the way you would for a real short-notice gap.";
  if (key === "open-shifts")
    return `The planned leave lands here instead of Callouts. The shift is more than ${dayCount(leaveB?.thresholdDays ?? DEFAULT_THRESHOLD)} away, so you have time to plan coverage, not escalate.`;
  return null;
}

/**
 * The steps of this run, numbered from 1: all six before practice starts, and
 * without those that have no example (`skipped`) once it has.
 */
export function learnSteps(
  practice: PracticeStatus | null | undefined,
): LearnStep[] {
  if (!practice?.active) return [...LEARN_STEPS];
  const skipped = new Set(practice.skipped?.map((x) => x.step));
  return LEARN_STEPS.filter((st) => !skipped.has(st.key)).map((st, i) => ({
    ...st,
    order: i + 1,
    blurb: blurbFor(st.key, practice.items) ?? st.blurb,
  }));
}

/** One line for each step without an example, for the panel. */
export const skippedLines = (
  practice: PracticeStatus | null | undefined,
): string[] =>
  (practice?.active ? (practice.skipped ?? []) : []).map(
    ({ step, why }) =>
      `Skipped: ${LEARN_STEPS.find((st) => st.key === step)!.title}. The reason: ${why}.`,
  );

export interface LearnProgress {
  /** Completed step keys. */
  done: Record<LearnStepKey, boolean>;
  /** First incomplete step in order, or null when the tutorial is finished. */
  next: LearnStepKey | null;
  /** How many of the steps are complete. */
  completedCount: number;
  /** How many steps there are: six, less the skipped ones. */
  total: number;
  /** All done. */
  allComplete: boolean;
}

const NO_VISITS: LearnVisitFlags = {
  callouts: false,
  openShifts: false,
  census: false,
  audit: false,
};

/** Open shifts the manager has acted on; the others still wait for somebody. */
const OPEN_SHIFT_ACTED = ["filled", "cancelled", "approved"];

const answeredWithoutApproval = (leave: PracticeLeave | null): boolean =>
  !!leave && leave.status !== "pending" && leave.status !== "approved";

/**
 * Which steps are done, from what the manager did. Opening a page does nothing.
 *
 * 1 leave       every practice leave is answered.
 * 2 callouts    the practice callout is filled or closed.
 * 3 open-shifts the practice open shift is filled, cancelled, or asked of an agency.
 * 4 swaps       the practice swap is approved or denied.
 * 5 census, 6 audit: the manager pressed "done" there.
 *
 * Steps 2 to 4 are also done when the manager moved on with the button. Steps 2 and
 * 3 also when their leave was not approved: then nothing will come to those pages.
 */
export function learnProgress(
  practice: PracticeStatus | null | undefined,
  visits: LearnVisitFlags = NO_VISITS,
): LearnProgress {
  const items = practice?.items;
  const leaves = [items?.leaveA, items?.leaveB].filter((l) => !!l);
  const callout = items?.generatedCallout ?? null;
  const open = items?.generatedOpenShift ?? null;

  const done: Record<LearnStepKey, boolean> = {
    leave: leaves.length > 0 && leaves.every((l) => l!.status !== "pending"),
    callouts: callout
      ? visits.callouts || callout.status !== "open"
      : answeredWithoutApproval(items?.leaveA ?? null),
    "open-shifts": open
      ? visits.openShifts || OPEN_SHIFT_ACTED.includes(open.status)
      : answeredWithoutApproval(items?.leaveB ?? null),
    swaps: !!items?.swap && (!!visits.swaps || items.swap.status !== "pending"),
    census: visits.census,
    audit: visits.audit,
  };

  const steps = learnSteps(practice);
  const next = steps.find((st) => !done[st.key])?.key ?? null;
  const completedCount = steps.filter((st) => done[st.key]).length;
  const total = steps.length;

  return {
    done,
    next,
    completedCount,
    total,
    allComplete: completedCount === total,
  };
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
  action?:
    | "staff-reviewed"
    | "learn-callouts-done"
    | "learn-open-shifts-done"
    | "learn-swaps-done"
    | "learn-census-done"
    | "learn-audit-done";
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

/** How the page of a finished step names the next one. */
const NEXT_LINES: Record<LearnStepKey, { message: string; linkLabel: string }> =
  {
    leave: {
      message: "Next: answer the practice leave.",
      linkLabel: "Go to Leave",
    },
    callouts: {
      message: "Next: handle the callout.",
      linkLabel: "Go to Callouts",
    },
    "open-shifts": {
      message: "Next: the open shift.",
      linkLabel: "Go to Open Shifts",
    },
    swaps: {
      message: "Next: review the shift swap.",
      linkLabel: "Go to Shift Swaps",
    },
    census: { message: "Next: adjust the census.", linkLabel: "Go to Census" },
    audit: {
      message: "Next: read the audit trail.",
      linkLabel: "Go to Audit Trail",
    },
  };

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
 * The S6 practice-loop nudge for a page. While the step of the page is not done
 * (`learnProgress`), it says what to do there; once it is, where to go next.
 * Any other page pulls the manager back to the current step. Assumes
 * practice.active.
 */
function getLearnNudge(
  pathname: string,
  practice: PracticeStatus,
  visits: LearnVisitFlags,
): Nudge | null {
  const { leaveA, leaveB, swap, ...made } = practice.items;
  const callout = made.generatedCallout;
  const openShift = made.generatedOpenShift;
  const progress = learnProgress(practice, visits);
  const steps = learnSteps(practice);
  /** The step this page teaches; a skipped one has none. */
  const here = steps.find((st) => pathname.startsWith(st.href));

  if (!here) {
    const step = steps.find((st) => st.key === progress.next);
    return step
      ? {
          message: `Practice in progress. Next: ${step.title}.`,
          href: step.href,
          linkLabel: `Go to ${step.title}`,
        }
      : null;
  }

  const say = (message: string, rest: Partial<Nudge> = {}): Nudge => ({
    message: `${message} Step ${here.order} of ${steps.length}.`,
    ...rest,
  });
  /** From a finished step to the next open one: after it, else one left out before. */
  const goOn = (what = "Done here."): Nudge => {
    const open = steps.filter((st) => !progress.done[st.key]);
    const next = open.find((st) => st.order > here.order) ?? open[0];
    if (!next)
      return say(
        "That's the whole daily loop. Remove your practice entries from the dashboard Learn card whenever you're ready.",
        { href: "/dashboard", linkLabel: "Back to Dashboard" },
      );
    const line = NEXT_LINES[next.key];
    return say(`${what} ${line.message}`, {
      href: next.href,
      linkLabel: line.linkLabel,
    });
  };
  /** A page whose example comes from a leave that is not approved yet. */
  const afterLeave = (what: string, leave: PracticeLeave | null): Nudge =>
    say(
      `${what} appears here once you approve ${leave?.staffName ? `${leave.staffName}'s` : "the"} practice leave.`,
      { href: "/leave", linkLabel: NEXT_LINES.leave.linkLabel },
    );
  const threshold =
    (leaveA ?? leaveB ?? callout)?.thresholdDays ?? DEFAULT_THRESHOLD;
  /** Without a short-notice example the rule is said, not shown. */
  const sameWay = (where: string) =>
    `Leave approved within ${dayCount(threshold)} of the shift (a unit setting) ${where} in the same way.`;
  const done = progress.done[here.key];

  switch (here.key) {
    // Copy names the actual nurses and dates when the server knows them, so the
    // manager acts on the PRACTICE rows and not on a real request.
    case "leave": {
      if (done) {
        const became =
          leaveB?.status === "approved" && callout?.direct
            ? " That leave became an open shift."
            : "";
        if (progress.done.callouts || !callout)
          return goOn(`Done here.${became}`);
        const date = formatNudgeDate(callout.date);
        const line = callout.direct
          ? `Next: handle the callout. ${callout.staffName ?? "A nurse"} called in sick for ${date ? `the shift on ${date}` : "a coming shift"}.`
          : "Next: handle the callout you just created.";
        return say(`Done here.${became} ${line}`, {
          href: "/callouts",
          linkLabel: NEXT_LINES.callouts.linkLabel,
        });
      }
      const waitsA = leaveA?.status === "pending" ? leaveA : null;
      const waitsB = leaveB?.status === "pending" ? leaveB : null;
      if (waitsA) {
        const date = formatNudgeDate(waitsA.date);
        const inside = `${date && waitsA.staffName ? `the shift on ${date}` : "the shift"} is inside your ${threshold}-day callout threshold (a unit setting), so approving creates a callout.`;
        if (!waitsA.staffName)
          return say(
            `${waitsB ? "Two [PRACTICE] requests below. Approve the short-notice one first" : "Approve the short-notice [PRACTICE] request below"}: ${inside}`,
          );
        const then = waitsB?.staffName
          ? ` Then approve ${waitsB.staffName}'s.`
          : "";
        return say(
          `Approve ${waitsA.staffName}'s PRACTICE request${waitsB ? " first" : ""}: ${inside}${then}`,
        );
      }
      const beyond = dayCount(waitsB?.thresholdDays ?? threshold);
      if (leaveA?.status === "approved")
        return say(
          `That shift just became a callout (within ${dayCount(threshold)} of the shift, your unit's callout threshold). Now approve ${waitsB?.staffName ? `${waitsB.staffName}'s planned PRACTICE leave` : "the planned leave"} too. It is beyond ${beyond}, so it becomes an open shift instead.`,
        );
      const date = formatNudgeDate(waitsB?.date);
      return say(
        `Approve ${waitsB?.staffName ? `${waitsB.staffName}'s planned PRACTICE leave` : "the planned [PRACTICE] leave"}. ${date ? `The shift on ${date}` : "The shift"} is more than ${beyond} away, so approving creates an open shift. ${sameWay("goes to Callouts")}`,
      );
    }

    case "callouts": {
      if (!callout)
        return done
          ? goOn(
              "No callout came, because the practice leave was not approved.",
            )
          : afterLeave("The practice callout", leaveA);
      if (done)
        return goOn(
          callout.status === "open"
            ? "The practice callout is still open."
            : undefined,
        );
      const date = formatNudgeDate(callout.date);
      const origin = callout.direct
        ? `${callout.staffName ?? "A nurse"} called in sick for ${date ? `the shift on ${date}` : "a coming shift"} (PRACTICE).`
        : `${callout.staffName ? `${callout.staffName}'s PRACTICE callout` : "The PRACTICE callout"} came from the leave you approved.`;
      return say(
        `${origin} Press Find Replacement on it, review the ranked candidates and assign one.${callout.direct ? ` ${sameWay("comes here")}` : ""}`,
        {
          action: "learn-callouts-done",
          actionLabel: "Move on without filling it",
        },
      );
    }

    case "open-shifts": {
      if (!openShift)
        return done
          ? goOn(
              "No open shift came, because the planned practice leave was not approved.",
            )
          : afterLeave("The practice open shift", leaveB);
      if (done)
        return goOn(
          OPEN_SHIFT_ACTED.includes(openShift.status)
            ? undefined
            : "The practice open shift is still open.",
        );
      const origin = `The PRACTICE open shift came from ${leaveB?.staffName ? `${leaveB.staffName}'s` : "the"} planned leave. It is more than ${dayCount(leaveB?.thresholdDays ?? threshold)} away, so you have time to plan.`;
      return say(
        `${origin} Press Review on it, look at the candidates and assign one.`,
        {
          action: "learn-open-shifts-done",
          actionLabel: "Move on without filling it",
        },
      );
    }

    case "swaps": {
      if (done || !swap)
        return goOn(
          swap?.status === "pending"
            ? "The practice swap is still waiting."
            : undefined,
        );
      if (swap.blocked)
        return say(
          `This swap cannot be approved now, because ${swap.blocked === "rule" ? "it would break a scheduling rule" : "one of its shifts has changed since"}. Deny it, or continue.`,
          { action: "learn-swaps-done", actionLabel: "Continue" },
        );
      const checked =
        "Compliance rules (60-hour caps, rest, competency) are checked automatically first.";
      return say(
        swap.requestingName && swap.targetName
          ? `${swap.requestingName} wants to trade with ${swap.targetName}. Approve or deny the PRACTICE swap. ${checked}`
          : `Approve or deny the [PRACTICE] swap below. ${checked}`,
      );
    }

    // The walkthrough stays until the manager says it is done.
    case "census":
      return done
        ? goOn()
        : say(
            "① Pick a date in your published schedule ② raise the census tier ③ watch required staffing change and the schedule flag new gaps. Set it back when you're done.",
            {
              action: "learn-census-done",
              actionLabel: "Done with census — continue",
            },
          );

    // The last step. The button returns the manager to the dashboard, where the
    // Learn card shows completion.
    case "audit":
      return done
        ? goOn()
        : say(
            `Everything you just did is recorded here automatically: the approvals, the callout${swap ? ", the swap" : ""}. This is your paper trail for state surveys and staffing disputes.`,
            {
              action: "learn-audit-done",
              actionLabel: "Finish tutorial — back to Dashboard",
            },
          );
  }
}

/**
 * What the manager reads after "Remove my practice entries". `kept` are the
 * sentences of what could not be put back; null when nothing was removed.
 */
export function practiceRemovedMessage(kept: string[] | null): {
  title: string;
  description: string;
  variant: "success" | "warning" | "error";
} {
  if (!kept)
    return {
      title: "Practice entries not removed.",
      description: "Something went wrong. Try again.",
      variant: "error",
    };
  return kept.length > 0
    ? {
        title: "Practice entries removed.",
        description: kept.join(" "),
        variant: "warning",
      }
    : {
        title: "Practice entries removed.",
        description: "Your schedule is back as it was.",
        variant: "success",
      };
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
