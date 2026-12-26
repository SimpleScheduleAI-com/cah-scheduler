/**
 * What the schedule page says about publishing, for each state: nothing
 * generated yet, clear, open gaps (one and several), blocked, and published.
 */
import { describe, it, expect } from "vitest";
import { publishGate } from "@/lib/schedules/publish-gate";
import {
  publishWording,
  shiftIssuesWords,
  gapsRecordedMessage,
  workingAssignmentCount,
} from "@/lib/schedules/publish-wording";

const v = (ruleId: string) => ({ ruleId, ruleName: ruleId });
const many = (ruleId: string, n: number) =>
  Array.from({ length: n }, () => v(ruleId));

describe("publishWording", () => {
  it("no assignments: Publish disabled, no alarm, no gap offer, card shows a dash", () => {
    // A brand-new empty schedule breaks 56 minimum-staff rules; none of that is shown.
    const w = publishWording({
      assignmentCount: 0,
      gate: publishGate(many("min-staff", 56)),
    });
    expect(w.canPublish).toBe(false);
    expect(w.label).toBe("Publish");
    expect(w.helper).toBe(
      "Nothing to publish yet — generate the schedule first",
    );
    expect(w.helper).not.toMatch(/compliance|open gap/i);
    expect(w.card.showCount).toBe(false);
    expect(w.card.subline).toBe("Generate the schedule to check the rules");
    expect(w.showViolationList).toBe(false);
    expect(w.gapHint).toBeNull();
  });

  it("clear: plain Publish, today's wording", () => {
    const w = publishWording({ assignmentCount: 10, gate: publishGate([]) });
    expect(w.canPublish).toBe(true);
    expect(w.label).toBe("Publish");
    expect(w.helper).toBeUndefined();
    expect(w.card).toEqual({
      showCount: true,
      subline: "Nothing to fix",
    });
  });

  it("a count of 0 never asks for a fix, published or not", () => {
    for (const published of [false, true])
      expect(
        publishWording({
          assignmentCount: 10,
          gate: publishGate([]),
          published,
        }).card.subline,
      ).toBe("Nothing to fix");
  });

  it("while it is being generated, an empty one is not asked to be generated", () => {
    const w = publishWording({
      assignmentCount: 0,
      gate: publishGate(many("min-staff", 56)),
      generating: true,
    });
    expect(w.canPublish).toBe(false);
    expect(w.helper).toBe("Being generated now");
    expect(w.title).toBe("Being generated now");
    expect(w.card.subline).toBe("Being generated now");
    expect(w.showViolationList).toBe(false);
  });

  it("before the evaluation has loaded: Publish stays as today (enabled, no helper)", () => {
    const w = publishWording({ assignmentCount: 10, gate: null });
    expect(w.card.subline).toBe("Checking the rules");
    expect(w.canPublish).toBe(true);
    expect(w.label).toBe("Publish");
    expect(w.helper).toBeUndefined();
  });

  it("needs_reason with 1 gap", () => {
    const w = publishWording({
      assignmentCount: 10,
      gate: publishGate([v("charge-nurse")]),
    });
    expect(w.canPublish).toBe(true);
    expect(w.label).toBe("Publish with 1 open gap");
    expect(w.helper).toBe(
      "1 open staffing gap — fix it, or publish with a recorded reason",
    );
    expect(w.card.subline).toBe("Fix, or publish with a recorded reason");
    expect(w.listSuffix).toBe("(fix, or publish with a reason)");
    expect(w.showViolationList).toBe(true);
    expect(w.gapHint).toBeNull();
  });

  it("needs_reason with 4 gaps", () => {
    const w = publishWording({
      assignmentCount: 10,
      gate: publishGate([...many("charge-nurse", 3), v("min-staff")]),
    });
    expect(w.canPublish).toBe(true);
    expect(w.label).toBe("Publish with 4 open gaps");
    expect(w.helper).toBe(
      "4 open staffing gaps — fix them, or publish with a recorded reason",
    );
    expect(w.gapHint).toMatch(/^Short of a role\? Assign a nurse/);
  });

  it("blocked with 2 blocking + 3 gaps: counts the blocking ones only", () => {
    const w = publishWording({
      assignmentCount: 10,
      gate: publishGate([
        v("rest-hours"),
        v("staff-on-leave"),
        ...many("min-staff", 3),
      ]),
    });
    expect(w.canPublish).toBe(false);
    expect(w.label).toBe("Publish");
    expect(w.helper).toBe(
      '2 issues must be fixed first: see "Still to fix" under the grid',
    );
    expect(w.title).toBe("Fix 2 issues before publishing");
    expect(w.card.subline).toBe("2 to fix before publishing, 3 open gaps");
    expect(w.listSuffix).toBe("(2 to fix before publishing, 3 open gaps)");
    expect(w.showViolationList).toBe(true);
    // Not under the lock as if it were the way to open it (1.41.6).
    expect(w.gapHint).toBe(
      "The 3 open gaps do not stop publishing: fill them too, or publish with a recorded reason once the 2 issues are fixed.",
    );
  });

  it("blocked with one issue is singular", () => {
    const w = publishWording({
      assignmentCount: 3,
      gate: publishGate([v("rest-hours")]),
    });
    expect(w.helper).toBe(
      '1 issue must be fixed first: see "Still to fix" under the grid',
    );
    expect(w.title).toBe("Fix 1 issue before publishing");
    expect(w.gapHint).toBeNull();
  });

  it("the red count's subline is true for each kind of draft", () => {
    const subline = (rules: { ruleId: string }[], published = false) =>
      publishWording({
        assignmentCount: 10,
        gate: publishGate(rules),
        published,
      }).card.subline;
    const locks = many("rest-hours", 6);
    const open = many("min-staff", 4);
    expect(subline(locks)).toBe("Must fix before publishing");
    expect(subline([...locks, ...open])).toBe(
      "6 to fix before publishing, 4 open gaps",
    );
    expect(subline([v("rest-hours"), v("min-staff")])).toBe(
      "1 to fix before publishing, 1 open gap",
    );
    expect(subline(open)).toBe("Fix, or publish with a recorded reason");
    expect(subline([...locks, ...open], true)).toBe("Needs cover or a fix");
  });

  it("a published schedule keeps its own wording whatever the gate says", () => {
    const w = publishWording({
      assignmentCount: 10,
      gate: publishGate([v("min-staff")]),
      published: true,
    });
    expect(w.card.subline).toBe("Needs cover or a fix");
    expect(w.listSuffix).toBe("(needs cover or a fix)");
    expect(w.showViolationList).toBe(true);
  });
});

