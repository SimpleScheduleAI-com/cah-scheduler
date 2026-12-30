/**
 * Unit tests for the pure First-Cycle Guide derivation (src/lib/onboarding/guide.ts).
 *
 * These lock the stage machine: the ordered, first-match-wins derivation and the
 * page-aware nudge copy. The key invariants under test are (1) S3/S4 key on the
 * *active* schedule's own assignments, not the global generatedCount, and (2) the
 * `celebrated` latch is sticky — unpublishing after the first publish never
 * resurrects the earlier stages.
 */

import { describe, it, expect } from "vitest";
import {
  deriveGuide,
  isPastStaffReview,
  getNudge,
  learnProgress,
  nextIncompleteStep,
  LEARN_STEPS,
  guideForSchedule,
  gettingStartedSteps,
  type OnboardingCounts,
  type GuideFlags,
  type PracticeStatus,
  type LearnVisitFlags,
} from "@/lib/onboarding/guide";

const noFlags: GuideFlags = {
  staffReviewed: false,
  celebrated: false,
  dismissed: false,
};

function counts(overrides: Partial<OnboardingCounts> = {}): OnboardingCounts {
  return {
    staffCount: 10,
    unitsCount: 2,
    scheduleCount: 0,
    generatedCount: 0,
    publishedCount: 0,
    activeSchedule: null,
    ...overrides,
  };
}

const draftEmpty = { id: "sch-1", status: "draft", hasAssignments: false };
const draftFilled = { id: "sch-1", status: "draft", hasAssignments: true };
const publishedSched = {
  id: "sch-1",
  status: "published",
  hasAssignments: true,
};

describe("deriveGuide — happy path per stage", () => {
  it("S0 when no staff", () => {
    const g = deriveGuide(counts({ staffCount: 0 }), noFlags);
    expect(g.stage).toBe("S0");
    expect(g.beaconHref).toBe("/setup");
  });

  it("S0 when no units", () => {
    const g = deriveGuide(counts({ unitsCount: 0 }), noFlags);
    expect(g.stage).toBe("S0");
    expect(g.beaconHref).toBe("/setup");
  });

  it("S1 when staff imported but not reviewed", () => {
    const g = deriveGuide(counts(), noFlags);
    expect(g.stage).toBe("S1");
    expect(g.beaconHref).toBe("/staff");
  });

  it("S2 when staff reviewed but no schedule", () => {
    const g = deriveGuide(counts({ scheduleCount: 0 }), {
      ...noFlags,
      staffReviewed: true,
    });
    expect(g.stage).toBe("S2");
    expect(g.beaconHref).toBe("/schedule");
  });

  it("S3 when active schedule exists but is empty (generate)", () => {
    const g = deriveGuide(
      counts({ scheduleCount: 1, activeSchedule: draftEmpty }),
      { ...noFlags, staffReviewed: true },
    );
    expect(g.stage).toBe("S3");
    expect(g.beaconHref).toBe("/schedule");
    expect(g.dot).toBe("generate");
    expect(g.activeScheduleId).toBe("sch-1");
  });

  it("S4 when active schedule is generated but not published (publish)", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        generatedCount: 1,
        activeSchedule: draftFilled,
      }),
      { ...noFlags, staffReviewed: true },
    );
    expect(g.stage).toBe("S4");
    expect(g.beaconHref).toBe("/schedule");
    expect(g.dot).toBe("publish");
  });

  it("S5 when first schedule published, not yet celebrated (celebration)", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }),
      { ...noFlags, staffReviewed: true },
    );
    expect(g.stage).toBe("S5");
    expect(g.showCelebration).toBe(true);
    expect(g.beaconHref).toBeNull();
  });

  it("S6 once celebrated (Learn card)", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }),
      { ...noFlags, staffReviewed: true, celebrated: true },
    );
    expect(g.stage).toBe("S6");
    expect(g.showLearn).toBe(true);
    expect(g.beaconHref).toBeNull();
  });

  it("S7 fallback: schedule exists but activeSchedule is null", () => {
    const g = deriveGuide(counts({ scheduleCount: 3, activeSchedule: null }), {
      ...noFlags,
      staffReviewed: true,
    });
    expect(g.stage).toBe("S7");
    expect(g.beaconHref).toBeNull();
    expect(g.dot).toBeNull();
  });
});

describe("deriveGuide — edge cases", () => {
  it("brand-new empty schedule while an older one has assignments → S3, not S4/S6", () => {
    // Global generatedCount is high (old schedule generated), but the *active*
    // (newest) schedule is empty → must land on generate this one.
    const g = deriveGuide(
      counts({
        scheduleCount: 2,
        generatedCount: 1,
        activeSchedule: draftEmpty,
      }),
      { ...noFlags, staffReviewed: true },
    );
    expect(g.stage).toBe("S3");
    expect(g.dot).toBe("generate");
  });

  it("manual assignments (no generator run) → S4 via hasAssignments", () => {
    // generatedCount stays 0 (generator never ran), but the active schedule has
    // manually-added assignments → publish stage.
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        generatedCount: 0,
        activeSchedule: draftFilled,
      }),
      { ...noFlags, staffReviewed: true },
    );
    expect(g.stage).toBe("S4");
    expect(g.dot).toBe("publish");
  });

  it("publish → unpublish with celebrated=true stays S6 (sticky latch)", () => {
    // Schedule was unpublished (status draft, publishedCount 0) but celebrated
    // latched → never resurrect S3/S4/S5.
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        publishedCount: 0,
        activeSchedule: draftFilled,
      }),
      { ...noFlags, staffReviewed: true, celebrated: true },
    );
    expect(g.stage).toBe("S6");
    expect(g.beaconHref).toBeNull();
  });

  it("flags reset + small counts returns to S0", () => {
    const g = deriveGuide(counts({ staffCount: 0, unitsCount: 0 }), noFlags);
    expect(g.stage).toBe("S0");
  });

  it("flags reset with imported data returns to S1", () => {
    const g = deriveGuide(counts(), noFlags);
    expect(g.stage).toBe("S1");
  });

  it("dismissed is exposed on the guide but derivation still runs", () => {
    // S5 must still latch even while dismissed so the celebration surface can
    // decide; dismissed only suppresses beacon/dot/nudge surfaces.
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }),
      { ...noFlags, staffReviewed: true, dismissed: true },
    );
    expect(g.dismissed).toBe(true);
    expect(g.stage).toBe("S5");
    expect(g.showCelebration).toBe(true);
  });
});

