/**
 * What the schedule page says about publishing, for each state: nothing
 * generated yet, clear, open gaps (one and several), blocked, and published.
 */
import { describe, it, expect } from "vitest";
import { publishGate } from "@/lib/schedules/publish-gate";
import {
  publishWording,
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
    expect(w.showShortRoleHint).toBe(false);
  });

  it("clear: plain Publish, today's wording", () => {
    const w = publishWording({ assignmentCount: 10, gate: publishGate([]) });
    expect(w.canPublish).toBe(true);
    expect(w.label).toBe("Publish");
    expect(w.helper).toBeUndefined();
    expect(w.card).toEqual({
      showCount: true,
      subline: "Must fix before publishing",
    });
  });

  it("before the evaluation has loaded: Publish stays as today (enabled, no helper)", () => {
    const w = publishWording({ assignmentCount: 10, gate: null });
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
    expect(w.showShortRoleHint).toBe(false);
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
    expect(w.showShortRoleHint).toBe(true);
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
    expect(w.helper).toBe("2 issues must be fixed first");
    expect(w.title).toBe("Fix 2 issues before publishing");
    expect(w.card.subline).toBe("2 to fix before publishing, 3 open gaps");
    expect(w.listSuffix).toBe("(must fix)");
    expect(w.showViolationList).toBe(true);
    expect(w.showShortRoleHint).toBe(true);
  });

  it("blocked with one issue is singular", () => {
    const w = publishWording({
      assignmentCount: 3,
      gate: publishGate([v("rest-hours")]),
    });
    expect(w.helper).toBe("1 issue must be fixed first");
    expect(w.title).toBe("Fix 1 issue before publishing");
    expect(w.showShortRoleHint).toBe(false);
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
    expect(w.listSuffix).toBe("(must fix)");
    expect(w.showViolationList).toBe(true);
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