describe("what locks comes first, and a gap is never what locks", () => {
  const COVER =
    "Short of a role? Assign a nurse of that role, a per-diem or agency nurse, or a higher license to cover.";
  const see = 'see "Still to fix" under the grid';
  const lock1 = `1 issue must be fixed first: ${see}`;
  const lock2 = `2 issues must be fixed first: ${see}`;
  const reason1 =
    "1 open staffing gap — fix it, or publish with a recorded reason";
  const reason3 =
    "3 open staffing gaps — fix them, or publish with a recorded reason";
  const rest = "or publish with a recorded reason once";
  const one = "The open gap does not stop publishing: fill it too,";
  const three = "The 3 open gaps do not stop publishing: fill them too,";
  const ONE = "the issue is fixed.";
  const TWO = "the 2 issues are fixed.";

  it.each<[number, number, string, string | undefined, string | null]>([
    // blocking, gaps, the rule of the gaps, helper, gap hint
    [0, 0, "min-staff", undefined, null],
    [1, 0, "min-staff", lock1, null],
    [2, 0, "min-staff", lock2, null],
    [0, 1, "min-staff", reason1, COVER],
    [0, 3, "min-staff", reason3, COVER],
    [0, 1, "charge-nurse", reason1, null],
    [0, 3, "charge-nurse", reason3, null],
    [1, 1, "min-staff", lock1, `${one} ${rest} ${ONE}`],
    [1, 3, "min-staff", lock1, `${three} ${rest} ${ONE}`],
    [2, 1, "min-staff", lock2, `${one} ${rest} ${TWO}`],
    [2, 3, "min-staff", lock2, `${three} ${rest} ${TWO}`],
    [1, 1, "charge-nurse", lock1, `${one} ${rest} ${ONE}`],
    [2, 3, "charge-nurse", lock2, `${three} ${rest} ${TWO}`],
  ])("%i blocking, %i gaps (%s)", (blocking, gaps, gapRule, helper, hint) => {
    const w = publishWording({
      assignmentCount: 10,
      gate: publishGate([
        ...many(gapRule, gaps),
        ...many("unit-qualification", blocking),
      ]),
    });
    expect(w.canPublish).toBe(blocking === 0);
    expect(w.showLock).toBe(blocking > 0);
    expect(w.helper).toBe(helper);
    expect(w.gapHint).toBe(hint);
  });

  // "Blocking that is itself a shortage" does not exist: this is why the lock
  // never needs the words on how to cover a shift.
  it("no rule about a shift short of people locks Publish, every other hard rule does", async () => {
    const { getAllEvaluators } = await import("@/lib/engine/rules");
    const hard = getAllEvaluators().filter((r) => r.type === "hard");
    const locks = (ruleId: string) =>
      publishWording({ assignmentCount: 10, gate: publishGate([v(ruleId)]) })
        .showLock;
    expect(
      hard
        .map((r) => r.id)
        .filter((id) => !locks(id))
        .sort(),
    ).toEqual([
      "charge-nurse",
      "level2-supervision",
      "min-staff",
      "patient-ratio",
    ]);
    expect(hard).toHaveLength(14);
  });
});