describe("deriveGuide — a later step implies staff were reviewed", () => {
  it("genuine staff-review step: imported, nothing created, not reviewed stays S1 with the staff nudge", () => {
    const g = deriveGuide(counts(), noFlags);
    expect(g.stage).toBe("S1");
    expect(getNudge(g.stage, "/dashboard", g.activeScheduleId)?.message).toBe(
      "Next: review your staff list.",
    );
  });

  it("published schedule without pressing 'Staff look good' is not S1 and shows no nudge on any page", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        generatedCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }),
      noFlags,
    );
    expect(g.stage).not.toBe("S1");
    expect(g.stage).toBe("S5");
    for (const path of ["/dashboard", "/staff", "/schedule", "/leave"]) {
      expect(getNudge(g.stage, path, g.activeScheduleId)).toBeNull();
    }
  });

  it("celebrated and published without the staff flag is S6 with no nudge", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }),
      { ...noFlags, celebrated: true },
    );
    expect(g.stage).toBe("S6");
    expect(getNudge(g.stage, "/dashboard", g.activeScheduleId)).toBeNull();
  });

  it("a created schedule moves past S1 even if the staff flag was never set", () => {
    const g = deriveGuide(
      counts({ scheduleCount: 1, activeSchedule: draftEmpty }),
      noFlags,
    );
    expect(g.stage).toBe("S3");
  });

  it("a generated schedule moves past S1 even if the staff flag was never set", () => {
    const g = deriveGuide(
      counts({
        scheduleCount: 1,
        generatedCount: 1,
        activeSchedule: draftFilled,
      }),
      noFlags,
    );
    expect(g.stage).toBe("S4");
  });
});

describe("getNudge — copy per stage/page", () => {
  it("S0 on /setup returns the import prompt", () => {
    const n = getNudge("S0", "/setup", null);
    expect(n?.message).toContain("Import your roster");
  });

  it("S1 on /staff returns the staff-reviewed confirmation action", () => {
    const n = getNudge("S1", "/staff", null);
    expect(n?.action).toBe("staff-reviewed");
    expect(n?.actionLabel).toBe("Staff look good — continue");
    // Confirmation nudge is an explicit action, not a passive link.
    expect(n?.href).toBeUndefined();
  });

  it("S2 on /staff points to create a schedule", () => {
    const n = getNudge("S2", "/staff", null);
    expect(n?.href).toBe("/schedule");
    expect(n?.linkLabel).toBe("Create schedule");
  });

  it("S1 on another page points back to staff", () => {
    const n = getNudge("S1", "/dashboard", null);
    expect(n?.href).toBe("/staff");
    expect(n?.linkLabel).toBe("Go to Staff");
  });

  it("S1 on /setup returns null", () => {
    expect(getNudge("S1", "/setup", null)).toBeNull();
  });

  it("S3 on the schedule detail page prompts Generate", () => {
    const n = getNudge("S3", "/schedule/sch-1", "sch-1");
    expect(n?.message).toContain("Generate Schedule");
  });

  it("S4 on a list/scenarios page links to the active schedule", () => {
    // No option on screen (1.38.1): the banner does not say there is one.
    expect(
      getNudge("S4", "/scenarios", "sch-9", null, undefined, false),
    ).toMatchObject({
      message: expect.stringMatching(/^A schedule is generated\. Choose/),
      href: "/schedule/sch-9",
    });
    const n = getNudge("S4", "/scenarios", "sch-9");
    expect(n?.href).toBe("/schedule/sch-9");
    expect(n?.linkLabel).toBe("Open schedule");
  });

  it("returns null for stages with no page-relevant copy", () => {
    expect(getNudge("S5", "/dashboard", null)).toBeNull();
    expect(getNudge("S6", "/schedule", null)).toBeNull();
    expect(getNudge("S7", "/schedule", null)).toBeNull();
  });
});

describe("consistency — nudge targets never contradict the beacon (S0–S4)", () => {
  const cases: {
    stage: "S0" | "S1" | "S2" | "S3" | "S4";
    o: OnboardingCounts;
    f: GuideFlags;
  }[] = [
    { stage: "S0", o: counts({ staffCount: 0 }), f: noFlags },
    { stage: "S1", o: counts(), f: noFlags },
    {
      stage: "S2",
      o: counts({ scheduleCount: 0 }),
      f: { ...noFlags, staffReviewed: true },
    },
    {
      stage: "S3",
      o: counts({ scheduleCount: 1, activeSchedule: draftEmpty }),
      f: { ...noFlags, staffReviewed: true },
    },
    {
      stage: "S4",
      o: counts({ scheduleCount: 1, activeSchedule: draftFilled }),
      f: { ...noFlags, staffReviewed: true },
    },
  ];

  it("every S0–S4 nudge href resolves to a real target and matches its stage", () => {
    for (const { stage, o, f } of cases) {
      const g = deriveGuide(o, f);
      expect(g.stage).toBe(stage);
      // A page where this stage has a link-bearing nudge: the href must be a
      // concrete route, never contradict the beacon by pointing "backwards".
      // S1 nudge on a neutral page points to /staff (== beacon).
      if (stage === "S1") {
        const n = getNudge(stage, "/dashboard", g.activeScheduleId);
        expect(n?.href).toBe(g.beaconHref);
      }
      // S4 nudge on scenarios points to the active schedule detail, which lives
      // under the beacon's /schedule surface.
      if (stage === "S4") {
        const n = getNudge(stage, "/scenarios", g.activeScheduleId);
        expect(n?.href).toBe(`/schedule/${g.activeScheduleId}`);
        expect(g.beaconHref).toBe("/schedule");
      }
    }
  });
});

