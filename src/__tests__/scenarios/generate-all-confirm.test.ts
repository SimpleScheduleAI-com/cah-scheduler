/**
 * "Generate all units" asks before it replaces work: when any unit it would
 * generate already has assignments, the manager is asked first, with the units
 * and their assignment counts listed; with none it starts at once.
 */
import { describe, it, expect } from "vitest";
import {
  CANNOT_CHECK_MESSAGE,
  CONFIRM_BODY,
  CONFIRM_TITLE,
  assignmentsText,
  closesRequestsText,
  decideGenerate,
  decideGenerateAll,
  membersToConfirm,
  type WaitingRequests,
} from "@/lib/scenarios/generate-all-confirm";
import { memberStatusLabel, noOptionsWords } from "@/lib/scenarios/group-view";

describe("membersToConfirm", () => {
  it("starts at once (null) when no unit has assignments", () => {
    expect(
      membersToConfirm([
        { name: "Med-Surg A", assignmentCount: 0 },
        { name: "ICU A", assignmentCount: 0 },
      ]),
    ).toBeNull();
  });

  it("lists every unit the run replaces, with its count, when one of them has assignments", () => {
    expect(
      membersToConfirm([
        { name: "Med-Surg A", assignmentCount: 0 },
        { name: "ICU A", assignmentCount: 42 },
      ]),
    ).toEqual([
      { name: "Med-Surg A", assignmentCount: 0 },
      { name: "ICU A", assignmentCount: 42 },
    ]);
  });

  it("leaves out a unit that is skipped or already generating: the run does not replace it", () => {
    expect(
      membersToConfirm([
        { name: "Med-Surg A", assignmentCount: 5, skipped: "no staff" },
        { name: "ICU A", assignmentCount: 7, job: { status: "running" } },
        { name: "ER A", assignmentCount: 0 },
      ]),
    ).toBeNull();
    expect(
      membersToConfirm([
        { name: "Med-Surg A", assignmentCount: 5, skipped: "no staff" },
        { name: "ICU A", assignmentCount: 7, job: { status: "completed" } },
      ]),
    ).toEqual([{ name: "ICU A", assignmentCount: 7 }]);
  });

  it("says what the dialog says", () => {
    expect(CONFIRM_TITLE).toBe("Generate all units for these dates?");
    expect(CONFIRM_BODY).toBe(
      "This replaces the current schedule of every unit listed, including any changes made by hand and any option you applied. The current schedules are cleared first: a unit that then cannot be generated is left empty.",
    );
    expect(assignmentsText(42)).toBe("42 assignments");
    expect(assignmentsText(1)).toBe("1 assignment");
  });
});

const waiting = (over: Partial<WaitingRequests> = {}): WaitingRequests => ({
  swaps: 0,
  callouts: 0,
  openShifts: 0,
  raisedHands: 0,
  ...over,
});

describe("closesRequestsText (1.40.2, by kind 1.41.7)", () => {
  const said = (over: Partial<WaitingRequests>) =>
    closesRequestsText([{ waitingRequests: waiting(over) }]);
  it.each([
    [{}, null],
    [
      { swaps: 1 },
      "This closes 1 request still waiting on this schedule: 1 shift swap. In the nurse app, each nurse in a swap is told.",
    ],
    [
      { callouts: 2 },
      "This closes 2 requests still waiting on this schedule: 2 callouts. No nurse gets a message about it.",
    ],
    [
      { openShifts: 1 },
      "This closes 1 request still waiting on this schedule: 1 open shift. No nurse gets a message about it.",
    ],
    [
      { openShifts: 1, raisedHands: 2 },
      "This closes 1 request still waiting on this schedule: 1 open shift. In the nurse app, each nurse who raised a hand is told.",
    ],
    [
      { swaps: 1, callouts: 2, openShifts: 1, raisedHands: 1 },
      "This closes 4 requests still waiting on this schedule: 1 shift swap, 2 callouts and 1 open shift. In the nurse app, each nurse in a swap and each nurse who raised a hand is told.",
    ],
  ])("%j", (over, text) => expect(said(over)).toBe(text));

  it("several units are added up; an unknown count says nothing", () => {
    expect(closesRequestsText([{}])).toBeNull();
    expect(
      closesRequestsText([
        { waitingRequests: waiting({ callouts: 2 }) },
        { waitingRequests: waiting({ callouts: 1 }) },
      ]),
    ).toMatch(
      /^This closes 3 requests still waiting on these schedules: 3 callouts\./,
    );
  });
  it("counts only the units this press replaces", () => {
    const lines = membersToConfirm([
      {
        name: "Med-Surg",
        assignmentCount: 5,
        waitingRequests: waiting({ swaps: 1 }),
      },
      {
        name: "ICU",
        assignmentCount: 5,
        waitingRequests: waiting({ swaps: 4 }),
        skipped: "x",
      },
    ]);
    expect(closesRequestsText(lines!)).toMatch(/^This closes 1 request still/);
  });
  it("a draft with nobody on it but a request waiting on it is asked about", () => {
    const empty = { assignmentCount: 0, waitingRequests: waiting() };
    const asks = { ...empty, waitingRequests: waiting({ callouts: 1 }) };
    expect(membersToConfirm([{ name: "ICU", ...empty }])).toBeNull();
    expect(membersToConfirm([{ name: "ICU", ...asks }])).toHaveLength(1);
    expect(decideGenerate({ status: "draft", ...empty })).toBe("start");
    expect(decideGenerate({ status: "draft", ...asks })).toBe("ask");
  });
});

