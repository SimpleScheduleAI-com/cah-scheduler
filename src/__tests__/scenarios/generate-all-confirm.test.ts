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
  closesRequestsLines,
  decideGenerate,
  decideGenerateAll,
  membersToConfirm,
  type WaitingCallout,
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

const called = (
  name: string,
  over: Partial<WaitingCallout> = {},
): WaitingCallout => ({
  name,
  date: "2027-02-27",
  shiftType: "night",
  onLeave: false,
  options: [],
  ...over,
});
const waiting = (over: Partial<WaitingRequests> = {}): WaitingRequests => ({
  swaps: 0,
  callouts: [],
  openShifts: 0,
  raisedHands: 0,
  ...over,
});

const closesText = (...args: Parameters<typeof closesRequestsLines>) =>
  closesRequestsLines(...args)?.join(" ") ?? null;

describe("closesRequestsLines (1.40.2, by kind 1.41.7)", () => {
  const said = (over: Partial<WaitingRequests>) =>
    closesText([{ waitingRequests: waiting(over) }]);
  it.each([
    [{}, null],
    [
      { swaps: 1 },
      "This closes 1 request still waiting on this schedule: 1 shift swap. In the nurse app, each nurse in a swap is told that the request was closed because the schedule was changed.",
    ],
    [
      { callouts: [called("Ann Lee")] },
      "This closes 1 request still waiting on this schedule: 1 callout. No nurse gets a message about it. Callout of Ann Lee (Sat, Feb 27, night): the new schedule does not know about the callout and may put Ann Lee on that shift again. Check that shift afterwards.",
    ],
    [
      { openShifts: 1 },
      "This closes 1 request still waiting on this schedule: 1 open shift. No nurse gets a message about it.",
    ],
    [
      { openShifts: 1, raisedHands: 2 },
      "This closes 1 request still waiting on this schedule: 1 open shift. In the nurse app, each nurse who raised a hand is told that the request was closed because the schedule was changed.",
    ],
    [
      {
        swaps: 1,
        callouts: [called("Ann Lee"), called("Bo Day", { onLeave: true })],
        openShifts: 1,
        raisedHands: 1,
      },
      "This closes 4 requests still waiting on this schedule: 1 shift swap, 2 callouts and 1 open shift. In the nurse app, each nurse in a swap and each nurse who raised a hand is told that the request was closed because the schedule was changed. Callout of Ann Lee (Sat, Feb 27, night): the new schedule does not know about the callout and may put Ann Lee on that shift again. Check that shift afterwards. Callout of Bo Day (Sat, Feb 27, night): Bo Day is on approved leave that day and is not put on that shift.",
    ],
  ])("%j", (over, text) => expect(said(over)).toBe(text));

  it("several units are added up; an unknown count says nothing", () => {
    expect(closesText([{}])).toBeNull();
    expect(
      closesText([
        {
          waitingRequests: waiting({
            callouts: [called("A B"), called("C D")],
          }),
        },
        { waitingRequests: waiting({ callouts: [called("E F")] }) },
      ]),
    ).toMatch(
      /^This closes 3 requests still waiting on these schedules: 3 callouts\./,
    );
  });
  it("Apply: says who comes back on the shift and who does not (1.41.8)", () => {
    const apply = (...callouts: WaitingCallout[]) =>
      closesRequestsLines([{ waitingRequests: waiting({ callouts }) }], "cost")!
        .slice(1)
        .join("\n");
    const on = (id: string, onShift: boolean, ...otherShifts: string[]) => ({
      options: [{ id, onShift, otherShifts }],
    });
    const has = on("cost", true);
    expect(apply(called("Laura Peterson", has))).toBe(
      "Callout of Laura Peterson (Sat, Feb 27, night): this option was made before the callout, so applying it puts Laura Peterson back on that shift. Log the callout again afterwards.",
    );
    const stays =
      "Callout of Laura Peterson (Sat, Feb 27, night): this option does not put Laura Peterson back on that shift.";
    expect(apply(called("Laura Peterson", on("fair", true)))).toBe(stays);
    expect(apply(called("Laura Peterson", { ...has, onLeave: true }))).toBe(
      stays,
    );
    expect(apply(...["A", "B", "C", "D", "E"].map((n) => called(n, has)))).toBe(
      "Callouts of A (Sat, Feb 27, night), B (Sat, Feb 27, night), C (Sat, Feb 27, night) and 2 more: this option was made before the callouts, so applying it puts these nurses back on those shifts. Log the callouts again afterwards.",
    );
  });
  it("Apply: says when the option has the nurse on another shift that day (1.41.9)", () => {
    const lines = (...callouts: WaitingCallout[]) =>
      closesRequestsLines(
        [{ waitingRequests: waiting({ callouts }) }],
        "cost",
      )!.slice(1);
    const on = (...otherShifts: string[]) => ({
      options: [
        { id: "fair", onShift: true, otherShifts: [] },
        { id: "cost", onShift: false, otherShifts },
      ],
    });
    expect(lines(called("Laura Peterson", on("day")))).toEqual([
      "Callout of Laura Peterson (Sat, Feb 27, night): this option does not put Laura Peterson back on that shift; it has Laura Peterson on the day shift that day instead.",
    ]);
    // On leave the nurse is taken off that shift too.
    expect(
      lines(called("Laura Peterson", { ...on("day"), onLeave: true })),
    ).toEqual([
      "Callout of Laura Peterson (Sat, Feb 27, night): this option does not put Laura Peterson back on that shift.",
    ]);
    // Each kind has a line of its own.
    expect(
      lines(
        called("A"),
        called("B", on("day")),
        called("C", on("night", "evening")),
      ),
    ).toEqual([
      "Callout of A (Sat, Feb 27, night): this option does not put A back on that shift.",
      "Callouts of B (Sat, Feb 27, night) and C (Sat, Feb 27, night): this option does not put these nurses back on those shifts; it has them on another shift that day instead: B on the day shift, C on another night shift and the evening shift.",
    ]);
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
    expect(closesText(lines!)).toMatch(/^This closes 1 request still/);
  });
  it("a draft with nobody on it but a request waiting on it is asked about", () => {
    const empty = { assignmentCount: 0, waitingRequests: waiting() };
    const asks = {
      ...empty,
      waitingRequests: waiting({ callouts: [called("E F")] }),
    };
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