// ===========================================================================
// LEARN-PHASE GUIDED LOOP (S6)
// ===========================================================================

const noVisits: LearnVisitFlags = {
  callouts: false,
  openShifts: false,
  census: false,
  audit: false,
};

function practiceStatus(
  overrides: Partial<PracticeStatus["items"]> = {},
  active = true,
): PracticeStatus {
  return {
    active,
    items: {
      leaveA: { id: "la", status: "pending" },
      leaveB: { id: "lb", status: "pending" },
      swap: { id: "sw", status: "pending" },
      generatedCallout: null,
      generatedOpenShift: null,
      ...overrides,
    },
  };
}

const celebrated: GuideFlags = {
  staffReviewed: true,
  celebrated: true,
  dismissed: false,
};
const s6Counts = counts({
  scheduleCount: 1,
  publishedCount: 1,
  activeSchedule: publishedSched,
});

describe("learnProgress — step completion mapping", () => {
  it("nothing done when practice fresh (all pending, no generated records)", () => {
    const p = learnProgress(practiceStatus(), noVisits);
    expect(p.completedCount).toBe(0);
    expect(p.next).toBe("leave");
    expect(p.allComplete).toBe(false);
  });

  it("leave step needs BOTH practice leaves approved", () => {
    const oneApproved = learnProgress(
      practiceStatus({ leaveA: { id: "la", status: "approved" } }),
      noVisits,
    );
    expect(oneApproved.done.leave).toBe(false);

    const bothApproved = learnProgress(
      practiceStatus({
        leaveA: { id: "la", status: "approved" },
        leaveB: { id: "lb", status: "approved" },
      }),
      noVisits,
    );
    expect(bothApproved.done.leave).toBe(true);
    expect(bothApproved.next).toBe("callouts");
  });

  it("callouts step: filled or closed, or the manager moved on", () => {
    // Exists but not visited and still open → not done.
    const notYet = learnProgress(
      practiceStatus({ generatedCallout: { id: "c", status: "open" } }),
      noVisits,
    );
    expect(notYet.done.callouts).toBe(false);

    // Moved on → done.
    const visited = learnProgress(
      practiceStatus({ generatedCallout: { id: "c", status: "open" } }),
      { ...noVisits, callouts: true },
    );
    expect(visited.done.callouts).toBe(true);

    // Acted on (status moved off "open") → done even without a visit flag.
    const acted = learnProgress(
      practiceStatus({ generatedCallout: { id: "c", status: "filled" } }),
      noVisits,
    );
    expect(acted.done.callouts).toBe(true);
  });

  it("open-shifts step: acted on", () => {
    const notYet = learnProgress(
      practiceStatus({
        generatedOpenShift: { id: "o", status: "pending_approval" },
      }),
      noVisits,
    );
    expect(notYet.done["open-shifts"]).toBe(false);

    const acted = learnProgress(
      practiceStatus({ generatedOpenShift: { id: "o", status: "filled" } }),
      noVisits,
    );
    expect(acted.done["open-shifts"]).toBe(true);
  });

  it("swap step done once the swap is no longer pending", () => {
    expect(
      learnProgress(
        practiceStatus({ swap: { id: "sw", status: "approved" } }),
        noVisits,
      ).done.swaps,
    ).toBe(true);
    expect(
      learnProgress(
        practiceStatus({ swap: { id: "sw", status: "denied" } }),
        noVisits,
      ).done.swaps,
    ).toBe(true);
    expect(
      learnProgress(
        practiceStatus({ swap: { id: "sw", status: "pending" } }),
        noVisits,
      ).done.swaps,
    ).toBe(false);
  });

  it("census + audit steps are done with their buttons", () => {
    const p = learnProgress(practiceStatus(), {
      ...noVisits,
      census: true,
      audit: true,
    });
    expect(p.done.census).toBe(true);
    expect(p.done.audit).toBe(true);
  });

  it("all six complete → allComplete, next null", () => {
    const p = learnProgress(
      practiceStatus({
        leaveA: { id: "la", status: "approved" },
        leaveB: { id: "lb", status: "approved" },
        generatedCallout: { id: "c", status: "filled" },
        generatedOpenShift: { id: "o", status: "filled" },
        swap: { id: "sw", status: "approved" },
      }),
      { callouts: true, openShifts: true, census: true, audit: true },
    );
    expect(p.completedCount).toBe(6);
    expect(p.allComplete).toBe(true);
    expect(p.next).toBeNull();
  });

  it("nextIncompleteStep walks the ordered steps", () => {
    // leave done → next callouts
    expect(
      nextIncompleteStep(
        practiceStatus({
          leaveA: { id: "la", status: "approved" },
          leaveB: { id: "lb", status: "approved" },
        }),
        noVisits,
      ),
    ).toBe("callouts");
  });
});

describe("deriveGuide S6 — beacon points at the next incomplete step", () => {
  it("practice not started → beacon points at the dashboard Learn card", () => {
    const g = deriveGuide(
      s6Counts,
      celebrated,
      practiceStatus({}, false),
      noVisits,
    );
    expect(g.stage).toBe("S6");
    expect(g.beaconHref).toBe("/dashboard");
  });

  it("practice active, nothing done → beacon at /leave (step 1)", () => {
    const g = deriveGuide(s6Counts, celebrated, practiceStatus(), noVisits);
    expect(g.beaconHref).toBe("/leave");
  });

  it("beacon advances to /callouts after both leaves approved", () => {
    const g = deriveGuide(
      s6Counts,
      celebrated,
      practiceStatus({
        leaveA: { id: "la", status: "approved" },
        leaveB: { id: "lb", status: "approved" },
        generatedCallout: { id: "c", status: "open" },
      }),
      noVisits,
    );
    expect(g.beaconHref).toBe("/callouts");
  });

  it("all steps complete → no beacon", () => {
    const g = deriveGuide(
      s6Counts,
      celebrated,
      practiceStatus({
        leaveA: { id: "la", status: "approved" },
        leaveB: { id: "lb", status: "approved" },
        generatedCallout: { id: "c", status: "filled" },
        generatedOpenShift: { id: "o", status: "filled" },
        swap: { id: "sw", status: "approved" },
      }),
      { callouts: true, openShifts: true, census: true, audit: true },
    );
    expect(g.beaconHref).toBeNull();
  });

  it("every LEARN_STEPS href is a real route the beacon can point at", () => {
    for (const step of LEARN_STEPS) {
      expect(step.href.startsWith("/")).toBe(true);
    }
    expect(LEARN_STEPS.map((s) => s.key)).toEqual([
      "leave",
      "callouts",
      "open-shifts",
      "swaps",
      "census",
      "audit",
    ]);
  });
});

