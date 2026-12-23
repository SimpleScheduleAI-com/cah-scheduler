/**
 * The overtime mark after a swap. It used to be set from the hours BEFORE the
 * shifts moved plus the new shift, so an equal trade marked two nurses with 36
 * hours as overtime. It is now recomputed after the move, for both nurses and
 * both weeks, by the same function every other hand change uses.
 * Real route handlers on a scratch database; every shift is 12 hours.
 */
import { describe, it, expect, vi } from "vitest";
import { swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

// Week 1 is Monday 2026-03-02 to Sunday 2026-03-08; week 2 starts 2026-03-09.
const day = (d: number) => `2026-03-${String(d).padStart(2, "0")}`;

async function nurses() {
  const w = await swapWorld();
  w.person("ann", { crossTrainedUnits: ["ICU"] });
  w.person("bea", { crossTrainedUnits: ["ICU"] });
  /** Dates of the working shifts of `staffId` that carry the overtime mark. */
  const overtimeOf = (staffId: string) =>
    w
      .everything()
      .assignments.filter(
        (a) => a.staffId === staffId && a.status === "assigned" && a.isOvertime,
      )
      .map((a) => a.shiftId)
      .sort();
  return { ...w, overtimeOf };
}

describe("the overtime mark after an approved swap", () => {
  it("an equal trade in one week between two nurses at 36 hours marks nobody", async () => {
    const w = await nurses();
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    for (const d of [3, 5, 7]) w.give("bea", day(d));
    w.ask("s", [`ann-${day(2)}`, "ann"], [`bea-${day(3)}`, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.overtimeOf("ann")).toEqual([]);
    expect(w.overtimeOf("bea")).toEqual([]);
  });

  it("a trade that takes a nurse from 36 to 48 hours marks the shift that crosses 40, and only her", async () => {
    const w = await nurses();
    // Ann: 36 h in week 1 and one shift in week 2, which she gives for a
    // fourth shift in week 1.
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    const later = w.give("ann", day(11));
    const early = w.give("bea", day(3));
    w.ask("s", [later, "ann"], [early, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.overtimeOf("ann")).toEqual([`ms-${day(6)}`]);
    expect(w.overtimeOf("bea")).toEqual([]);
  });

  it("across two weeks: she loses the mark where she drops to 36 hours, the other gains one on reaching 48", async () => {
    const w = await nurses();
    // Ann: 48 h in week 1, marked on the last shift. Bea: 36 h in week 1 and
    // one shift in week 2.
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    w.give("ann", day(8), { isOvertime: true });
    for (const d of [3, 5, 7]) w.give("bea", day(d));
    const beaLater = w.give("bea", day(12));
    w.ask("s", [`ann-${day(2)}`, "ann"], [beaLater, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.overtimeOf("ann")).toEqual([]);
    expect(w.overtimeOf("bea")).toEqual([`ms-${day(7)}`]);
  });

  it("a trade between two units' schedules re-marks both schedules", async () => {
    const w = await nurses();
    // Ann holds 24 h in Med-Surg and 24 h in the ICU in week 1 (the last ICU
    // shift is marked) and gives a Med-Surg shift for an ICU one in week 2.
    for (const d of [2, 4]) w.give("ann", day(d));
    w.give("ann", day(6), { scheduleId: "icu" });
    w.give("ann", day(8), { scheduleId: "icu", isOvertime: true });
    const bea = w.give("bea", day(12), { scheduleId: "icu" });
    w.ask("s", [`ann-${day(2)}`, "ann"], [bea, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.overtimeOf("ann")).toEqual([]);
    expect(w.overtimeOf("bea")).toEqual([]);
  });

  it("an approved open swap takes the mark off the nurse who gave the shift up", async () => {
    const w = await nurses();
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    w.give("ann", day(8), { isOvertime: true });
    w.ask("s", [`ann-${day(2)}`, "ann"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(`ann-${day(2)}`).status).toBe("swapped");
    expect(w.overtimeOf("ann")).toEqual([]);
  });

  it("a shift already given up in an open swap is not counted as worked", async () => {
    const w = await nurses();
    w.give("ann", day(2), { status: "swapped" });
    for (const d of [4, 6, 8]) w.give("ann", day(d));
    const { reflagOvertimeForStaffWeek } =
      await import("@/lib/staffing/overtime-flag");
    reflagOvertimeForStaffWeek("ms", "ann", day(4));
    expect(w.overtimeOf("ann")).toEqual([]);
  });

  it("nobody else's marks are touched", async () => {
    const w = await nurses();
    w.person("cat");
    // A mark the rule would not set, to show that her week is not recomputed.
    w.give("cat", day(4), { isOvertime: true });
    const ann = w.give("ann", day(2));
    const bea = w.give("bea", day(3));
    w.ask("s", [ann, "ann"], [bea, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.overtimeOf("cat")).toEqual([`ms-${day(4)}`]);
  });
});
