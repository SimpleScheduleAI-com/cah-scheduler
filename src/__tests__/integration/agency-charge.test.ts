/**
 * The agency charge nurses of the demo workbook (founder, 2026-12-02): when
 * the unit's own charge nurses cannot cover every shift, the generator books
 * an agency charge RN instead of leaving a shift without a charge nurse.
 *
 * The case is the one the founder met while testing: four of the six Med-Surg
 * charge nurses on approved leave for the same two weeks. The two who remain
 * can hold at most five 12-hour shifts a week each (60 hours in 7 days), ten
 * of the fourteen charge places, so without an agency charge nurse some shifts
 * have no charge nurse whatever the generator does.
 *
 * Seed 1, Med-Surg, the harness's dates, through the real import route and the
 * real generation job. Scratch-database hooks come from ./sample-harness.
 */
import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  TODAY,
  SCHEDULE_START,
  addIsoDays,
  importAndGenerate,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

const ON_LEAVE = [
  ["James", "Wilson"],
  ["Carol", "Ramirez"],
  ["Denise", "Walker"],
  ["Angela", "Torres"],
];
const AGENCY_CHARGE = ["Yvonne Marsh", "Zachary Nolan", "Abigail Owens"];

/** The demo workbook with the four charge nurses on leave in weeks 3 and 4. */
function workbookWithChargeLeave(opts: { agencyCharge: boolean }): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(TODAY), { type: "buffer" });
  const leave = XLSX.utils.sheet_to_json(wb.Sheets["Staff Leave"], {
    header: 1,
    defval: "",
  }) as string[][];
  wb.Sheets["Staff Leave"] = XLSX.utils.aoa_to_sheet([
    ...leave,
    ...ON_LEAVE.map(([first, last]) => [
      first,
      last,
      "vacation",
      addIsoDays(SCHEDULE_START, 14),
      addIsoDays(SCHEDULE_START, 27),
      "approved",
      "Away together",
    ]),
  ]);
  if (!opts.agencyCharge) {
    const staff = XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
      header: 1,
      defval: "",
    }) as (string | number)[][];
    wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet(
      staff.filter((r) => !AGENCY_CHARGE.includes(`${r[0]} ${r[1]}`)),
    );
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("agency charge nurses in the demo workbook", () => {
  it("without them, four charge nurses on leave together leave shifts with no charge nurse", async () => {
    const g = await importAndGenerate(
      workbookWithChargeLeave({ agencyCharge: false }),
      "Med-Surg",
      1,
    );
    const noCharge = g.result.hardViolations.filter(
      (v) => v.ruleId === "charge-nurse",
    );
    // Two weeks, 28 charge places, 20 at most for the two who remain.
    expect(noCharge.length).toBeGreaterThanOrEqual(8);
  });

  it("with them, every shift has a charge nurse, the agency charge nurses hold charge places, and no hard rule is broken", async () => {
    const g = await importAndGenerate(
      workbookWithChargeLeave({ agencyCharge: true }),
      "Med-Surg",
      1,
    );
    expect(
      g.result.hardViolations.map((v) => `[${v.ruleId}] ${v.description}`),
    ).toEqual([]);
    expect(g.warnings).toEqual([]);

    // Every charge assignment is held by a nurse who can be charge.
    const charge = g.working.filter((a) => a.isChargeNurse);
    expect(charge.length).toBe(g.shiftIds.length);
    for (const a of charge)
      expect(canBeCharge(g.staffById.get(a.staffId))).toBe(true);

    // The agency charge RNs are who makes it possible: they hold charge
    // places, and only in the two weeks the leave covers.
    const agencyCharge = charge.filter(
      (a) => g.staffById.get(a.staffId)?.employmentType === "agency",
    );
    expect(agencyCharge.length).toBeGreaterThanOrEqual(8);
    const from = addIsoDays(SCHEDULE_START, 14);
    const to = addIsoDays(SCHEDULE_START, 27);
    for (const a of agencyCharge) {
      const date = g.ctx.shiftMap.get(a.shiftId)!.date;
      expect(date >= from && date <= to, `agency charge on ${date}`).toBe(true);
    }
  });
});