describe("getNudge S6 — practice-aware copy per page", () => {
  it("suppressed entirely when practice is not active", () => {
    expect(
      getNudge("S6", "/leave", null, practiceStatus({}, false), noVisits),
    ).toBeNull();
    expect(getNudge("S6", "/leave", null, null, noVisits)).toBeNull();
  });

  it("/leave before any approval prompts the short-notice one first with the 7-day threshold framing", () => {
    const n = getNudge("S6", "/leave", null, practiceStatus(), noVisits);
    expect(n?.message).toContain("short-notice");
    expect(n?.message).toContain("7-day callout threshold");
    expect(n?.message).toContain("Step 1 of 6");
  });

  it("/leave after Leave A approved explains the callout and points at the planned leave", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({ leaveA: { id: "la", status: "approved" } }),
      noVisits,
    );
    expect(n?.message).toContain("callout");
    expect(n?.message).toContain("open shift");
  });

  it("/leave after both approved points to Callouts", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({
        leaveA: { id: "la", status: "approved" },
        leaveB: { id: "lb", status: "approved" },
      }),
      noVisits,
    );
    expect(n?.href).toBe("/callouts");
    expect(n?.linkLabel).toBe("Go to Callouts");
  });

  it("a wander page during S6 pulls the manager to the current step", () => {
    const n = getNudge("S6", "/staff", null, practiceStatus(), noVisits);
    expect(n?.message).toContain("Practice in progress");
    expect(n?.href).toBe("/leave"); // next incomplete step
  });

  it("/census nudge teaches the tier lever, then advances to audit once visited", () => {
    const before = getNudge("S6", "/census", null, practiceStatus(), noVisits);
    expect(before?.message).toContain("census tier");
    const after = getNudge("S6", "/census", null, practiceStatus(), {
      ...noVisits,
      census: true,
    });
    expect(after?.href).toBe("/audit");
  });

  it("/census walkthrough carries an explicit 'done' action (not auto-completed on visit)", () => {
    // The ①②③ walkthrough must stay on screen and offer an explicit completion
    // button — a mere-visit flag used to kill it instantly.
    const n = getNudge("S6", "/census", null, practiceStatus(), noVisits);
    expect(n?.action).toBe("learn-census-done");
    expect(n?.actionLabel).toBe("Done with census — continue");
    // ①②③ walkthrough copy is preserved.
    expect(n?.message).toContain("①");
    expect(n?.message).toContain("census tier");
  });

  it("/audit before completion offers the 'Finish tutorial' action (no dead end)", () => {
    const n = getNudge("S6", "/audit", null, practiceStatus(), noVisits);
    expect(n?.action).toBe("learn-audit-done");
    expect(n?.actionLabel).toBe("Finish tutorial — back to Dashboard");
    expect(n?.message).toContain("paper trail");
    expect(n?.message).toContain("Step 6 of 6");
  });

  it("/audit after completion points back to the dashboard, no action button", () => {
    const n = getNudge("S6", "/audit", null, allDone(), {
      ...noVisits,
      census: true,
      audit: true,
    });
    expect(n?.action).toBeUndefined();
    expect(n?.href).toBe("/dashboard");
    expect(n?.linkLabel).toBe("Back to Dashboard");
  });

  it("/audit finished with a step left out before: sends the manager to that step", () => {
    const n = getNudge("S6", "/audit", null, allDone({ swap: pendingSwap }), {
      ...noVisits,
      census: true,
      audit: true,
    });
    expect(n?.message).toBe(
      "Done here. Next: review the shift swap. Step 6 of 6.",
    );
    expect(n?.href).toBe("/swaps");
  });
});

const pendingSwap = {
  id: "sw",
  status: "pending",
  requestingName: "Ada Lin",
  targetName: "Ben Ortiz",
};
/** Every example acted on. */
const allDone = (over: Partial<PracticeStatus["items"]> = {}) =>
  practiceStatus({
    leaveA: { id: "la", status: "approved" },
    leaveB: { id: "lb", status: "approved" },
    generatedCallout: { id: "c", status: "filled" },
    generatedOpenShift: { id: "o", status: "filled" },
    swap: { ...pendingSwap, status: "approved" },
    ...over,
  });

