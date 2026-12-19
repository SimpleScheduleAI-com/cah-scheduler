// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect } from "vitest";
import { unitQualificationRule } from "@/lib/engine/rules/unit-qualification";
import { getEvaluator } from "@/lib/engine/rules";
import {
  makeContext,
  makeAssignment,
  makeStaff,
  makeShift,
} from "../helpers/context";

function ctxFor(
  staff: ReturnType<typeof makeStaff>,
  shiftUnit: string,
  extra: Parameters<typeof makeContext>[0] = {},
) {
  const shift = makeShift({ id: "s1", unit: shiftUnit });
  const a = makeAssignment({
    id: "a1",
    shiftId: "s1",
    staffId: staff.id,
    unit: shiftUnit,
  });
  return makeContext({
    assignments: [a],
    staffMap: new Map([[staff.id, staff]]),
    shiftMap: new Map([["s1", shift]]),
    ...extra,
  });
}

describe("unit-qualification rule", () => {
  it("is registered as a hard staffing rule", () => {
    const e = getEvaluator("unit-qualification");
    expect(e).toBe(unitQualificationRule);
    expect(e?.type).toBe("hard");
    expect(e?.category).toBe("staffing");
    expect(e?.name).toBe("Unit Qualification");
  });

  it("flags an ICU nurse on a Med-Surg shift with the exact message", () => {
    const nurse = makeStaff({
      id: "n1",
      firstName: "Ana",
      lastName: "Reyes",
      homeUnit: "ICU",
    });
    const v = unitQualificationRule.evaluate(ctxFor(nurse, "Med-Surg"));
    expect(v).toHaveLength(1);
    expect(v[0].ruleId).toBe("unit-qualification");
    expect(v[0].ruleType).toBe("hard");
    expect(v[0].staffId).toBe("n1");
    expect(v[0].shiftId).toBe("s1");
    expect(v[0].description).toBe(
      "Ana Reyes is not trained for Med-Surg (home unit: ICU)",
    );
  });

  it("says home unit none for a nurse with no home unit", () => {
    const nurse = makeStaff({
      id: "n1",
      firstName: "Flo",
      lastName: "Pool",
      homeUnit: null,
    });
    const v = unitQualificationRule.evaluate(ctxFor(nurse, "ICU"));
    expect(v.map((x) => x.description)).toEqual([
      "Flo Pool is not trained for ICU (home unit: none)",
    ]);
  });

  it("does not flag the home unit or a cross-trained unit", () => {
    const home = makeStaff({ id: "n1", homeUnit: "Med-Surg" });
    expect(unitQualificationRule.evaluate(ctxFor(home, "Med-Surg"))).toEqual(
      [],
    );
    const cross = makeStaff({
      id: "n2",
      homeUnit: "ICU",
      crossTrainedUnits: ["Med-Surg"],
    });
    expect(unitQualificationRule.evaluate(ctxFor(cross, "Med-Surg"))).toEqual(
      [],
    );
  });

  it("does not flag an agency nurse", () => {
    const agency = makeStaff({
      id: "n1",
      employmentType: "agency",
      homeUnit: null,
    });
    expect(unitQualificationRule.evaluate(ctxFor(agency, "ICU"))).toEqual([]);
  });

  it("flags one violation per assignment", () => {
    const nurse = makeStaff({ id: "n1", homeUnit: "ICU" });
    const s1 = makeShift({ id: "s1", unit: "Med-Surg" });
    const s2 = makeShift({ id: "s2", unit: "Med-Surg", date: "2026-02-11" });
    const ctx = makeContext({
      assignments: [
        makeAssignment({ id: "a1", shiftId: "s1", staffId: "n1" }),
        makeAssignment({
          id: "a2",
          shiftId: "s2",
          staffId: "n1",
          date: "2026-02-11",
        }),
      ],
      staffMap: new Map([["n1", nurse]]),
      shiftMap: new Map([
        ["s1", s1],
        ["s2", s2],
      ]),
    });
    expect(unitQualificationRule.evaluate(ctx)).toHaveLength(2);
  });
});
