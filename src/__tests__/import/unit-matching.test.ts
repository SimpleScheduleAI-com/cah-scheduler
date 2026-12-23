/**
 * Staff and Census Bands rows are matched against the Units sheet ignoring
 * case and surrounding spaces; the stored value is the unit's own name. A name
 * that is not on the sheet is stored as typed for staff (with a warning) and
 * skips the row for census bands (with a warning). A workbook with no Units
 * sheet is not matched at all.
 */
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseExcelFile } from "@/lib/import/parse-excel";

function workbookBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

const UNITS = [
  ["Name", "Min Staff Day", "Min Staff Night"],
  ["Med-Surg", 3, 2],
  ["ICU", 3, 2],
];
const STAFF_HEADER = [
  "First Name",
  "Last Name",
  "Role",
  "Employment Type",
  "Home Unit",
  "Cross-Trained Units",
];
const BAND_HEADER = ["Name", "Unit", "Min Patients", "Max Patients"];

describe("import: staff units are matched to the Units sheet", () => {
  it('stores " icu " as "ICU" with no warning', () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        Staff: [
          STAFF_HEADER,
          ["Ana", "Reyes", "RN", "full_time", " icu ", "med-surg"],
        ],
      }),
    );
    expect(r.errors).toEqual([]);
    expect(r.staff[0].homeUnit).toBe("ICU");
    expect(r.staff[0].crossTrainedUnits).toEqual(["Med-Surg"]);
    // (This small workbook has no "Hourly Rate" column; that sheet-level warning
    // is covered in hourly-rate.test.ts and is not what is under test here.)
    expect(
      r.warnings.filter(
        (w) => w.sheet === "Staff" && !/hourly rate/i.test(w.message),
      ),
    ).toEqual([]);
  });

  it("stores an unknown unit as typed and warns, naming the row", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        Staff: [
          STAFF_HEADER,
          ["Ana", "Reyes", "RN", "full_time", "ICU", ""],
          ["Bo", "Chen", "RN", "full_time", "Surgery", "Oncology"],
        ],
      }),
    );
    expect(r.staff[1].homeUnit).toBe("Surgery");
    expect(r.staff[1].crossTrainedUnits).toEqual(["Oncology"]);
    expect(r.warnings.map((w) => w.message)).toEqual(
      expect.arrayContaining([
        'Staff row 3 (Bo Chen): unit "Surgery" is not on the Units sheet',
        'Staff row 3 (Bo Chen): unit "Oncology" is not on the Units sheet',
      ]),
    );
    expect(
      r.warnings.filter((w) => w.message.startsWith("Staff row 2")),
    ).toEqual([]);
  });

  it("does no matching when the workbook has no Units sheet", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Staff: [
          STAFF_HEADER,
          ["Ana", "Reyes", "RN", "full_time", " icu ", "Surgery"],
        ],
      }),
    );
    expect(r.staff[0].homeUnit).toBe("icu");
    expect(r.staff[0].crossTrainedUnits).toEqual(["Surgery"]);
    expect(r.warnings.some((w) => w.message.includes("is not on"))).toBe(false);
  });
});

describe("import: census band units are matched to the Units sheet", () => {
  it("stores the unit's own name for a case/space variant", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        "Census Bands": [BAND_HEADER, ["Normal", " icu ", 5, 8]],
      }),
    );
    expect(r.censusBands).toHaveLength(1);
    expect(r.censusBands[0].unit).toBe("ICU");
  });

  it("skips a row whose unit is not on the sheet, with a warning", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        "Census Bands": [
          BAND_HEADER,
          ["Normal", "ICU", 5, 8],
          ["Normal", "Surgery", 5, 8],
        ],
      }),
    );
    expect(r.errors).toEqual([]);
    expect(r.censusBands.map((b) => b.unit)).toEqual(["ICU"]);
    expect(r.warnings.map((w) => w.message)).toContain(
      'Census Bands row 3: unit "Surgery" is not on the Units sheet',
    );
  });

  it("gives a blank unit to the only unit; with several units it is skipped", () => {
    const one = parseExcelFile(
      workbookBuffer({
        Units: [UNITS[0], UNITS[1]],
        "Census Bands": [BAND_HEADER, ["Normal", "", 5, 8]],
      }),
    );
    expect(one.censusBands.map((b) => b.unit)).toEqual(["Med-Surg"]);
    expect(one.warnings.some((w) => w.sheet === "Census Bands")).toBe(false);

    const many = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        "Census Bands": [BAND_HEADER, ["Normal", "", 5, 8]],
      }),
    );
    expect(many.censusBands).toEqual([]);
    expect(many.warnings.map((w) => w.message)).toContain(
      'Census Bands row 2: unit "" is not on the Units sheet',
    );
  });
});

describe("import: a nurse who qualifies for no unit is warned about", () => {
  const NO_UNIT = (row: number, name: string) =>
    `Staff row ${row} (${name}): no home unit and no cross-trained unit, so this person cannot be scheduled anywhere`;

  it("warns for a staff row with no home unit and no cross-trained unit, naming the row", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        Staff: [
          STAFF_HEADER,
          ["Ana", "Reyes", "RN", "full_time", "ICU", ""],
          ["Flo", "Pool", "RN", "float", "", ""],
        ],
      }),
    );
    const messages = r.warnings.map((w) => w.message);
    expect(messages).toContain(NO_UNIT(3, "Flo Pool"));
    expect(messages.some((m) => m.includes("Ana Reyes"))).toBe(false);
  });

  it("does not warn when the nurse has cross-trained units, or is agency staff", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Units: UNITS,
        Staff: [
          STAFF_HEADER,
          ["Flo", "Pool", "RN", "float", "", "ICU, Med-Surg"],
          ["Ava", "Agency", "RN", "agency", "", ""],
        ],
      }),
    );
    expect(
      r.warnings.filter((w) => w.message.includes("cannot be scheduled")),
    ).toEqual([]);
  });
});