describe("shiftIssuesWords", () => {
  const words = (rules: string[], published = false, elsewhere = 0) => {
    const gate = publishGate(rules.map(v));
    return shiftIssuesWords(gate, published, gate.blocking.length + elsewhere);
  };
  it("asks for a fix before publishing only where one is needed", () => {
    expect(words(["rest-hours"])).toEqual({
      badge: "Must Fix",
      text: "To be fixed before the schedule can be published.",
    });
    expect(words(["min-staff", "charge-nurse"])).toEqual({
      badge: "2 open gaps",
      text: "Fill them, or publish with a recorded reason.",
    });
    expect(words(["min-staff", "rest-hours"])).toEqual({
      badge: "Must Fix",
      text: "1 to fix before publishing, 1 open gap. The open gap does not stop publishing: fill it too, or publish with a recorded reason once the issue is fixed.",
    });
  });
  it("does not offer to publish a gap while an issue on another shift locks it", () => {
    expect(words(["min-staff"], false, 1)).toEqual({
      badge: "1 open gap",
      text: "1 issue elsewhere in this schedule must be fixed first. The open gap does not stop publishing: fill it too, or publish with a recorded reason once the issue is fixed.",
    });
    expect(words(["min-staff", "rest-hours"], false, 2).text).toMatch(
      /once the 3 issues are fixed\.$/,
    );
  });
  it("on a published schedule speaks of cover, not of publishing", () => {
    expect(words(["min-staff", "rest-hours"], true)).toEqual({
      badge: "To fix",
      text: "Needs cover or a fix.",
    });
  });
});

describe("gapsRecordedMessage", () => {
  it("is singular and plural", () => {
    expect(gapsRecordedMessage(1)).toBe(
      "1 open gap recorded with your reason.",
    );
    expect(gapsRecordedMessage(4)).toBe(
      "4 open gaps recorded with your reason.",
    );
  });
});

describe("workingAssignmentCount", () => {
  it("counts who works, not the records of who is off", () => {
    const on = (...statuses: string[]) => ({
      assignments: statuses.map((status) => ({ status })),
    });
    expect(
      workingAssignmentCount([
        on("assigned", "cancelled"),
        on("confirmed", "swapped", "called_out"),
      ]),
    ).toBe(2);
    expect(workingAssignmentCount([on("cancelled")])).toBe(0);
  });
});