describe("a banner says what to do on its page until that is done", () => {
  const leaveOf = (staffName: string, date: string) => ({
    id: staffName,
    status: "pending",
    staffName,
    date,
    thresholdDays: 7,
  });
  /** Both ways practice can start, before the manager does anything. */
  const START: Record<string, PracticeStatus["items"]> = {
    "a shift inside the threshold": {
      leaveA: leaveOf("Ann Out", "2026-03-04"),
      leaveB: leaveOf("Pat Plan", "2026-03-11"),
      swap: pendingSwap,
      generatedCallout: null,
      generatedOpenShift: null,
    },
    "a schedule that starts later": {
      leaveA: null,
      leaveB: leaveOf("Pat Plan", "2026-03-11"),
      swap: pendingSwap,
      generatedCallout: {
        ...leaveOf("Ann Out", "2026-03-10"),
        status: "open",
        direct: true,
      },
      generatedOpenShift: null,
    },
  };
  const NEXT = {
    callouts: "Next: handle the callout",
    open: "Done here. Next: the open shift. Step 2 of 6.",
    swaps: "Done here. Next: review the shift swap. Step 3 of 6.",
    census: "Done here. Next: adjust the census. Step 4 of 6.",
    audit: "Done here. Next: read the audit trail. Step 5 of 6.",
  };

  it.each(Object.entries(START))("%s", (path, items) => {
    const later = !items.leaveA;
    let now = items;
    let visits: LearnVisitFlags = noVisits;
    const at = (page: string) =>
      getNudge("S6", page, null, { active: true, items: now }, visits);
    const text = (page: string) => at(page)?.message;

    // Before the leave is approved.
    expect(text("/leave")).toMatch(
      later
        ? /^Approve Pat Plan's planned PRACTICE leave\. .* Step 1 of 6\.$/
        : /^Approve Ann Out's PRACTICE request first: .* Then approve Pat Plan's\. Step 1 of 6\.$/,
    );
    if (!later)
      expect(at("/callouts")).toMatchObject({
        message:
          "The practice callout appears here once you approve Ann Out's practice leave. Step 2 of 6.",
        href: "/leave",
      });
    expect(at("/open-shifts")).toMatchObject({
      message:
        "The practice open shift appears here once you approve Pat Plan's practice leave. Step 3 of 6.",
      href: "/leave",
    });

    // Approved: the callout and the open shift are there, nothing done with them.
    now = {
      ...now,
      leaveA: now.leaveA && { ...now.leaveA, status: "approved" },
      leaveB: { ...now.leaveB!, status: "approved" },
      generatedCallout: now.generatedCallout ?? {
        ...leaveOf("Ann Out", "2026-03-04"),
        status: "open",
      },
      generatedOpenShift: { id: "o", status: "pending_approval" },
    };
    expect(text("/leave")).toContain(NEXT.callouts);
    expect(text("/leave")).toMatch(/^Done here\. .* Step 1 of 6\.$/);
    expect(at("/callouts")).toEqual({
      message: later
        ? "Ann Out called in sick for the shift on Mar 10 (PRACTICE). Press Find Replacement on it, review the ranked candidates and assign one. Leave approved within 7 days of the shift (a unit setting) comes here in the same way. Step 2 of 6."
        : "Ann Out's PRACTICE callout came from the leave you approved. Press Find Replacement on it, review the ranked candidates and assign one. Step 2 of 6.",
      action: "learn-callouts-done",
      actionLabel: "Move on without filling it",
    });
    now = {
      ...now,
      generatedCallout: { ...now.generatedCallout!, status: "filled" },
    };
    expect(at("/callouts")).toMatchObject({
      message: NEXT.open,
      href: "/open-shifts",
    });

    for (const status of ["pending_approval", "no_candidates"]) {
      now = { ...now, generatedOpenShift: { id: "o", status } };
      expect(at("/open-shifts")).toEqual({
        message:
          "The PRACTICE open shift came from Pat Plan's planned leave. It is more than 7 days away, so you have time to plan. Press Review on it, look at the candidates and assign one. Step 3 of 6.",
        action: "learn-open-shifts-done",
        actionLabel: "Move on without filling it",
      });
    }
    now = { ...now, generatedOpenShift: { id: "o", status: "filled" } };
    expect(at("/open-shifts")).toMatchObject({
      message: NEXT.swaps,
      href: "/swaps",
    });

    expect(text("/swaps")).toBe(
      "Ada Lin wants to trade with Ben Ortiz. Approve or deny the PRACTICE swap. Compliance rules (60-hour caps, rest, competency) are checked automatically first. Step 4 of 6.",
    );
    now = { ...now, swap: { ...pendingSwap, status: "denied" } };
    expect(at("/swaps")).toMatchObject({
      message: NEXT.census,
      href: "/census",
    });

    expect(text("/census")).toMatch(/raise the census tier.* Step 5 of 6\.$/);
    visits = { ...visits, census: true };
    expect(at("/census")).toMatchObject({
      message: NEXT.audit,
      href: "/audit",
    });

    expect(text("/audit")).toMatch(/recorded here.* Step 6 of 6\.$/);
    visits = { ...visits, audit: true };
    expect(at("/audit")).toMatchObject({
      message:
        "That's the whole daily loop. Remove your practice entries from the dashboard Learn card whenever you're ready. Step 6 of 6.",
      href: "/dashboard",
    });
  });

  it("the manager moves on from what is still open", () => {
    const status = allDone({
      generatedCallout: { id: "c", status: "open" },
      generatedOpenShift: { id: "o", status: "pending_approval" },
      swap: pendingSwap,
    });
    const moved = {
      ...noVisits,
      callouts: true,
      openShifts: true,
      swaps: true,
    };
    const at = (page: string) =>
      getNudge("S6", page, null, status, moved)?.message;
    expect(at("/callouts")).toBe(
      "The practice callout is still open. Next: adjust the census. Step 2 of 6.",
    );
    expect(at("/open-shifts")).toMatch(
      /^The practice open shift is still open/,
    );
    expect(at("/swaps")).toMatch(/^The practice swap is still waiting/);
    expect(learnProgress(status, moved).next).toBe("census");
  });

  it("a practice leave that was denied: nothing waits for its callout or open shift", () => {
    const status = practiceStatus({
      leaveA: { id: "la", status: "denied" },
      leaveB: { id: "lb", status: "denied" },
      swap: pendingSwap,
    });
    const at = (page: string) =>
      getNudge("S6", page, null, status, noVisits)?.message;
    expect(at("/leave")).toBe(
      "Done here. Next: review the shift swap. Step 1 of 6.",
    );
    expect(at("/callouts")).toBe(
      "No callout came, because the practice leave was not approved. Next: review the shift swap. Step 2 of 6.",
    );
    expect(at("/open-shifts")).toBe(
      "No open shift came, because the planned practice leave was not approved. Next: review the shift swap. Step 3 of 6.",
    );
  });

  it("one leave answered, the other still waiting: asks only for that one", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({
        leaveA: leaveOf("Ann Out", "2026-03-04"),
        leaveB: { ...leaveOf("Pat Plan", "2026-03-11"), status: "approved" },
      }),
      noVisits,
    );
    expect(n?.message).toMatch(/^Approve Ann Out's PRACTICE request: /);
    expect(n?.message).not.toContain("Pat Plan");
  });

  it("a skipped step: its page points to the current step, and the others are numbered without it", () => {
    const status = {
      ...allDone({ leaveB: null, generatedOpenShift: null, swap: pendingSwap }),
      skipped: [{ step: "open-shifts" as const, why: "no shift" }],
    };
    const at = (page: string) =>
      getNudge("S6", page, null, status, noVisits)?.message;
    expect(at("/open-shifts")).toBe(
      "Practice in progress. Next: Review a shift swap.",
    );
    expect(at("/callouts")).toBe(
      "Done here. Next: review the shift swap. Step 2 of 5.",
    );
    expect(at("/swaps")).toContain("Step 3 of 5.");
  });

  it("a swap that can no longer be approved: says so, and lets the manager go on", () => {
    const at = (blocked: "rule" | "changed") =>
      getNudge(
        "S6",
        "/swaps",
        null,
        allDone({ swap: { ...pendingSwap, blocked } }),
        noVisits,
      );
    expect(at("rule")).toEqual({
      message:
        "This swap cannot be approved now, because it would break a scheduling rule. Deny it, or continue. Step 4 of 6.",
      action: "learn-swaps-done",
      actionLabel: "Continue",
    });
    expect(at("changed")?.message).toContain(
      "because one of its shifts has changed since",
    );
  });
});

