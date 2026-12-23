/**
 * "May this nurse be put on this shift after posting?" has one answer
 * (src/lib/coverage/place-check.ts): the Callouts list, the open-shift list and
 * every path that saves a replacement give the same one, and it is the
 * scheduler's own rules. Before 1.32.2 the three copies disagreed: a nurse with
 * five 12-hour shifts Wednesday to Sunday was accepted for Monday.
 */
import { describe, it, expect, vi } from "vitest";
import { and, inArray } from "drizzle-orm";
import { useSwapDatabase } from "../helpers/swap-world";
import {
  WRITE_PATHS,
  day,
  fillWorld,
  type WritePath,
} from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

type World = Awaited<ReturnType<typeof fillWorld>>;

/** `out` leaves a place on `date`; returns the refusal text or null when saved. */
async function tryFill(
  w: World,
  path: WritePath,
  vacated: string,
  staffId: string,
) {
  const id = w.vacate(path, vacated);
  const before = w.snapshot();
  const res = await w.fillBy(path, id, staffId);
  if (res.status === 200) {
    expect(w.onShift(w.assignmentRow(vacated).shiftId)).toContain(staffId);
    return null;
  }
  expect(res.status).toBe(422);
  expect(res.body.reasons.length).toBeGreaterThan(0);
  for (const r of res.body.reasons) expect(res.body.error).toContain(r);
  // A refused request writes nothing: no assignment, no status, no audit row.
  expect(w.snapshot()).toEqual(before);
  return res.body.error as string;
}

/** Both lists' verdict on `staffId` for the place `vacated` leaves. */
async function offered(w: World, vacated: string, staffId: string) {
  const a = w.assignmentRow(vacated);
  const callout = (await w.calloutList(a.shiftId, a.staffId)).some(
    (c) => c.staffId === staffId && c.isEligible && c.isAvailable,
  );
  const open = (await w.openShiftList(a.shiftId, a.staffId)).includes(staffId);
  expect(callout).toBe(open);
  return open;
}

