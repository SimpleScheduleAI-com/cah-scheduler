/**
 * A nurse whose hire date is still ahead is not put on a shift before it
 * (1.35.1, 1.36.0): the generator's hard rules, the lists and saves after
 * posting, and adding by hand give one answer. A hire date of today or before
 * blocks nothing. Real routes on a scratch database; the import keeps a blank
 * hire date blank. The shifts are in March 2026; the clock stands in February.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { generateTemplate, parseExcelFile } from "@/lib/import/parse-excel";
import { notYetHired, startsOn } from "@/lib/staffing/hire-date";
import { useSwapDatabase } from "../helpers/swap-world";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
const at = (utc: string) => vi.setSystemTime(new Date(utc));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-02-20T18:00:00Z");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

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

describe("a hire date of today or before blocks nothing (1.36.0)", () => {
  const block = (hireDate: string, date: string) =>
    notYetHired({ hireDate }, date);

  it("reads today on the hospital's clock: an evening in Texas is still today", () => {
    vi.stubEnv("HOSPITAL_TIME_ZONE", "");
    // 7:30 pm on Mar 9 in Central time; already Mar 10 in UTC.
    at("2026-03-10T00:30:00Z");
    expect(block(day(10), day(9))).toBe(true); // starts tomorrow
    expect(block(day(9), day(8))).toBe(false); // started today
  });

  it("a long-serving nurse added today is offered and saved for a shift of yesterday's week", async () => {
    at("2026-03-10T00:30:00Z");
    const w = await fillWorld();
    w.person("out");
    w.person("old", { hireDate: day(9) });
    const place = w.put("out", day(5));
    const { shiftId } = w.assignmentRow(place);
    expect(await w.openShiftList(shiftId, "out")).toContain("old");
    const { addRefusal } = await import("@/lib/schedules/add-window");
    expect(addRefusal("ms", w.addShift(day(8)), "old") ?? "").not.toContain(
      "not yet hired",
    );
  });

  it("a nurse who starts in six weeks is refused before that day and allowed from it, also once the day has come", () => {
    const start = "2026-04-03";
    expect(block(start, "2026-04-02")).toBe(true);
    expect(block(start, start)).toBe(false);
    at("2026-04-03T18:00:00Z");
    expect(block(start, "2026-04-02")).toBe(false);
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