describe("getNudge S6 — named practice copy (staffName present) with generic fallback", () => {
  it("/leave names both nurses and Leave A's date when the server join is present", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({
        leaveA: {
          id: "la",
          status: "pending",
          staffName: "Maria Gomez",
          date: "2026-07-10",
        },
        leaveB: {
          id: "lb",
          status: "pending",
          staffName: "James Park",
          date: "2026-07-20",
        },
      }),
      noVisits,
    );
    // Names the actual person and the shift date, marks it a PRACTICE request,
    // keeps the 7-day threshold framing, and points at the second nurse next.
    expect(n?.message).toContain(
      "Approve Maria Gomez's PRACTICE request first",
    );
    expect(n?.message).toContain(
      "the shift on Jul 10 is inside your 7-day callout threshold",
    );
    expect(n?.message).toContain("Then approve James Park's.");
    expect(n?.message).toContain("Step 1 of 6");
  });

  it("/leave falls back to the generic short-notice copy when names are absent (older data)", () => {
    const n = getNudge("S6", "/leave", null, practiceStatus(), noVisits);
    expect(n?.message).toContain("short-notice");
    expect(n?.message).toContain("7-day callout threshold");
    expect(n?.message).not.toContain("PRACTICE request first");
  });

  it("/leave after Leave A approved names Leave B's nurse when present", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({
        leaveA: {
          id: "la",
          status: "approved",
          staffName: "Maria Gomez",
          date: "2026-07-10",
        },
        leaveB: {
          id: "lb",
          status: "pending",
          staffName: "James Park",
          date: "2026-07-20",
        },
      }),
      noVisits,
    );
    expect(n?.message).toContain(
      "Now approve James Park's planned PRACTICE leave too",
    );
    expect(n?.message).toContain("open shift");
  });

  it("/leave after Leave A approved falls back to generic when Leave B name absent", () => {
    const n = getNudge(
      "S6",
      "/leave",
      null,
      practiceStatus({ leaveA: { id: "la", status: "approved" } }),
      noVisits,
    );
    expect(n?.message).toContain("Now approve the planned leave too");
    expect(n?.message).toContain("open shift");
  });

  it("/swaps names the requesting and target nurses when present", () => {
    const n = getNudge(
      "S6",
      "/swaps",
      null,
      practiceStatus({
        swap: {
          id: "sw",
          status: "pending",
          requestingName: "Ada Lin",
          targetName: "Ben Ortiz",
        },
      }),
      noVisits,
    );
    expect(n?.message).toContain("Ada Lin wants to trade with Ben Ortiz");
    expect(n?.message).toContain("PRACTICE swap");
    expect(n?.message).toContain("Step 4 of 6");
  });

  it("/swaps falls back to the generic PRACTICE-swap copy when names are absent", () => {
    const n = getNudge("S6", "/swaps", null, practiceStatus(), noVisits);
    expect(n?.message).toContain("[PRACTICE] swap");
    expect(n?.message).not.toContain("wants to trade with");
  });
});

describe("isPastStaffReview", () => {
  const none = { scheduleCount: 0, generatedCount: 0, publishedCount: 0 };

  it("is false with no flags and no later step", () => {
    expect(isPastStaffReview(noFlags, none)).toBe(false);
  });

  it("is true once the manager pressed the Staff page button", () => {
    expect(isPastStaffReview({ ...noFlags, staffReviewed: true }, none)).toBe(
      true,
    );
  });

  it("is true when a later step proves the review is behind them", () => {
    expect(isPastStaffReview(noFlags, { ...none, scheduleCount: 1 })).toBe(
      true,
    );
    expect(isPastStaffReview(noFlags, { ...none, generatedCount: 1 })).toBe(
      true,
    );
    expect(isPastStaffReview(noFlags, { ...none, publishedCount: 1 })).toBe(
      true,
    );
    expect(isPastStaffReview({ ...noFlags, celebrated: true }, none)).toBe(
      true,
    );
  });

  it("agrees with deriveGuide: S1 exactly when not past the review", () => {
    expect(deriveGuide(counts(), noFlags).stage).toBe("S1");
    expect(deriveGuide(counts({ scheduleCount: 1 }), noFlags).stage).not.toBe(
      "S1",
    );
  });
});

