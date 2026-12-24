/**
 * The manager's approval window (GET .../validate) and the approval itself
 * (PUT) run one check (`lib/swap/swap-check.ts`), so they give the same answer
 * for every swap. The window used to leave out the 60 hours, the days in a row
 * and the role; both left out the preceptor, the on-call limits and "called out
 * that day". Real route handlers on a scratch database; shifts are 12 hours.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapClock } from "../helpers/swap-flow";
import { useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

type World = Awaited<ReturnType<typeof fillWorld>>;

/** Ann gives her first shift for Bea's: `[ann's assignment, bea's assignment]`. */
type Shape = (w: World) => [string, string];

const REFUSED: [name: string, rules: string[], text: RegExp, shape: Shape][] = [
  [
    "into more than 60 hours in 7 days",
    ["ann max-hours-60"],
    /ann Test would work more than 60 hours in 7 days/,
    (w) => {
      w.person("ann");
      w.person("bea");
      // 72 hours in the seven days to the 15th, without a run of six.
      for (const d of [9, 10, 12, 13, 14]) w.put("ann", day(d));
      return [w.put("ann", day(23)), w.put("bea", day(15))];
    },
  ],
  [
    "into a sixth day in a row",
    ["ann max-consecutive"],
    /ann Test would work more than 5 days in a row/,
    (w) => {
      w.person("ann");
      w.person("bea");
      for (const d of [9, 10, 11, 12, 13]) w.put("ann", day(d), "ms-short");
      return [w.put("ann", day(23)), w.put("bea", day(14), "ms-short")];
    },
  ],
  [
    "an LVN takes an RN's place",
    ["bea role-compatibility"],
    /LVN staff cannot cover RN shifts/,
    (w) => {
      w.person("ann");
      w.person("bea", { role: "LPN" });
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a CNA asks for an RN's shift",
    ["ann role-compatibility"],
    /CNA staff cannot cover RN shifts/,
    (w) => {
      w.person("ann", { role: "CNA" });
      w.person("bea");
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a PRN nurse takes a date she did not offer",
    ["bea prn-availability"],
    /bea Test is PRN and has not offered Tue, Mar 3/,
    (w) => {
      w.person("ann");
      w.person("bea", { employmentType: "per_diem" });
      w.offers("bea", [day(5)]);
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a shift before she is employed",
    ["bea before-hire-date"],
    /bea Test is not yet hired that day: starts Wed, Mar 4/,
    (w) => {
      // Her first day is still ahead (1.36.0).
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-02-20T18:00Z"),
      });
      w.person("ann");
      w.person("bea", { hireDate: day(4) });
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "less than 10 hours of rest",
    ["ann rest-hours"],
    /only 0 hours of rest before this shift/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(9), "ms-night");
      return [w.put("ann", day(23)), w.put("bea", day(10))];
    },
  ],
  [
    "less than 10 hours of rest after the shift she takes",
    ["ann rest-hours"],
    /only 0 hours of rest after this shift/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(10));
      return [w.put("ann", day(23)), w.put("bea", day(9), "ms-night")];
    },
  ],
  [
    "a shift at the same time as another of hers",
    ["ann no-overlapping-shifts"],
    /overlap/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(10), "ms-short");
      return [w.put("ann", day(23)), w.put("bea", day(10))];
    },
  ],
  [
    "a Level 2 nurse in the ICU with only an LVN of Level 4 beside her",
    ["ann competency-pairing"],
    /ann Test is competency Level 2 and needs a Level 4 or above RN/,
    (w) => {
      w.person("ann", { icuCompetencyLevel: 2, homeUnit: "ICU" });
      w.person("bea", { homeUnit: "ICU" });
      w.person("lou", { role: "LPN", icuCompetencyLevel: 4, homeUnit: "ICU" });
      w.put("lou", day(5), "icu-day");
      return [w.put("ann", day(3), "icu-day"), w.put("bea", day(5), "icu-day")];
    },
  ],
  [
    "a Level 1 nurse in the ICU, a Level 5 beside her or not",
    ["ann icu-competency"],
    /ann Test/,
    (w) => {
      w.person("ann", { icuCompetencyLevel: 1, homeUnit: "ICU" });
      w.person("bea", { crossTrainedUnits: ["ICU"] });
      w.person("eve", { icuCompetencyLevel: 5, homeUnit: "ICU" });
      w.put("eve", day(5), "icu-day");
      w.put("eve", day(3));
      return [w.put("ann", day(3)), w.put("bea", day(5), "icu-day")];
    },
  ],
  [
    "a Level 1 nurse without a preceptor",
    ["ann competency-pairing"],
    /ann Test is competency Level 1 and needs a Level 5 preceptor/,
    (w) => {
      w.person("ann", { icuCompetencyLevel: 1 });
      w.person("bea");
      w.person("eve", { icuCompetencyLevel: 5 });
      w.put("eve", day(3));
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a Level 2 nurse in the ICU whose supervisor is the one leaving",
    ["ann competency-pairing"],
    /ann Test is competency Level 2 and needs a Level 4 or above RN/,
    (w) => {
      w.person("ann", { icuCompetencyLevel: 2, homeUnit: "ICU" });
      w.person("bea", { icuCompetencyLevel: 4, homeUnit: "ICU" });
      return [w.put("ann", day(3), "icu-day"), w.put("bea", day(5), "icu-day")];
    },
  ],
  [
    "a shift with the charge duty for a nurse who cannot be charge",
    ["ann charge-nurse"],
    /Level 4 or above/,
    (w) => {
      w.person("ann");
      w.person("bea", { icuCompetencyLevel: 4, isChargeNurseQualified: true });
      return [
        w.put("ann", day(3)),
        w.put("bea", day(5), "ms-day", { isChargeNurse: true }),
      ];
    },
  ],
  [
    "a unit she is not trained for",
    ["ann unit-qualification"],
    /^ann Test is not trained for ICU and cannot take this shift\.$/,
    (w) => {
      w.person("ann");
      w.person("bea", { crossTrainedUnits: ["ICU"] });
      return [w.put("ann", day(3)), w.put("bea", day(5), "icu-day")];
    },
  ],
  [
    "a day she called out of another shift",
    ["ann called-out"],
    /ann Test called out of a shift that day/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(5), "ms-night", { status: "called_out" });
      return [w.put("ann", day(9)), w.put("bea", day(5))];
    },
  ],
  [
    "a second on-call shift in one week",
    ["ann on-call-limits"],
    /ann Test already has an on-call shift this week/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(9), "ms-oncall");
      return [w.put("ann", day(23)), w.put("bea", day(12), "ms-oncall")];
    },
  ],
  [
    "a shift both already work",
    ["ann already-on-shift", "bea already-on-shift"],
    /already has a record on this shift/,
    (w) => {
      w.person("ann");
      w.person("bea");
      return [w.put("ann", day(3)), w.put("bea", day(3))];
    },
  ],
  [
    "a shift she was once taken off (her record is still there)",
    ["ann already-on-shift"],
    /ann Test already has a record on this shift/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(5), "ms-day", { status: "cancelled" });
      return [w.put("ann", day(9)), w.put("bea", day(5))];
    },
  ],
  [
    "approved leave that day",
    ["ann leave-conflict"],
    /^ann Test has approved leave on Thu, Mar 5 and cannot be assigned/,
    (w) => {
      w.person("ann");
      w.person("bea");
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId: "ann",
          leaveType: "vacation",
          startDate: day(5),
          endDate: day(6),
          status: "approved",
        })
        .run();
      return [w.put("ann", day(9)), w.put("bea", day(5))];
    },
  ],
];