describe.each(WRITE_PATHS)("rules at save: %s", (path) => {
  it("five 12-hour shifts Wednesday to Sunday, then Monday: refused for hours and for days in a row", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    for (const d of [4, 5, 6, 7, 8]) w.put("ann", day(d));
    const place = w.put("out", day(9));
    expect(await offered(w, place, "ann")).toBe(false);
    const error = await tryFill(w, path, place, "ann");
    expect(error).toContain("ann Test would work more than 60 hours in 7 days");
    expect(error).toContain("ann Test would work more than 5 days in a row");
  });

  it("days already scheduled after the shift count too", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    for (const d of [10, 11, 12, 13, 14]) w.put("ann", day(d), "ms-short");
    const place = w.put("out", day(9), "ms-short");
    expect(await offered(w, place, "ann")).toBe(false);
    expect(await tryFill(w, path, place, "ann")).toContain("5 days in a row");
  });

  it("exactly 60 hours in 7 days and exactly 5 days in a row are allowed", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    for (const d of [5, 6, 7, 8]) w.put("ann", day(d));
    const place = w.put("out", day(9));
    expect(await offered(w, place, "ann")).toBe(true);
    expect(await tryFill(w, path, place, "ann")).toBeNull();
  });

  it("the hospital's own lower limit on days in a row is used", async () => {
    const w = await fillWorld();
    w.db
      .insert(w.schema.rule)
      .values({
        name: "Max consecutive",
        ruleType: "hard",
        category: "rest",
        description: "test",
        parameters: { evaluator: "max-consecutive", maxConsecutiveDays: 3 },
      })
      .run();
    w.person("out");
    w.person("ann");
    for (const d of [6, 7, 8]) w.put("ann", day(d), "ms-short");
    const place = w.put("out", day(9), "ms-short");
    expect(await offered(w, place, "ann")).toBe(false);
    expect(await tryFill(w, path, place, "ann")).toContain("3 days in a row");
  });

  it("on call on Monday does not stop an ordinary Wednesday shift", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    w.put("ann", day(2), "ms-oncall");
    const place = w.put("out", day(4));
    expect(await offered(w, place, "ann")).toBe(true);
    expect(await tryFill(w, path, place, "ann")).toBeNull();
  });

  it("a second on-call shift in the week is refused; one she gave away does not count", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    w.person("bea");
    w.put("ann", day(2), "ms-oncall");
    w.put("bea", day(2), "ms-oncall", { status: "swapped" });
    const place = w.put("out", day(4), "ms-oncall");
    expect(await offered(w, place, "ann")).toBe(false);
    expect(await offered(w, place, "bea")).toBe(true);
    expect(await tryFill(w, path, place, "ann")).toContain(
      "on-call shift this week",
    );
    const place2 = w.put("out", day(5), "ms-oncall");
    expect(await tryFill(w, path, place2, "bea")).toBeNull();
  });

  it("a second on-call weekend in the month is refused; an ordinary weekend shift is not", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    w.put("ann", day(7), "ms-oncall");
    const onCall = w.put("out", day(14), "ms-oncall");
    const plain = w.put("out", day(15));
    expect(await offered(w, onCall, "ann")).toBe(false);
    expect(await tryFill(w, path, onCall, "ann")).toContain("on-call weekend");
    expect(await offered(w, plain, "ann")).toBe(true);
    expect(await tryFill(w, path, plain, "ann")).toBeNull();
  });

  it("a CNA or LVN cannot cover an RN place; an RN can cover a CNA place", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("cnaOut", { role: "CNA" });
    w.person("cna", { role: "CNA" });
    w.person("lvn", { role: "LPN" });
    w.person("rn");
    const rnPlace = w.put("out", day(4));
    expect(await offered(w, rnPlace, "cna")).toBe(false);
    expect(await tryFill(w, path, rnPlace, "cna")).toContain(
      "cna Test is a CNA and cannot cover an RN place",
    );
    const rnPlace2 = w.put("out", day(5));
    expect(await tryFill(w, path, rnPlace2, "lvn")).toContain(
      "cannot cover an RN place",
    );
    const cnaPlace = w.put("cnaOut", day(6));
    // The Callouts list shows three names: leave only the RN to be shown.
    w.db
      .update(w.schema.staff)
      .set({ isActive: false })
      .where(inArray(w.schema.staff.id, ["out", "cna", "lvn"]))
      .run();
    expect(await offered(w, cnaPlace, "rn")).toBe(true);
    expect(await tryFill(w, path, cnaPlace, "rn")).toBeNull();
  });

  it("the charge nurse's place takes only someone who can be charge", async () => {
    const w = await fillWorld();
    const charge = { icuCompetencyLevel: 4, isChargeNurseQualified: true };
    w.person("out", charge);
    w.person("rn");
    w.person("lvn", { role: "LPN", ...charge });
    w.person("chg", charge);
    const place = (d: number) =>
      w.put("out", day(d), "ms-day", { isChargeNurse: true });
    const p1 = place(4);
    for (const no of ["rn", "lvn"])
      expect(await offered(w, p1, no)).toBe(false);
    expect(await offered(w, p1, "chg")).toBe(true);
    expect(await tryFill(w, path, p1, "rn")).toContain("charge");
    expect(await tryFill(w, path, place(5), "lvn")).toContain("charge");
    const p3 = place(6);
    expect(await tryFill(w, path, p3, "chg")).toBeNull();
    const shiftId = w.assignmentRow(p3).shiftId;
    const row = w
      .everything()
      .assignments.find((a) => a.shiftId === shiftId && a.staffId === "chg")!;
    expect(row.isChargeNurse).toBe(true);
  });

  it("a PRN nurse only on a date she offered; agency staff are exempt", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("prn", { employmentType: "per_diem" });
    w.person("agy", { employmentType: "agency", homeUnit: null });
    w.offers("prn", [day(5)]);
    const wed = w.put("out", day(4));
    expect(await offered(w, wed, "prn")).toBe(false);
    expect(await tryFill(w, path, wed, "prn")).toContain(
      "did not offer this date",
    );
    const thu = w.put("out", day(5));
    expect(await offered(w, thu, "prn")).toBe(true);
    expect(await tryFill(w, path, thu, "prn")).toBeNull();
    const fri = w.put("out", day(6));
    expect(await tryFill(w, path, fri, "agy")).toBeNull();
  });

  it("a Level 2 nurse in the ICU needs a Level 4 RN on the shift, and the nurse who left does not count", async () => {
    const w = await fillWorld();
    const icu = { homeUnit: "ICU" };
    w.person("out", { ...icu, icuCompetencyLevel: 5 });
    w.person("lead", { ...icu, icuCompetencyLevel: 4 });
    w.person("two", { ...icu, icuCompetencyLevel: 2 });
    const alone = w.put("out", day(4), "icu-day");
    expect(await offered(w, alone, "two")).toBe(false);
    expect(await tryFill(w, path, alone, "two")).toContain("Level 4");
    const led = w.put("out", day(6), "icu-day");
    w.put("lead", day(6), "icu-day");
    expect(await offered(w, led, "two")).toBe(true);
    expect(await tryFill(w, path, led, "two")).toBeNull();
  });

  it("an inactive nurse, a nurse on leave and the nurse who left the place are refused", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("gone", { isActive: false });
    w.person("away");
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "away",
        leaveType: "vacation",
        startDate: day(1),
        endDate: day(8),
        status: "approved",
      })
      .run();
    expect(await tryFill(w, path, w.put("out", day(3)), "gone")).toContain(
      "not an active staff member",
    );
    expect(await tryFill(w, path, w.put("out", day(4)), "away")).toContain(
      "on approved leave",
    );
    expect(await tryFill(w, path, w.put("out", day(5)), "out")).not.toBeNull();
    // Raising a hand needs a person on file, so only the other paths can try.
    if (path !== "raised hand")
      expect(await tryFill(w, path, w.put("out", day(6)), "nobody")).toContain(
        "not on the staff list",
      );
  });

  it("her shift in another unit's real schedule refuses her and is named; in an archived draft it is nobody's work (founder, 2026-12-23)", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann", { crossTrainedUnits: ["ICU"] });
    w.put("ann", day(4), "icu-day");
    const place = w.put("out", day(4));
    expect(await offered(w, place, "ann")).toBe(false);
    expect(await tryFill(w, path, place, "ann")).toContain(
      'ann Test is already working ICU Day Shift on Wed, Mar 4, in "icu"',
    );
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, "icu"))
      .run();
    const second = w.put("out", day(4), "ms-short");
    expect(await offered(w, second, "ann")).toBe(true);
    expect(await tryFill(w, path, second, "ann")).toBeNull();
  });

  it("a nurse whose row on this very shift was cancelled is refused with the reason, never counted as added", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    w.put("ann", day(4), "ms-day", { status: "cancelled" });
    const place = w.put("out", day(4));
    expect(await offered(w, place, "ann")).toBe(false);
    expect(await tryFill(w, path, place, "ann")).toContain(
      "already has a record on this shift",
    );
  });
});