describe("decideGenerateAll", () => {
  it("cannot-check when the lookup failed: nothing is started, not even with no data", () => {
    expect(decideGenerateAll(null)).toEqual({ action: "cannot-check" });
    expect(CANNOT_CHECK_MESSAGE).toBe(
      "Could not check what would be replaced. Try again.",
    );
  });

  it("an empty list that did come back is not a failed lookup: it starts", () => {
    expect(decideGenerateAll([])).toEqual({ action: "start" });
  });

  it("asks, with the lines, when the lookup is ok and a unit has assignments", () => {
    expect(
      decideGenerateAll([
        { name: "Med-Surg A", assignmentCount: 0 },
        { name: "ICU A", assignmentCount: 3 },
      ]),
    ).toEqual({
      action: "ask",
      lines: [
        { name: "Med-Surg A", assignmentCount: 0 },
        { name: "ICU A", assignmentCount: 3 },
      ],
    });
  });

  it("starts when the lookup is ok and nothing would be replaced", () => {
    expect(
      decideGenerateAll([
        { name: "Med-Surg A", assignmentCount: 0 },
        { name: "ICU A", assignmentCount: 0 },
      ]),
    ).toEqual({ action: "start" });
  });
});

describe("noOptionsWords (1.40.2)", () => {
  type Status = "pending" | "running" | "completed" | "failed";
  const words = (own: Status | null, other: Status | null) =>
    noOptionsWords(
      [
        { scheduleId: "ms", unit: "Med-Surg", job: other && { status: other } },
        { scheduleId: "icu", unit: "ICU", job: own && { status: own } },
      ],
      "icu",
    );
  it("a unit waiting its turn, or being generated, is not asked to be generated", () => {
    expect(words("pending", "running")).toEqual({
      heading: "ICU is waiting its turn",
      text: "Its options appear here when the run is over.",
    });
    expect(words("running", "completed")).toEqual({
      heading: "ICU is being generated now",
      text: "Its options appear here when the run is over.",
    });
  });
  it("done while the others go on", () => {
    expect(words("completed", "running").heading).toBe("ICU is generated");
  });
  it("no run under way: press Generate", () => {
    for (const own of [null, "completed", "failed"] as const)
      expect(words(own, "completed")).toEqual({
        heading: "No schedule options yet",
        text: "Press Generate Schedule above to make them.",
      });
    // Another unit is being generated by itself; this one has no job.
    expect(words(null, "running").heading).toBe("No schedule options yet");
  });
});

describe("memberStatusLabel", () => {
  const done = {
    status: "completed" as const,
    currentPhase: "Done",
    progress: 100,
  };
  it("a skipped unit reads Skipped, not the older job's Done", () => {
    expect(
      memberStatusLabel({
        skipped: "ICU has no staff who can work there.",
        job: done,
      }),
    ).toBe("Skipped");
    expect(
      memberStatusLabel({
        skipped: "ICU has no staff who can work there.",
        job: null,
      }),
    ).toBe("Skipped");
  });
  it("otherwise follows the job", () => {
    expect(memberStatusLabel({ skipped: null, job: null })).toBe(
      "Not generated",
    );
    expect(memberStatusLabel({ skipped: null, job: done })).toBe("Done");
    expect(
      memberStatusLabel({
        skipped: null,
        job: { status: "failed", currentPhase: "x", progress: 10 },
      }),
    ).toBe("Failed");
    expect(
      memberStatusLabel({
        skipped: null,
        job: { status: "running", currentPhase: "Building", progress: 40 },
      }),
    ).toBe("Building (40%)");
  });
});
