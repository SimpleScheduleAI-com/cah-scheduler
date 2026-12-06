/**
 * The names the schedule page prints for staff ids: never a raw id.
 */
import { describe, it, expect } from "vitest";
import {
  NOT_ON_SCHEDULE_NAME,
  staffNameFor,
  staffNamesOf,
} from "@/lib/schedules/staff-names";

const shifts = [
  {
    assignments: [
      { staffId: "a", staffFirstName: "Angela", staffLastName: "Torres" },
      { staffId: "b", staffFirstName: "Brian", staffLastName: "Sanders" },
    ],
  },
  {
    assignments: [
      { staffId: "a", staffFirstName: "Angela", staffLastName: "Torres" },
    ],
  },
];

describe("staffNamesOf", () => {
  it("maps each staff id on the schedule to a full name once", () => {
    const names = staffNamesOf(shifts);
    expect(names.size).toBe(2);
    expect(names.get("a")).toBe("Angela Torres");
    expect(names.get("b")).toBe("Brian Sanders");
  });
});

describe("staffNameFor", () => {
  it("gives the name of a person on the schedule", () => {
    expect(staffNameFor(staffNamesOf(shifts), "b")).toBe("Brian Sanders");
  });
  it("never gives the id of a person who is not on it", () => {
    const id = "a10631b1-e22c-4f5d-9a77-000000000000";
    const name = staffNameFor(staffNamesOf(shifts), id);
    expect(name).toBe("A nurse not on this schedule");
    expect(name).toBe(NOT_ON_SCHEDULE_NAME);
    expect(name).not.toContain("a10631b1");
  });
});
