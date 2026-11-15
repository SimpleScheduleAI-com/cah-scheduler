/**
 * "Generate all units" asks before it replaces work: when any unit it would
 * generate already has assignments, the manager is asked first, with the units
 * and their assignment counts listed; with none it starts at once.
 */
import { describe, it, expect } from "vitest";
import {
  CONFIRM_BODY,
  CONFIRM_TITLE,
  assignmentsText,
  membersToConfirm,
} from "@/lib/scenarios/generate-all-confirm";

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
      "This replaces the current schedule of every unit listed, including any changes made by hand and any variant you applied.",
    );
    expect(assignmentsText(42)).toBe("42 assignments");
    expect(assignmentsText(1)).toBe("1 assignment");
  });
});