const ALLOWED: [name: string, shape: Shape][] = [
  [
    "an equal trade",
    (w) => {
      w.person("ann");
      w.person("bea");
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "exactly 60 hours, because the shift she gives up no longer counts",
    (w) => {
      w.person("ann");
      w.person("bea");
      for (const d of [9, 10, 12, 13]) w.put("ann", day(d));
      return [w.put("ann", day(14)), w.put("bea", day(15))];
    },
  ],
  [
    "next to a shift she has already given away in an open swap",
    (w) => {
      w.person("ann");
      w.person("bea");
      w.put("ann", day(9), "ms-night", { status: "swapped" });
      return [w.put("ann", day(23)), w.put("bea", day(10))];
    },
  ],
  [
    "a PRN nurse on a date she offered",
    (w) => {
      w.person("ann");
      w.person("bea", { employmentType: "per_diem" });
      w.offers("bea", [day(3), day(5)]);
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "an agency nurse in a unit she is not listed for",
    (w) => {
      w.person("ann", { employmentType: "agency" });
      w.person("bea", { crossTrainedUnits: ["ICU"] });
      return [w.put("ann", day(3)), w.put("bea", day(5), "icu-day")];
    },
  ],
  [
    "a Level 1 nurse next to a Level 5",
    (w) => {
      w.person("ann", { icuCompetencyLevel: 1 });
      w.person("bea");
      w.person("eve", { icuCompetencyLevel: 5 });
      w.put("eve", day(5));
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a Level 2 nurse on Med-Surg without a supervisor (an ICU and ER rule)",
    (w) => {
      w.person("ann", { icuCompetencyLevel: 2 });
      w.person("bea");
      return [w.put("ann", day(3)), w.put("bea", day(5))];
    },
  ],
  [
    "a nurse past her own days-in-a-row wish but inside the hospital's limit",
    (w) => {
      w.person("ann");
      w.person("bea");
      w.db
        .insert(w.schema.staffPreferences)
        .values({ staffId: "ann", maxConsecutiveDays: 2 })
        .run();
      for (const d of [9, 10]) w.put("ann", day(d));
      return [w.put("ann", day(23)), w.put("bea", day(11))];
    },
  ],
];

describe("the approval window and the approval give one answer", () => {
  it.each(REFUSED)("refused: %s", async (_name, rules, text, shape) => {
    const w = await fillWorld();
    const [hers, his] = shape(w);
    w.ask("s", [hers, "ann"], [his, "bea"]);
    const before = w.snapshot();

    const window = await w.validate("s");
    expect(window.status).toBe(200);
    expect(window.body.valid).toBe(false);
    const found = window.body.violations as {
      staffId: string;
      ruleId: string;
      description: string;
    }[];
    expect(found.map((v) => `${v.staffId} ${v.ruleId}`)).toEqual(rules);
    expect(found[0].description).toMatch(text);

    const approval = await w.approve("s");
    expect(approval.status).toBe(422);
    expect(approval.body.violations).toEqual(window.body.violations);
    expect(w.snapshot()).toEqual(before);
  });

  it.each(ALLOWED)("allowed: %s", async (_name, shape) => {
    const w = await fillWorld();
    const [hers, his] = shape(w);
    w.ask("s", [hers, "ann"], [his, "bea"]);
    const before = w.snapshot();
    expect((await w.validate("s")).body).toMatchObject({
      valid: true,
      violations: [],
    });
    expect(w.snapshot()).toEqual(before);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(hers).staffId).toBe("bea");
    expect(w.assignmentRow(his).staffId).toBe("ann");
  });

  it("while a schedule is being generated both say so", async () => {
    const w = await fillWorld();
    const [hers, his] = ALLOWED[0][1](w);
    w.ask("s", [hers, "ann"], [his, "bea"]);
    w.db
      .insert(w.schema.generationJob)
      .values({ scheduleId: "ms", status: "running" })
      .run();
    const approval = await w.approve("s");
    expect(approval.status).toBe(409);
    expect((await w.validate("s")).body).toEqual({
      valid: false,
      error: approval.body.error,
    });
  });
});

describe("what the approval window says would happen", () => {
  it("names who gets what, and who is charge", async () => {
    const w = await fillWorld();
    const charge = { icuCompetencyLevel: 4, isChargeNurseQualified: true };
    w.person("ann", charge);
    w.person("bea", charge);
    const hers = w.put("ann", day(3));
    const his = w.put("bea", day(5), "ms-night", { isChargeNurse: true });
    w.ask("s", [hers, "ann"], [his, "bea"]);
    const { body } = await w.validate("s");
    expect(body.effects).toEqual([
      "ann Test takes bea Test's ms-night on Thu, Mar 5, as charge nurse.",
      "bea Test takes ann Test's Day Shift on Tue, Mar 3.",
    ]);
    expect(body.notes).toEqual([]);
  });

  it("says the overtime a nurse would end with, as the mark will show it", async () => {
    const w = await fillWorld();
    w.person("ann");
    w.person("bea");
    for (const d of [9, 11, 13]) w.put("ann", day(d));
    const hers = w.put("ann", day(23));
    const his = w.put("bea", day(15));
    w.ask("s", [hers, "ann"], [his, "bea"]);
    expect((await w.validate("s")).body).toMatchObject({
      valid: true,
      notes: [
        "ann Test would work 48 hours in the week of Mon, Mar 9: 8 hours of overtime.",
      ],
    });
    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(his).isOvertime).toBe(true);
  });

  it("counts her hours in another unit, and not the shift she gives up there", async () => {
    const w = await fillWorld();
    w.person("ann", { crossTrainedUnits: ["ICU"] });
    w.person("bea", { crossTrainedUnits: ["ICU"] });
    for (const d of [9, 11]) w.put("ann", day(d), "icu-day");
    const hers = w.put("ann", day(13), "icu-day");
    const his = w.put("bea", day(15));
    w.ask("equal", [hers, "ann"], [his, "bea"]);
    expect((await w.validate("equal")).body.notes).toEqual([]);

    const later = w.put("ann", day(23));
    w.ask("more", [later, "ann"], [his, "bea"]);
    expect((await w.validate("more")).body.notes).toEqual([
      "ann Test would work 48 hours in the week of Mon, Mar 9: 8 hours of overtime.",
    ]);
  });

  it("warns when a nurse who stays loses her supervisor", async () => {
    const w = await fillWorld();
    const icu = { homeUnit: "ICU" };
    w.person("ann", icu);
    w.person("bea", { ...icu, icuCompetencyLevel: 4 });
    w.person("lou", { ...icu, icuCompetencyLevel: 2 });
    w.put("lou", day(5), "icu-day");
    const hers = w.put("ann", day(3), "icu-day");
    const his = w.put("bea", day(5), "icu-day");
    w.ask("s", [hers, "ann"], [his, "bea"]);
    expect((await w.validate("s")).body.notes).toEqual([
      "lou Test (Level 2) would have no Level 4 or above RN on this shift.",
    ]);
  });

  it.each([
    [true, "that shift is one nurse short and has no charge nurse."],
    [false, "that shift is one nurse short."],
  ])("an open swap (charge: %s)", async (isChargeNurse, ending) => {
    const w = await fillWorld();
    w.person("ann");
    const hers = w.put("ann", day(3), "ms-day", { isChargeNurse });
    w.ask("open", [hers, "ann"]);
    const { body } = await w.validate("open");
    expect(body).toMatchObject({ valid: true, openRequest: true, notes: [] });
    expect(body.effects).toEqual([
      "ann Test comes off the Day Shift on Tue, Mar 3, and the shift is posted as an open shift.",
      `Until somebody takes it, ${ending}`,
    ]);
  });
});

describe("a request that names a colleague names her shift too", () => {
  it("is refused without it, and writes nothing", async () => {
    const w = await fillWorld();
    w.person("ann");
    w.person("bea");
    const hers = w.put("ann", day(3));
    const before = w.everything();
    const res = await w.create({
      requestingStaffId: "ann",
      requestingAssignmentId: hers,
      targetStaffId: "bea",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(
      "Choose which of bea Test's shifts to swap for, or make it an open request with no colleague.",
    );
    expect(w.everything()).toEqual(before);
  });

  it("an old request that has none says the colleague gets nothing", async () => {
    const w = await fillWorld();
    w.person("ann");
    w.person("bea");
    const hers = w.put("ann", day(3));
    w.ask("s", [hers, "ann"]);
    w.db.update(w.schema.shiftSwapRequest).set({ targetStaffId: "bea" }).run();
    expect((await w.validate("s")).body.notes).toEqual([
      "The request names bea Test but none of bea Test's shifts, so nothing changes for bea Test.",
    ]);
  });
});

describe("both nurses hear about a request the app denied by itself", () => {
  const closed = (w: World) =>
    w
      .everything()
      .notifications.filter((n) => n.title === "Swap request closed")
      .map((n) => [n.staffId, n.body])
      .sort();

  it("when another swap for one of its shifts was approved, once each", async () => {
    const w = await fillWorld();
    for (const n of ["ann", "bea", "cat"]) w.person(n);
    const ann = w.put("ann", day(3));
    const bea = w.put("bea", day(5));
    const cat = w.put("cat", day(7));
    w.ask("ab", [ann, "ann"], [bea, "bea"]);
    w.ask("ca", [cat, "cat"], [ann, "ann"]);
    w.ask("open", [bea, "bea"]);
    expect((await w.approve("ab")).status).toBe(200);
    const why =
      "It can no longer go ahead: another swap for one of its shifts was approved.";
    expect(closed(w)).toEqual([
      ["ann", `Sat, Mar 7 ↔ Tue, Mar 3. ${why}`],
      ["bea", `Thu, Mar 5. ${why}`],
      ["cat", `Sat, Mar 7 ↔ Tue, Mar 3. ${why}`],
    ]);
  });

  it("nobody is told when the approval fails", async () => {
    const w = await fillWorld();
    for (const n of ["ann", "bea", "cat"]) w.person(n);
    const ann = w.put("ann", day(3));
    const bea = w.put("bea", day(5));
    const cat = w.put("cat", day(7));
    w.ask("ab", [ann, "ann"], [bea, "bea"]);
    w.ask("ca", [cat, "cat"], [ann, "ann"]);
    const { sql } = await import("drizzle-orm");
    w.db.run(
      sql`CREATE TRIGGER no_approval BEFORE UPDATE OF status ON shift_swap_request WHEN NEW.status = 'approved' BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    await expect(w.approve("ab")).rejects.toThrow();
    expect(w.everything().notifications).toEqual([]);
  });
});
