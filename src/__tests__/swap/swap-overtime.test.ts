/**
 * The overtime mark after a swap. It used to be set from the hours BEFORE the
 * shifts moved plus the new shift, so an equal trade marked two nurses with 36
 * hours as overtime. It is now recomputed after the move, for both nurses and
 * both weeks, by the same function every other hand change uses.
 * Real route handlers on a scratch database; every shift is 12 hours.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapClock } from "../helpers/swap-flow";
import { swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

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
  /** Every row of `staffId` that carries the mark, whatever its status. */
  const markedRows = (staffId: string) =>
    w
      .everything()
      .assignments.filter((a) => a.staffId === staffId && a.isOvertime)
      .map((a) => a.id)
      .sort();
  /** The exported workbook: the sheet with the Overtime column, and the grid as text. */
  const exported = async () => {
    const route = await import("@/app/api/schedules/[id]/export/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/ms/export"),
      { params: Promise.resolve({ id: "ms" }) },
    );
    const XLSX = await import("xlsx");
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), {
      type: "array",
    });
    const name = wb.SheetNames.find((n) =>
      XLSX.utils
        .sheet_to_json<string[]>(wb.Sheets[n], { header: 1 })[0]
        ?.includes("Overtime"),
    )!;
    return {
      staff: XLSX.utils
        .sheet_to_json<Record<string, string>>(wb.Sheets[name], { defval: "" })
        .map((r) => [Object.values(r)[0], r.Date, r.Overtime]),
      grid: JSON.stringify(
        XLSX.utils.sheet_to_json(wb.Sheets["Schedule Grid"], { header: 1 }),
      ),
    };
  };
  return { ...w, overtimeOf, markedRows, exported };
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

  it("the given-up shift itself loses the mark, and leaves the Excel export", async () => {
    const w = await nurses();
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    const fourth = w.give("ann", day(8), { isOvertime: true });
    w.ask("s", [fourth, "ann"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.markedRows("ann")).toEqual([]);
    const { staff, grid } = await w.exported();
    expect(staff).toEqual([
      ["ann Test", day(2), ""],
      ["ann Test", day(4), ""],
      ["ann Test", day(6), ""],
    ]);
    expect(grid.split("ann Test").length - 1).toBe(3);
  });

  it("the Excel export shows no overtime after an equal trade", async () => {
    const w = await nurses();
    for (const d of [2, 4, 6]) w.give("ann", day(d));
    for (const d of [3, 5, 7]) w.give("bea", day(d));
    w.ask("s", [`ann-${day(2)}`, "ann"], [`bea-${day(3)}`, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    const { staff } = await w.exported();
    expect(staff).toHaveLength(6);
    expect(staff.filter((r) => r[2] !== "")).toEqual([]);
    expect([...w.markedRows("ann"), ...w.markedRows("bea")]).toEqual([]);
  });

  it("a schedule that holds none of the swapped shifts is re-marked too", async () => {
    const w = await nurses();
    // Ann: Mon and Tue in Med-Surg, Thu and Fri in the ICU; Friday is marked.
    // Both swapped shifts are Med-Surg ones.
    const mon = w.give("ann", day(2));
    w.give("ann", day(3));
    w.give("ann", day(5), { scheduleId: "icu" });
    w.give("ann", day(6), { scheduleId: "icu", isOvertime: true });
    const bea = w.give("bea", day(11));
    w.ask("s", [mon, "ann"], [bea, "bea"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.markedRows("ann")).toEqual([]);
    expect(w.markedRows("bea")).toEqual([]);
  });

  it("an open swap re-marks her other unit's schedule too", async () => {
    const w = await nurses();
    const mon = w.give("ann", day(2));
    w.give("ann", day(3));
    w.give("ann", day(5), { scheduleId: "icu" });
    w.give("ann", day(6), { scheduleId: "icu", isOvertime: true });
    w.ask("s", [mon, "ann"]);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.markedRows("ann")).toEqual([]);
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
