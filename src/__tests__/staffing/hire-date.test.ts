/**
 * Nobody is put on a shift before her hire date (1.35.1): the generator's hard
 * rules, the lists and saves after posting, and adding by hand give one answer.
 * Real routes on a scratch database; the import keeps a blank hire date blank.
 */
import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { generateTemplate, parseExcelFile } from "@/lib/import/parse-excel";
import { notYetHired, startsOn } from "@/lib/staffing/hire-date";
import { useSwapDatabase } from "../helpers/swap-world";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

describe("after posting", () => {
  it.each(WRITE_PATHS)(
    "she is not offered and cannot be saved the day before she starts (%s)",
    async (path) => {
      const w = await fillWorld();
      w.person("out");
      w.person("new", { hireDate: day(10) });
      const place = w.put("out", day(9));
      const { shiftId } = w.assignmentRow(place);
      expect(await w.openShiftList(shiftId, "out")).not.toContain("new");
      const vacancy = w.vacate(path, place);
      const res = await w.fillBy(path, vacancy, "new");
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(res.body)).toContain(
        "new Test is not yet hired that day: starts Tue, Mar 10.",
      );
      expect(w.onShift(shiftId)).toEqual([]);
    },
  );

  it("on her first day she is offered and saved", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("new", { hireDate: day(9) });
    const place = w.put("out", day(9));
    const { shiftId } = w.assignmentRow(place);
    expect(await w.openShiftList(shiftId, "out")).toContain("new");
    const res = await w.fillBy("approve", w.vacate("approve", place), "new");
    expect(res.status).toBe(200);
    expect(w.onShift(shiftId)).toEqual(["new"]);
  });

  it("adding her by hand is refused with the date she starts", async () => {
    const w = await fillWorld();
    w.person("new", { hireDate: day(10) });
    const { addRefusal } = await import("@/lib/schedules/add-window");
    expect(addRefusal("ms", w.addShift(day(9)), "new")).toBe(
      "new Test cannot be added to this shift: not yet hired: starts Tue, Mar 10.",
    );
    expect(addRefusal("ms", w.addShift(day(10)), "new")).toBeNull();
  });
});

describe("the date itself", () => {
  it("reads 'starts Mon, Feb 1' and blocks nothing when it is not known", () => {
    expect(startsOn("2027-02-01")).toBe("starts Mon, Feb 1");
    expect(notYetHired({ hireDate: "" }, "2020-01-01")).toBe(false);
    expect(notYetHired({}, "2020-01-01")).toBe(false);
  });

  it("an import keeps a blank or unreadable hire date blank, not today", () => {
    const book = XLSX.read(generateTemplate());
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      book.Sheets["Staff"],
    );
    const base = { ...rows[0], "First Name": "Ann", "Last Name": "One" };
    book.Sheets["Staff"] = XLSX.utils.json_to_sheet([
      { ...base, "Hire Date": "" },
      { ...base, "First Name": "Bea", "Hire Date": "soon" },
      { ...base, "First Name": "Cat", "Hire Date": "2024-05-01" },
    ]);
    const { staff, warnings } = parseExcelFile(
      XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
    );
    expect(staff.map((s) => s.hireDate)).toEqual(["", "", "2024-05-01"]);
    expect(warnings.map((x) => x.message)).toContain(
      'Staff row 3 (Bea One): hire date "soon" is not a date, so it was left blank',
    );
  });
});