describe("the lists and the save check agree for a whole roster", () => {
  it.each(WRITE_PATHS)(
    "everyone offered is accepted and everyone else is refused: %s",
    async (path) => {
      const roster = (w: World) => {
        const lead = { icuCompetencyLevel: 5, isChargeNurseQualified: true };
        const icu = { crossTrainedUnits: ["ICU"] };
        w.person("out", { ...icu, ...lead });
        w.person("free", icu);
        w.person("five", icu);
        for (const d of [4, 5, 6, 7, 8]) w.put("five", day(d));
        w.person("before", icu);
        w.put("before", day(8), "ms-night");
        w.person("after", icu);
        w.put("after", day(10), "ms-day");
        w.person("same", icu);
        w.put("same", day(9), "ms-night");
        w.person("oncall", icu);
        w.put("oncall", day(11), "ms-oncall");
        w.person("cna", { ...icu, role: "CNA" });
        w.person("two", { ...icu, icuCompetencyLevel: 2 });
        w.person("one", { ...icu, icuCompetencyLevel: 1 });
        w.person("untrained");
        w.person("float", {
          employmentType: "float",
          homeUnit: null,
          ...icu,
        });
        w.person("prnYes", { ...icu, employmentType: "per_diem" });
        w.person("prnNo", { ...icu, employmentType: "per_diem" });
        w.offers("prnYes", [day(9)]);
        w.person("sick", icu);
        w.put("sick", day(9), "ms-night", { status: "called_out" });
        return w.put("out", day(9), "icu-day");
      };
      const w = await fillWorld();
      const place = roster(w);
      const { shiftId } = w.assignmentRow(place);
      const names = w.db
        .select()
        .from(w.schema.staff)
        .all()
        .map((s) => s.id)
        .filter((id) => id !== "out");
      const listed = await w.openShiftList(shiftId, "out");
      expect(names.filter((n) => listed.includes(n)).sort()).toEqual([
        "after",
        "float",
        "free",
        "oncall",
        "prnYes",
      ]);
      for (const c of await w.calloutList(shiftId, "out")) {
        expect([c.staffId, c.isEligible && c.isAvailable]).toEqual([
          c.staffId,
          listed.includes(c.staffId),
        ]);
      }
      const id = w.vacate(path, place);
      for (const n of names.filter((x) => !listed.includes(x))) {
        expect([n, (await w.fillBy(path, id, n)).status]).toEqual([n, 422]);
      }
      // Each offered nurse in turn, the fill undone after her.
      for (const n of names.filter((x) => listed.includes(x))) {
        const vac = w.vacate(path, place);
        expect([n, (await w.fillBy(path, vac, n)).status]).toEqual([n, 200]);
        w.db.delete(w.schema.openShiftInterest).run();
        w.db.delete(w.schema.openShift).run();
        w.db.delete(w.schema.callout).run();
        w.db
          .delete(w.schema.assignment)
          .where(
            and(
              w.eq(w.schema.assignment.staffId, n),
              w.eq(w.schema.assignment.shiftId, shiftId),
            ),
          )
          .run();
      }
    },
  );
});