describe("guideForSchedule — the page speaks of the schedule that is open", () => {
  const of = (
    active: OnboardingCounts["activeSchedule"],
    open: { status: string; hasAssignments: boolean },
  ) => {
    const guide = guideForSchedule(
      deriveGuide(counts({ scheduleCount: 2, activeSchedule: active }), {
        ...noFlags,
        staffReviewed: true,
      }),
      open,
    );
    return {
      dot: guide.dot,
      message: getNudge(guide.stage, "/schedule/other", "sch-1")?.message,
    };
  };

  it("does not ask to generate a filled schedule while another one is empty", () => {
    const { dot, message } = of(draftEmpty, draftFilled);
    expect(message).not.toContain("Generate Schedule");
    expect(message).toContain("Publish");
    expect(dot).toBe("publish");
  });

  it("asks to generate an empty one while another one is filled", () => {
    const { dot, message } = of(draftFilled, draftEmpty);
    expect(message).toContain("Click Generate Schedule");
    expect(dot).toBe("generate");
  });

  it("says nothing on a published or an archived one", () => {
    for (const status of ["published", "archived"])
      expect(of(draftEmpty, { status, hasAssignments: true })).toEqual({
        dot: null,
        message: undefined,
      });
  });

  it("leaves the other stages alone", () => {
    const s0 = deriveGuide(counts({ staffCount: 0 }), noFlags);
    expect(guideForSchedule(s0, draftFilled)).toBe(s0);
  });
});

describe("every line is true for the page it is on (1.39.2)", () => {
  const reviewed = { ...noFlags, staffReviewed: true };
  const say = (
    path: string,
    active: OnboardingCounts["activeSchedule"],
    page: Parameters<typeof getNudge>[6],
    optionsShown = true,
  ) => {
    const app = deriveGuide(
      counts({ scheduleCount: 2, activeSchedule: active }),
      reviewed,
    );
    const guide = page?.open ? guideForSchedule(app, page.open) : app;
    return {
      dot: guide.dot,
      nudge: getNudge(
        guide.stage,
        path,
        guide.activeScheduleId,
        null,
        undefined,
        optionsShown,
        page,
      ),
    };
  };

  describe("an open schedule", () => {
    const open = (over: object) =>
      say("/schedule/a", draftEmpty, { open: { ...draftFilled, ...over } });

    it("with a rule that blocks publishing: to the list, not to Publish", () => {
      const { dot, nudge } = open({ blocking: 1, gaps: 2 });
      expect(nudge).toEqual({
        message:
          "1 issue must be fixed before you can publish. It is listed under the grid.",
        href: "#still-to-fix",
        linkLabel: "See it",
      });
      expect(dot).toBeNull();
      expect(open({ blocking: 3, gaps: 0 }).nudge?.message).toBe(
        "3 issues must be fixed before you can publish. They are listed under the grid.",
      );
    });

    it("with open gaps only: fill them, or publish with a reason", () => {
      const { dot, nudge } = open({ blocking: 0, gaps: 2 });
      expect(nudge?.message).toBe(
        "2 staffing gaps are still open. Fill them, or publish with a reason (at the top of this page).",
      );
      expect(nudge?.href).toBe("#still-to-fix");
      expect(dot).toBe("publish");
      expect(open({ blocking: 0, gaps: 1 }).nudge?.message).toContain(
        "1 staffing gap is still open. Fill it,",
      );
    });

    it("not checked yet: points at the button, claims nothing", () => {
      expect(open({}).nudge?.message).toBe(
        "Review the grid. The Publish button (at the top of this page) says what is left to do.",
      );
    });

    it("clean: review and publish", () => {
      const { dot, nudge } = open({ blocking: 0, gaps: 0 });
      expect(nudge?.message).toMatch(/^Review the grid, then hit Publish/);
      expect(dot).toBe("publish");
    });
  });

  describe("Schedule Variants", () => {
    it("a generated schedule is not asked to be generated", () => {
      const { nudge } = say("/scenarios", draftEmpty, {
        open: { ...draftFilled, id: "a", blocking: 0, gaps: 0 },
      });
      expect(nudge?.message).toBe(
        "This schedule is generated. See its options below, then open it to review and publish it.",
      );
      expect(nudge?.href).toBe("/schedule/a");
    });
    it("filled by hand, without options, it does not speak of options", () => {
      const { nudge } = say(
        "/scenarios",
        draftEmpty,
        { open: { ...draftFilled, id: "a", blocking: 0, gaps: 1 } },
        false,
      );
      expect(nudge?.message).toBe(
        "This schedule has staff on it. Open it to review and publish it.",
      );
    });
    it("locked: says that something must be fixed first (1.40.2)", () => {
      const at = (blocking: number, optionsShown = true) =>
        say(
          "/scenarios",
          draftEmpty,
          { open: { ...draftFilled, id: "a", blocking, gaps: 2 } },
          optionsShown,
        ).nudge;
      expect(at(1)).toEqual({
        message:
          "This schedule is generated, but 1 issue must be fixed before you can publish it. See its options below, then open it to fix it.",
        href: "/schedule/a",
        linkLabel: "Open schedule",
      });
      expect(at(2)?.message).toContain("2 issues must be fixed before");
      expect(at(2)?.message).toContain("open it to fix them.");
      expect(at(1, false)?.message).toBe(
        "This schedule has staff on it, but 1 issue must be fixed before you can publish it. Open it to fix it.",
      );
    });
    it("not checked yet: does not say that it can be published", () => {
      const at = (optionsShown: boolean) =>
        say(
          "/scenarios",
          draftEmpty,
          { open: { ...draftFilled, id: "a" } },
          optionsShown,
        ).nudge?.message;
      expect(at(true)).toBe(
        "This schedule is generated. See its options below, then open it to review it.",
      );
      expect(at(false)).toBe(
        "This schedule has staff on it. Open it to review it.",
      );
    });
    it("an empty one is, and a published one has no line", () => {
      expect(
        say("/scenarios", draftFilled, { open: { ...draftEmpty, id: "a" } })
          .nudge?.message,
      ).toMatch(/^Click Generate Schedule/);
      expect(
        say("/scenarios", draftEmpty, { open: publishedSched }).nudge,
      ).toBeNull();
    });
    it("with none chosen, to choose one", () => {
      expect(say("/scenarios", draftEmpty, {}).nudge?.message).toMatch(
        /^Select your schedule and click Generate/,
      );
    });
  });

  describe("the schedule list", () => {
    /** Each draft: empty, generated and free to publish, locked by so many issues, or not checked. */
    const list = (...drafts: (boolean | number | "unchecked")[]) =>
      say("/schedule", draftEmpty, {
        drafts: drafts.map((d, i) => ({
          id: `s${i}`,
          name: `Unit ${i}`,
          hasAssignments: d !== false,
          blocking: d === "unchecked" ? undefined : Number(d === true ? 0 : d),
        })),
      }).nudge;

    it("locked: says that something must be fixed first (1.40.2)", () => {
      expect(list(1)).toEqual({
        message:
          "Your schedule is generated, but 1 issue must be fixed before you can publish it. Open it to fix it.",
        href: "/schedule/s0",
        linkLabel: "Open schedule",
      });
      expect(list(true, 2)).toEqual({
        message:
          "Your schedules are generated, but Unit 1 has 2 issues that must be fixed before you can publish it. Open each one to review it.",
        href: "/schedule/s1",
        linkLabel: "Open Unit 1",
      });
      expect(list(1, 2, true)).toEqual({
        message:
          "Your schedules are generated, but 2 of them (Unit 0, Unit 1) have issues that must be fixed before you can publish them. Open each one to review it.",
      });
    });
    it("not checked yet: does not say that they can be published", () => {
      expect(list("unchecked")?.message).toBe(
        "Your schedule is generated. Open it to review it.",
      );
      expect(list(true, "unchecked")?.message).toBe(
        "Your schedules are generated. Open each one to review it.",
      );
      expect(getNudge("S4", "/schedule", "a")?.message).toBe(
        "Your schedule is generated. Open it to review it.",
      );
    });

    it("all empty, one or several", () => {
      expect(list(false)?.message).toBe(
        "Open your schedule below, then click Generate Schedule.",
      );
      expect(list(false, false)?.message).toBe(
        "Open a schedule below, then click Generate Schedule.",
      );
    });
    it("all generated, one or several", () => {
      expect(list(true)).toEqual({
        message:
          "Your schedule is generated. Open it to review and publish it.",
        href: "/schedule/s0",
        linkLabel: "Open schedule",
      });
      expect(list(true, true)).toEqual({
        message:
          "Your schedules are generated. Open each one to review and publish it.",
      });
    });
    it("some of each: names the empty one and leaves the other alone", () => {
      expect(list(true, false)).toEqual({
        message:
          "Unit 1 has nothing generated yet: open it and click Generate Schedule. The rest are ready to review.",
        href: "/schedule/s1",
        linkLabel: "Open Unit 1",
      });
      expect(list(true, false, false)?.message).toBe(
        "2 schedules have nothing generated yet: open them and click Generate Schedule. The rest are ready to review.",
      );
    });
  });
});

describe("gettingStartedSteps", () => {
  const reviewed = { ...noFlags, staffReviewed: true };
  const ticks = (o: Partial<OnboardingCounts>, flags = reviewed) =>
    gettingStartedSteps(counts(o), flags).map(
      (s) => `${s.done ? "x" : "-"} ${s.label}`,
    );

  it("no data, then staff only", () => {
    expect(ticks({ staffCount: 0, unitsCount: 0 }, noFlags)).toEqual([
      "- Import your staff roster",
      "- Review your staff",
      "- Set up units & rules",
      "- Create a schedule period",
      "- Generate the schedule",
      "- Review and publish it",
    ]);
    expect(ticks({}, noFlags).slice(0, 3)).toEqual([
      "x Import your staff roster",
      "- Review your staff",
      "x Set up units & rules",
    ]);
  });

  it("a schedule that is empty, then generated", () => {
    expect(ticks({ scheduleCount: 1, activeSchedule: draftEmpty })[4]).toBe(
      "- Generate the schedule",
    );
    const generated = { scheduleCount: 1, generatedCount: 1 };
    expect(ticks({ ...generated, activeSchedule: draftFilled })).toEqual([
      "x Import your staff roster",
      "x Review your staff",
      "x Set up units & rules",
      "x Create a schedule period",
      "x Generate the schedule",
      "- Review and publish it",
    ]);
  });

  it("one generated and one empty: both are said, and publishing leads to the list", () => {
    const steps = gettingStartedSteps(
      counts({
        scheduleCount: 2,
        generatedCount: 1,
        activeSchedule: draftEmpty,
      }),
      reviewed,
    );
    expect(steps.slice(4)).toEqual([
      { label: "Generate the first schedule", done: true, href: "/schedule" },
      {
        label: "Generate the schedule that is still empty",
        done: false,
        href: "/schedule/sch-1",
      },
      {
        label: "Review and publish what is generated",
        done: false,
        href: "/schedule",
      },
    ]);
  });

  it("published", () => {
    expect(
      ticks({
        scheduleCount: 1,
        generatedCount: 1,
        publishedCount: 1,
        activeSchedule: publishedSched,
      }).every((t) => t.startsWith("x")),
    ).toBe(true);
  });

  it("published once is not published now: the last steps do not stay ticked (1.41.7)", () => {
    const celebrated = { ...reviewed, celebrated: true };
    // Every schedule deleted since.
    expect(ticks({}, celebrated).slice(3)).toEqual([
      "- Create a schedule period",
      "- Generate the schedule",
      "- Review and publish it",
    ]);
    // Unpublished: the draft is there and still filled.
    expect(
      ticks(
        { scheduleCount: 1, generatedCount: 1, activeSchedule: draftFilled },
        celebrated,
      ).slice(3),
    ).toEqual([
      "x Create a schedule period",
      "x Generate the schedule",
      "- Review and publish it",
    ]);
  });
});
