/**
 * The demo workbook (two units, Med-Surg/Swing and ICU, each with its own
 * staff): parses clean, imports through the real import route into a scratch
 * database, and the schedule generator fully staffs both units with no agency
 * staff and nobody in a unit's schedule who is not qualified for it, for fixed
 * seeds. Also: callout candidates exist on the generated schedule, the
 * committed snapshot matches the code, leave dates follow `today`, and the old
 * ICU sample (kept as a fixture) still tells the truth about what the
 * generator could not fill.
 *
 * The scratch-DB hooks and `importAndGenerate` live in ./sample-harness.ts
 * (shared with fair-hours.test.ts); the clock is pinned there.
 */
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";
import {
  buildSampleWorkbook,
  sampleHourlyRate,
} from "@/lib/demo/sample-hospital";
import { parseExcelFile } from "@/lib/import/parse-excel";
import { getStandardHolidays } from "@/lib/holidays/standard-holidays";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import {
  ALIGNMENTS,
  TODAY,
  addIsoDays,
  importAndGenerate,
  importAndGenerateUnits,
  importWorkbook,
  trackHandle,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

const SNAPSHOT_PATH = path.join(
  process.cwd(),
  "public",
  "sample-hospital-data.xlsx",
);
const SHORT_STAFFED_SNAPSHOT_PATH = path.join(
  process.cwd(),
  "public",
  "sample-hospital-short-staffed.xlsx",
);
/** The committed snapshots, each with the call that builds it. */
const SNAPSHOTS = [
  {
    label: "default (trimmed)",
    file: SNAPSHOT_PATH,
    build: () => buildSampleWorkbook(TODAY, { trimmed: true }),
  },
  {
    label: "short-staffed",
    file: SHORT_STAFFED_SNAPSHOT_PATH,
    build: () => buildSampleWorkbook(TODAY, { shortStaffed: true }),
  },
];
const ICU_FIXTURE_PATH = path.join(
  process.cwd(),
  "src",
  "__tests__",
  "fixtures",
  "icu-sample-v1.11.xlsx",
);

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

/** A sheet as an array of rows (header row first). */
function sheetRows(buf: Buffer, sheetName: string): unknown[][] {
  const wb = XLSX.read(buf, { type: "buffer" });
  return XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
    header: 1,
    defval: "",
  }) as unknown[][];
}

/** The Staff sheet as an array of rows (header row first). */
const staffSheetRows = (buf: Buffer) => sheetRows(buf, "Staff");

describe("the demo workbook", () => {
  it("parses with no errors and no warnings, and holds the hospital in the brief", () => {
    const parsed = parseExcelFile(toArrayBuffer(buildSampleWorkbook(TODAY)));
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);

    // two units, each with its own people: 33 in Med-Surg, 13 in the ICU
    expect(parsed.staff).toHaveLength(46);
    const medSurg = parsed.staff.filter((s) => s.homeUnit === "Med-Surg");
    const icu = parsed.staff.filter((s) => s.homeUnit === "ICU");
    expect(medSurg).toHaveLength(33);
    expect(icu).toHaveLength(13);
    const count = (pred: (s: (typeof parsed.staff)[number]) => boolean) =>
      medSurg.filter(pred).length;
    expect(count((s) => s.role === "RN")).toBe(16);
    expect(count((s) => s.role === "LPN")).toBe(7);
    expect(count((s) => s.role === "CNA")).toBe(10);

    // role x employment type
    const table: Record<string, number> = {};
    for (const s of medSurg) {
      const key = `${s.role}/${s.employmentType}`;
      table[key] = (table[key] ?? 0) + 1;
    }
    expect(table).toEqual({
      "RN/full_time": 8,
      "RN/part_time": 2,
      "RN/float": 1,
      "RN/per_diem": 2,
      "RN/agency": 3,
      "LPN/full_time": 4,
      "LPN/part_time": 2,
      "LPN/per_diem": 1,
      "CNA/full_time": 6,
      "CNA/part_time": 1,
      "CNA/per_diem": 1,
      "CNA/agency": 1,
      "CNA/float": 1,
    });

    // everyone is on one of the two units and exactly three nurses are
    // cross-trained for the other one, nobody is Level 1, names and emails are
    // unique
    expect(
      parsed.staff.every((s) => ["Med-Surg", "ICU"].includes(s.homeUnit ?? "")),
    ).toBe(true);
    expect(
      parsed.staff
        .filter((s) => s.crossTrainedUnits.length > 0)
        .map((s) => `${s.firstName} ${s.lastName}: ${s.crossTrainedUnits}`)
        .sort(),
    ).toEqual([
      "Kevin Turner: ICU",
      "Naomi Whitaker: Med-Surg",
      "Tiffany Ross: ICU",
    ]);
    expect(parsed.staff.every((s) => s.icuCompetencyLevel >= 2)).toBe(true);
    expect(parsed.staff.every((s) => s.maxHoursPerWeek === 40)).toBe(true);
    expect(parsed.staff.every((s) => s.maxConsecutiveDays === 3)).toBe(true);
    expect(
      new Set(parsed.staff.map((s) => `${s.firstName} ${s.lastName}`)).size,
    ).toBe(46);
    expect(new Set(parsed.staff.map((s) => s.email)).size).toBe(46);
    expect(
      parsed.staff.every(
        (s) =>
          /^325-555-01\d\d$/.test(s.phone ?? "") &&
          s.hireDate >= "2012-01-01" &&
          s.hireDate <= "2025-12-31",
      ),
    ).toBe(true);

    // the two demo logins
    const james = parsed.staff.find(
      (s) => s.firstName === "James" && s.lastName === "Wilson",
    );
    expect(james).toMatchObject({
      email: "james.wilson@cah.local",
      role: "RN",
      employmentType: "full_time",
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
      preferredShift: "night",
    });
    const olivia = parsed.staff.find(
      (s) => s.firstName === "Olivia" && s.lastName === "Bennett",
    );
    expect(olivia).toMatchObject({
      email: "olivia.bennett@cah.local",
      role: "RN",
      employmentType: "per_diem",
    });

    // charge-qualified RNs by level
    const fullTimeRNs = medSurg.filter(
      (s) => s.role === "RN" && s.employmentType === "full_time",
    );
    expect(
      fullTimeRNs.filter(
        (s) => s.icuCompetencyLevel === 5 && s.isChargeNurseQualified,
      ),
    ).toHaveLength(2);
    expect(
      fullTimeRNs.filter(
        (s) => s.icuCompetencyLevel === 4 && s.isChargeNurseQualified,
      ),
    ).toHaveLength(4);
    expect(fullTimeRNs.filter((s) => s.icuCompetencyLevel === 3)).toHaveLength(
      2,
    );
    // agency charge RNs, the reserve for a week when the unit's own charge
    // nurses are away: two in Med-Surg, one in the ICU, each an RN, Level 4,
    // charge-qualified; the other agency staff are not charge-qualified
    const agencyCharge = parsed.staff
      .filter((s) => s.employmentType === "agency" && s.isChargeNurseQualified)
      .map(
        (s) =>
          `${s.firstName} ${s.lastName}: ${s.role} L${s.icuCompetencyLevel} ${s.homeUnit}`,
      )
      .sort();
    expect(agencyCharge).toEqual([
      "Abigail Owens: RN L4 ICU",
      "Yvonne Marsh: RN L4 Med-Surg",
      "Zachary Nolan: RN L4 Med-Surg",
    ]);
    expect(
      parsed.staff.filter(
        (s) => s.employmentType === "agency" && !s.isChargeNurseQualified,
      ),
    ).toHaveLength(2);
    expect(fullTimeRNs.filter((s) => s.weekendExempt)).toHaveLength(1);
    expect(parsed.staff.filter((s) => s.weekendExempt)).toHaveLength(1);

    // preferred days off: never the same day for more than three of one role
    // in one unit
    for (const unitStaff of [medSurg, icu])
      for (const role of ["RN", "LPN", "CNA"]) {
        const perDay = new Map<string, number>();
        for (const s of unitStaff.filter((x) => x.role === role))
          for (const d of s.preferredDaysOff)
            perDay.set(d, (perDay.get(d) ?? 0) + 1);
        for (const [day, n] of perDay)
          expect(
            n,
            `${unitStaff[0].homeUnit} ${role} days off on ${day}`,
          ).toBeLessThanOrEqual(3);
      }

    // per-diem availability: three weekdays each, all seven covered between
    // the four Med-Surg per-diem staff; the ICU's one has three
    const perDiem = medSurg.filter((s) => s.employmentType === "per_diem");
    expect(perDiem).toHaveLength(4);
    for (const s of perDiem) expect(s.prnAvailableDays).toHaveLength(3);
    expect(new Set(perDiem.flatMap((s) => s.prnAvailableDays)).size).toBe(7);

    // the ICU's people: 13 RNs (no LVN, no CNA), each on her own unit's roster
    expect(icu.every((s) => s.role === "RN")).toBe(true);
    const icuTable: Record<string, number> = {};
    for (const s of icu)
      icuTable[s.employmentType] = (icuTable[s.employmentType] ?? 0) + 1;
    expect(icuTable).toEqual({
      full_time: 9,
      part_time: 2,
      per_diem: 1,
      agency: 1,
    });
    expect(
      icu.find((s) => s.employmentType === "per_diem")?.prnAvailableDays,
    ).toHaveLength(3);
    // 9 x 36 h + 2 x 24 h = 372 h, 111% of the 336 h weekly need
    const icuRegular = icu.filter(
      (s) => !["per_diem", "agency"].includes(s.employmentType),
    );
    const contractHours = (s: (typeof icu)[number]) => s.fte * 40;
    const icuContract = icuRegular.reduce((n, s) => n + contractHours(s), 0);
    expect(icuContract).toBe(372);
    expect(icuContract / 336).toBeGreaterThanOrEqual(1.05);
    expect(icuContract / 336).toBeLessThanOrEqual(1.15);
    // levels: 2 at Level 5 and 4 at Level 4 (all charge-qualified), 3 at
    // Level 3, 2 at Level 2 (regular staff), none at Level 1
    const level = (n: number) =>
      icuRegular.filter((s) => s.icuCompetencyLevel === n);
    expect(level(5).filter((s) => s.isChargeNurseQualified)).toHaveLength(2);
    expect(level(4).filter((s) => s.isChargeNurseQualified)).toHaveLength(4);
    expect(level(3)).toHaveLength(3);
    expect(level(2)).toHaveLength(2);
    expect(icu.filter((s) => s.icuCompetencyLevel < 2)).toHaveLength(0);
    // six of the ICU's own nurses, and the agency charge RN
    expect(icu.filter((s) => s.isChargeNurseQualified)).toHaveLength(7);
    // shift preferences are satisfiable: those who prefer a shift type or have
    // none hold at least the 168 contract hours of its places (7 x 2 RN x 12 h)
    const holds = (types: string[]) =>
      icuRegular
        .filter((s) => types.includes(s.preferredShift))
        .reduce((n, s) => n + contractHours(s), 0);
    expect(holds(["night", "any"])).toBeGreaterThanOrEqual(168);
    expect(holds(["day", "any"])).toBeGreaterThanOrEqual(168);

    // units and census bands
    expect(parsed.units).toEqual([
      {
        name: "Med-Surg",
        description:
          "Medical-Surgical and Swing Bed, 21 beds, usual census 8 to 12",
        minStaffDay: 3,
        minStaffNight: 2,
        weekendShiftsRequired: 3,
        holidayShiftsRequired: 1,
      },
      {
        name: "ICU",
        description: "Intensive Care, 4 beds, usual census 2 to 3",
        minStaffDay: 2,
        minStaffNight: 2,
        weekendShiftsRequired: 3,
        holidayShiftsRequired: 1,
      },
    ]);
    expect(
      parsed.censusBands
        .filter((b) => b.unit === "Med-Surg")
        .map((b) => [
          b.name,
          b.color,
          b.minPatients,
          b.maxPatients,
          b.requiredRNs,
          b.requiredLPNs,
          b.requiredCNAs,
          b.requiredRNsNight,
          b.requiredLPNsNight,
          b.requiredCNAsNight,
          b.patientToNurseRatio,
        ]),
    ).toEqual([
      ["Low Census", "blue", 1, 5, 1, 1, 1, 1, 1, 0, "6:1"],
      ["Normal Census", "green", 6, 12, 2, 1, 2, 2, 1, 1, "6:1"],
      ["High Census", "yellow", 13, 18, 3, 1, 2, 3, 1, 1, "6:1"],
      ["Critical Census", "red", 19, 21, 3, 2, 3, 3, 2, 2, "6:1"],
    ]);
    // the ICU grid is the same by day and by night (night columns blank)
    expect(
      parsed.censusBands
        .filter((b) => b.unit === "ICU")
        .map((b) => [
          b.name,
          b.color,
          b.minPatients,
          b.maxPatients,
          b.requiredRNs,
          b.requiredLPNs,
          b.requiredCNAs,
          b.requiredRNsNight,
          b.requiredLPNsNight,
          b.requiredCNAsNight,
        ]),
    ).toEqual([
      ["Low Census", "blue", 1, 1, 1, 0, 0, null, null, null],
      ["Normal Census", "green", 2, 3, 2, 0, 0, null, null, null],
      ["High Census", "yellow", 4, 4, 3, 0, 0, null, null, null],
    ]);

    // holidays: this year's and next year's standard list
    expect(parsed.holidays.map((h) => [h.name, h.date])).toEqual(
      [...getStandardHolidays(2026), ...getStandardHolidays(2027)].map((h) => [
        h.name,
        h.date,
      ]),
    );
  });

  it("is deterministic for a given today, and leave follows today", () => {
    const a = buildSampleWorkbook(TODAY);
    const b = buildSampleWorkbook(new Date(TODAY.getTime()));
    expect(a.equals(b)).toBe(true);

    const later = parseExcelFile(
      toArrayBuffer(buildSampleWorkbook(new Date("2027-03-01T12:00:00Z"))),
    );
    expect(later.leaves.find((l) => l.status === "pending")?.startDate).toBe(
      "2027-03-21", // the pending LVN vacation, +20 days (ends +27)
    );
    expect(later.holidays.some((h) => h.date === "2027-12-25")).toBe(true);
    expect(later.holidays.some((h) => h.date === "2028-12-25")).toBe(true);
  });

  it("places leave relative to today: pending LVN vacation runs 20 to 27 days out, ICU RN leave 9 to 13", () => {
    const parsed = parseExcelFile(toArrayBuffer(buildSampleWorkbook(TODAY)));
    const staffOf = (l: { firstName: string; lastName: string }) =>
      parsed.staff.find(
        (s) => s.firstName === l.firstName && s.lastName === l.lastName,
      )!;

    expect(parsed.leaves).toHaveLength(5);

    const pendingLvn = parsed.leaves.find(
      (l) => l.status === "pending" && staffOf(l).role === "LPN",
    )!;
    expect(staffOf(pendingLvn).employmentType).toBe("full_time");
    expect(pendingLvn.leaveType).toBe("vacation");
    expect(pendingLvn.startDate).toBe("2026-12-06"); // 2026-11-16 + 20
    expect(pendingLvn.endDate).toBe("2026-12-13"); // + 27: a week-long request

    const approvedVacation = parsed.leaves.find(
      (l) =>
        l.status === "approved" &&
        l.leaveType === "vacation" &&
        staffOf(l).homeUnit === "Med-Surg",
    )!;
    expect(staffOf(approvedVacation)).toMatchObject({
      role: "RN",
      employmentType: "full_time",
      icuCompetencyLevel: 3,
    });
    expect([approvedVacation.startDate, approvedVacation.endDate]).toEqual([
      "2026-11-25",
      "2026-11-29",
    ]);

    // the ICU's approved leave: an ICU RN, five days, 9 to 13 days out
    const icuLeave = parsed.leaves.find((l) => staffOf(l).homeUnit === "ICU")!;
    expect(staffOf(icuLeave).role).toBe("RN");
    expect(icuLeave.status).toBe("approved");
    expect([icuLeave.startDate, icuLeave.endDate]).toEqual([
      "2026-11-25",
      "2026-11-29",
    ]);

    const sick = parsed.leaves.find((l) => l.leaveType === "sick")!;
    expect(sick.status).toBe("approved");
    expect(staffOf(sick)).toMatchObject({
      role: "CNA",
      employmentType: "full_time",
    });
    expect([sick.startDate, sick.endDate]).toEqual([
      "2026-11-19",
      "2026-11-20",
    ]);

    const pendingPersonal = parsed.leaves.find(
      (l) => l.status === "pending" && l.leaveType === "personal",
    )!;
    expect(staffOf(pendingPersonal)).toMatchObject({
      role: "RN",
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    expect([pendingPersonal.startDate, pendingPersonal.endDate]).toEqual([
      "2026-12-02",
      "2026-12-02",
    ]);
  });

  it("every one of the 46 staff has an hourly rate set by the rule, inside the ranges of her role and employment type", () => {
    const parsed = parseExcelFile(toArrayBuffer(buildSampleWorkbook(TODAY)));
    expect(parsed.staff).toHaveLength(46);
    expect(parsed.warnings).toEqual([]);
    // [lowest, highest] by stored role and employment type, before the
    // rounding to $0.25 (so a quarter of a dollar of slack on each side).
    const base = {
      RN: [36, 45],
      LPN: [24, 29],
      CNA: [15, 18],
    } as const;
    const seen = new Map<string, number[]>();
    for (const s of parsed.staff) {
      const rate = s.hourlyRate;
      expect(rate, `${s.firstName} ${s.lastName}`).not.toBeNull();
      expect(rate! * 4, `${s.firstName} ${s.lastName}`).toBe(
        Math.round(rate! * 4),
      );
      const [lo0, hi0] = base[s.role];
      const icu = s.role === "RN" && s.homeUnit === "ICU";
      let lo = lo0 + (icu ? 2 : 0);
      let hi = icu ? 47 : hi0;
      if (s.employmentType === "float") {
        lo += 4;
        hi += 4;
      } else if (s.employmentType === "per_diem") {
        lo *= 1.15;
        hi *= 1.15;
      }
      if (s.employmentType === "agency") {
        expect(rate).toBe({ RN: 85, LPN: 55, CNA: 38 }[s.role]);
      } else {
        expect(rate!, `${s.firstName} ${s.lastName}`).toBeGreaterThanOrEqual(
          lo - 0.25,
        );
        expect(rate!, `${s.firstName} ${s.lastName}`).toBeLessThanOrEqual(
          hi + 0.25,
        );
      }
      const key = `${s.role} ${s.employmentType}${icu ? " ICU" : ""}`;
      seen.set(key, [...(seen.get(key) ?? []), rate!]);
    }
    // A rate worked out by hand: Carlos Mendez, ICU RN, Level 2, hired
    // 2024-01-29: $36 + $0 + $0.50 x 1 year + $2 (ICU) = $38.50.
    const carlos = parsed.staff.find((s) => s.firstName === "Carlos")!;
    expect(carlos.hourlyRate).toBe(38.5);
    // James Wilson, RN Level 5, 10 years: 36 + 4 + 5 = 45, at the cap.
    const james = parsed.staff.find((s) => s.firstName === "James")!;
    expect(james.hourlyRate).toBe(45);
    // The rule is one function of the person and the build day.
    expect(
      sampleHourlyRate(
        {
          role: "CNA",
          employment: "float",
          level: 2,
          hired: "2020-06-01",
        },
        new Date(Date.UTC(2026, 10, 16)),
      ),
    ).toBe(20.5); // 15 + 0.30 x 5 = 16.5, + 4 float
    // Years of service count to 1 January of the build day's year, so the
    // rates (and the committed snapshot) change only once a year.
    const hired = {
      role: "RN",
      employment: "full_time",
      level: 3,
      hired: "2020-06-01",
    } as const;
    expect(sampleHourlyRate(hired, new Date(Date.UTC(2026, 0, 1)))).toBe(
      sampleHourlyRate(hired, new Date(Date.UTC(2026, 11, 31))),
    );
  });

  it.each(SNAPSHOTS)(
    "the committed $label snapshot's Staff sheet equals the code's, row for row",
    ({ file, build }) => {
      const committed = fs.readFileSync(file);
      expect(staffSheetRows(committed)).toEqual(staffSheetRows(build()));
    },
  );

  it.each(SNAPSHOTS)(
    "the committed $label snapshot's Units, Census Bands and Staff Leave sheets equal the code's",
    ({ file, build }) => {
      const committed = fs.readFileSync(file);
      const built = build();
      expect(sheetRows(committed, "Units")).toEqual(sheetRows(built, "Units"));
      expect(sheetRows(committed, "Census Bands")).toEqual(
        sheetRows(built, "Census Bands"),
      );
      // Leave dates are relative to the day the workbook was built, so the
      // Start Date and End Date columns are left out of the comparison.
      const withoutDates = (rows: unknown[][]) =>
        rows.map((row, i) => {
          if (i === 0) return row;
          const copy = [...row];
          copy[3] = "(date)";
          copy[4] = "(date)";
          return copy;
        });
      const leaveHeader = sheetRows(built, "Staff Leave")[0];
      expect(leaveHeader[3]).toBe("Start Date");
      expect(leaveHeader[4]).toBe("End Date");
      expect(withoutDates(sheetRows(committed, "Staff Leave"))).toEqual(
        withoutDates(sheetRows(built, "Staff Leave")),
      );
    },
  );

  it("the sample the app hands out is the full roster minus three named nurses, with two rows and one leave request changed and nothing else", () => {
    const leftOut = ["Brenda Jenkins", "Tamara Hughes", "Leah Hartman"];
    const full = buildSampleWorkbook(TODAY);
    const trimmed = buildSampleWorkbook(TODAY, { trimmed: true });
    const rows = staffSheetRows(full);
    const nameOf = (r: unknown[]) => `${r[0]} ${r[1]}`;
    expect(rows.map(nameOf)).toEqual(expect.arrayContaining(leftOut));
    const column = (name: string) => rows[0].indexOf(name);
    const changed: Record<string, Record<string, unknown>> = {
      "Emily Cooper": { "Employment Type": "part_time", FTE: 0.6 },
      "Naomi Whitaker": { "PRN Available Days": "Mon, Tue, Wed, Thu, Sat" },
    };
    expect(staffSheetRows(trimmed)).toEqual(
      rows
        .filter((r) => !leftOut.includes(nameOf(r)))
        .map((r) => {
          const copy = [...r];
          for (const [name, value] of Object.entries(changed[nameOf(r)] ?? {}))
            copy[column(name)] = value as (typeof copy)[number];
          return copy;
        }),
    );
    expect(staffSheetRows(trimmed)).toHaveLength(1 + 43);
    for (const sheet of ["Units", "Holidays", "Census Bands"])
      expect(sheetRows(trimmed, sheet), sheet).toEqual(sheetRows(full, sheet));
    // The LVN's pending week belongs to an LVN who is in the file.
    expect(sheetRows(trimmed, "Staff Leave")).toEqual(
      sheetRows(full, "Staff Leave").map((r) =>
        nameOf(r) === "Brenda Jenkins" ? ["Yolanda", "Long", ...r.slice(2)] : r,
      ),
    );
  });

  it("GET /api/import on an empty database serves the trimmed sample, freshly built", async () => {
    vi.resetModules();
    const dbMod = await import("@/db");
    trackHandle(dbMod.sqlite);
    const route = await import("@/app/api/import/route");
    const res = await route.GET(new Request("http://localhost/api/import"));
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename=simplescheduleai-sample-roster.xlsx",
    );
    const served = Buffer.from(await res.arrayBuffer());
    // The fake clock is pinned to TODAY, so the served leave dates match it.
    expect(served.equals(buildSampleWorkbook(TODAY, { trimmed: true }))).toBe(
      true,
    );
  });

  it("GET /api/import?sample=short-staffed on an empty database serves the short-staffed workbook; any other value serves the default one", async () => {
    vi.resetModules();
    const dbMod = await import("@/db");
    trackHandle(dbMod.sqlite);
    const route = await import("@/app/api/import/route");
    const res = await route.GET(
      new Request("http://localhost/api/import?sample=short-staffed"),
    );
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename=simplescheduleai-sample-short-staffed.xlsx",
    );
    const served = Buffer.from(await res.arrayBuffer());
    expect(
      served.equals(buildSampleWorkbook(TODAY, { shortStaffed: true })),
    ).toBe(true);

    for (const query of [
      "?sample=other",
      "?sample=",
      "?sample=SHORT-STAFFED",
    ]) {
      const other = await route.GET(
        new Request(`http://localhost/api/import${query}`),
      );
      expect(other.headers.get("Content-Disposition"), query).toBe(
        "attachment; filename=simplescheduleai-sample-roster.xlsx",
      );
      expect(
        Buffer.from(await other.arrayBuffer()).equals(
          buildSampleWorkbook(TODAY, { trimmed: true }),
        ),
        query,
      ).toBe(true);
    }
  });

  it("GET /api/import?sample=short-staffed is still the sample once the hospital has staff; without it the current data is exported", async () => {
    await importWorkbook(buildSampleWorkbook(TODAY));
    const route = await import("@/app/api/import/route");
    const res = await route.GET(
      new Request("http://localhost/api/import?sample=short-staffed"),
    );
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename=simplescheduleai-sample-short-staffed.xlsx",
    );
    expect(
      Buffer.from(await res.arrayBuffer()).equals(
        buildSampleWorkbook(TODAY, { shortStaffed: true }),
      ),
    ).toBe(true);

    const own = await route.GET(new Request("http://localhost/api/import"));
    expect(own.headers.get("Content-Disposition")).toBe(
      "attachment; filename=simplescheduleai-data.xlsx",
    );
    // The export holds the imported staff, Kevin Turner among them.
    const names = staffSheetRows(Buffer.from(await own.arrayBuffer()))
      .slice(1)
      .map((r) => `${r[0]} ${r[1]}`);
    expect(names).toContain("Kevin Turner");
  });
});

describe("the demo hospital, imported and generated", () => {
  describe.each(
    ALIGNMENTS.flatMap((a) => a.seeds.map((seed) => ({ ...a, seed }))),
  )("$label, seed $seed", ({ today, start, end, seed }) => {
    it("fills every shift of both units with no agency staff, every nurse qualified for her unit, and callouts have candidates", async () => {
      vi.setSystemTime(today);
      const todayIso = today.toISOString().slice(0, 10);
      const secondWeek = addIsoDays(start, 7);
      // Med-Surg first, then the ICU, for the same dates in the same database.
      const [g, icu] = await importAndGenerateUnits(
        buildSampleWorkbook(today),
        ["Med-Surg", "ICU"],
        seed,
        { start, end },
      );
      expect(g.importBody.warnings).toEqual([]);
      expect(g.shiftIds).toHaveLength(84);

      // The import stored the night numbers beside the day numbers.
      const storedBands = (await import("@/db")).db
        .select()
        .from((await import("@/db/schema")).censusBand)
        .all()
        .filter((b) => b.unit === "Med-Surg")
        .sort((x, y) => x.minPatients - y.minPatients);
      expect(
        storedBands.map((b) => [
          b.color,
          b.requiredRNsNight,
          b.requiredLPNsNight,
          b.requiredCNAsNight,
        ]),
      ).toEqual([
        ["blue", 1, 1, 0],
        ["green", 2, 1, 1],
        ["yellow", 3, 1, 1],
        ["red", 3, 2, 2],
      ]);

      // Assertion 2: no staffing violation, no warning, no agency assignment.
      expect(
        g.staffingViolations.map((v) => g.describeShift(v.shiftId ?? "")),
        `seed ${seed}: staffing violations`,
      ).toEqual([]);
      expect(
        g.warnings.map((w) => g.describeShift(w.shiftId)),
        `seed ${seed}: job warnings`,
      ).toEqual([]);
      const agency = g.working.filter(
        (a) => g.staffById.get(a.staffId)?.employmentType === "agency",
      );
      expect(
        agency.map((a) => {
          const sh = g.ctx.shiftMap.get(a.shiftId);
          const s = g.staffById.get(a.staffId);
          return `${sh?.date} ${sh?.shiftType} ${s?.firstName} ${s?.lastName}`;
        }),
        `seed ${seed}: agency assignments`,
      ).toEqual([]);

      // Normal Census: every day shift holds exactly 2 RN + 1 LVN + 2 CNA,
      // every night shift exactly 2 RN + 1 LVN + 1 CNA.
      const mixOf = (shiftId: string) => {
        const roles = g.rolesOn(shiftId);
        return `${roles.filter((r) => r === "RN").length} RN + ${roles.filter((r) => r === "LPN").length} LVN + ${roles.filter((r) => r === "CNA").length} CNA`;
      };
      let usualDay = 0;
      let usualNight = 0;
      let days = 0;
      let nights = 0;
      const offMix: string[] = [];
      for (const shiftId of g.shiftIds) {
        const isNight = g.ctx.shiftMap.get(shiftId)?.shiftType === "night";
        const expected = isNight
          ? "2 RN + 1 LVN + 1 CNA"
          : "2 RN + 1 LVN + 2 CNA";
        if (isNight) nights++;
        else days++;
        if (mixOf(shiftId) === expected) {
          if (isNight) usualNight++;
          else usualDay++;
        } else {
          offMix.push(`${g.describeShift(shiftId)} => ${mixOf(shiftId)}`);
        }
      }
      console.log(
        `[sample-workbook] seed ${seed}: ${g.staffingViolations.length} staffing violations, ${g.warnings.length} warnings, ${agency.length} agency shifts, ${usualDay}/${days} day shifts hold exactly 2 RN, 1 LVN, 2 CNA, ${usualNight}/${nights} night shifts hold exactly 2 RN, 1 LVN, 1 CNA`,
      );
      expect(days, "day shifts").toBe(42);
      expect(nights, "night shifts").toBe(42);
      expect(offMix, `seed ${seed}: shifts off the Normal Census mix`).toEqual(
        [],
      );

      // ── Both units: shifts imported, no hard violation, no agency, and
      // each unit staffed by nurses qualified for it ──
      const dbMod = await import("@/db");
      const dbSchema = await import("@/db/schema");
      for (const unitName of ["Med-Surg", "ICU"]) {
        const defs = dbMod.db
          .select()
          .from(dbSchema.shiftDefinition)
          .all()
          .filter((d) => d.unit === unitName && d.isActive);
        expect(
          defs.map((d) => [d.name, d.startTime, d.endTime, d.durationHours]),
          `${unitName}: imported shifts`,
        ).toEqual(
          expect.arrayContaining([
            ["Day Shift", "07:00", "19:00", 12],
            ["Night Shift", "19:00", "07:00", 12],
          ]),
        );
      }
      for (const run of [g, icu]) {
        expect(
          run.result.hardViolations.map(
            (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
          ),
          `seed ${seed}: ${run.unit} hard violations from evaluateSchedule`,
        ).toEqual([]);
        expect(
          run.working
            .filter(
              (a) => run.staffById.get(a.staffId)?.employmentType === "agency",
            )
            .map((a) => a.id),
          `seed ${seed}: ${run.unit} agency assignments`,
        ).toEqual([]);
        const unqualified = run.working
          .filter((a) => {
            const p = run.staffById.get(a.staffId);
            return (
              !p ||
              !isQualifiedForUnit(
                {
                  homeUnit: p.homeUnit,
                  crossTrainedUnits: p.crossTrainedUnits ?? [],
                },
                run.unit,
              )
            );
          })
          .map((a) => {
            const sh = run.ctx.shiftMap.get(a.shiftId);
            const s = run.staffById.get(a.staffId);
            return `${s?.firstName} ${s?.lastName} (${s?.homeUnit}) ${sh?.date} ${sh?.shiftType} in the ${run.unit} schedule`;
          });
        expect(
          unqualified,
          `seed ${seed}: nurses in a ${run.unit} schedule not qualified for it`,
        ).toEqual([]);
      }

      // ── The ICU: Normal Census is 2 RN, no LVN, no CNA, day and night ──
      expect(icu.importBody.warnings).toEqual([]);
      expect(icu.shiftIds).toHaveLength(84);
      const icuBands = dbMod.db
        .select()
        .from(dbSchema.censusBand)
        .all()
        .filter((b) => b.unit === "ICU")
        .sort((x, y) => x.minPatients - y.minPatients);
      expect(
        icuBands.map((b) => [
          b.color,
          b.requiredRNs,
          b.requiredLPNs,
          b.requiredCNAs,
          b.requiredRNsNight,
          b.requiredLPNsNight,
          b.requiredCNAsNight,
        ]),
        "ICU grid as stored (night columns blank: same as day)",
      ).toEqual([
        ["blue", 1, 0, 0, null, null, null],
        ["green", 2, 0, 0, null, null, null],
        ["yellow", 3, 0, 0, null, null, null],
      ]);
      expect(
        icu.staffingViolations.map((v) => icu.describeShift(v.shiftId ?? "")),
        `seed ${seed}: ICU staffing violations`,
      ).toEqual([]);
      expect(
        icu.warnings.map((w) => icu.describeShift(w.shiftId)),
        `seed ${seed}: ICU job warnings`,
      ).toEqual([]);
      const icuOff: string[] = [];
      let icuDays = 0;
      let icuNights = 0;
      for (const shiftId of icu.shiftIds) {
        if (icu.ctx.shiftMap.get(shiftId)?.shiftType === "night") icuNights++;
        else icuDays++;
        const people = icu.working
          .filter((a) => a.shiftId === shiftId)
          .map((a) => ({
            a,
            s: icu.staffById.get(a.staffId)!,
          }));
        const problems: string[] = [];
        const roles = people.map((x) => x.s.role);
        if (roles.length !== 2 || roles.some((r) => r !== "RN"))
          problems.push(`mix is ${roles.join("+") || "empty"}, not RN+RN`);
        if (!people.some((x) => x.a.isChargeNurse && canBeCharge(x.s)))
          problems.push("no charge nurse who can be charge");
        if (
          people.some((x) => x.s.icuCompetencyLevel === 2) &&
          !people.some((x) => canSupervise(x.s))
        )
          problems.push("a Level 2 without a Level 4+ on the shift");
        if (problems.length > 0)
          icuOff.push(
            `${icu.describeShift(shiftId)} => ${problems.join("; ")}`,
          );
      }
      expect(icuDays, "ICU day shifts").toBe(42);
      expect(icuNights, "ICU night shifts").toBe(42);
      expect(icuOff, `seed ${seed}: ICU shifts off the rules`).toEqual([]);
      console.log(
        `[sample-workbook] seed ${seed}: ICU ${icu.staffingViolations.length} staffing violations, ${icu.result.hardViolations.length} hard violations, ${icu.warnings.length} warnings, ${icu.shiftIds.length - icuOff.length}/${icu.shiftIds.length} shifts hold exactly 2 RN with a charge nurse and supervision; Med-Surg ${g.result.hardViolations.length} hard violations`,
      );

      // Assertion 3 (seed 1 only): callout candidates in the second week.
      const checkCalloutCandidates = async () => {
        const { getEscalationOptions } =
          await import("@/lib/callout/escalation");
        const dayShiftDate = (shiftId: string) => {
          const sh = g.ctx.shiftMap.get(shiftId);
          return sh?.shiftType === "day" ? sh.date : null;
        };
        const ordered = [...g.working].sort((a, b) => {
          const sa = g.ctx.shiftMap.get(a.shiftId)!;
          const sb = g.ctx.shiftMap.get(b.shiftId)!;
          return (
            sa.date.localeCompare(sb.date) ||
            sa.shiftType.localeCompare(sb.shiftType) ||
            a.staffId.localeCompare(b.staffId)
          );
        });

        const chargeAssignment = ordered.find((a) => {
          const date = dayShiftDate(a.shiftId);
          return a.isChargeNurse && date !== null && date >= secondWeek;
        });
        expect(chargeAssignment, "a charge day shift in week 2").toBeDefined();
        const chargeCandidates = getEscalationOptions(
          chargeAssignment!.shiftId,
          chargeAssignment!.staffId,
        );
        const chargeEligible = chargeCandidates.filter((c) => c.isEligible);
        console.log(
          `[sample-workbook] charge callout on ${g.ctx.shiftMap.get(chargeAssignment!.shiftId)?.date}: ${chargeEligible.length} eligible of ${chargeCandidates.length} candidates`,
        );
        expect(
          chargeEligible.length,
          JSON.stringify(
            chargeCandidates.map((c) => [
              c.firstName,
              c.lastName,
              c.isEligible,
              c.ineligibilityReasons,
            ]),
          ),
        ).toBeGreaterThanOrEqual(3);
        for (const c of chargeEligible) expect(canBeCharge(c)).toBe(true);

        const lvnAssignment = ordered.find((a) => {
          const sh = g.ctx.shiftMap.get(a.shiftId);
          return (
            g.staffById.get(a.staffId)?.role === "LPN" &&
            sh !== undefined &&
            sh.date >= secondWeek
          );
        });
        expect(lvnAssignment, "an LVN shift in week 2").toBeDefined();
        const lvnCandidates = getEscalationOptions(
          lvnAssignment!.shiftId,
          lvnAssignment!.staffId,
        );
        const lvnEligible = lvnCandidates.filter((c) => c.isEligible);
        console.log(
          `[sample-workbook] LVN callout on ${g.ctx.shiftMap.get(lvnAssignment!.shiftId)?.date}: ${lvnEligible.length} eligible of ${lvnCandidates.length} candidates`,
        );
        expect(
          lvnEligible.length,
          JSON.stringify(
            lvnCandidates.map((c) => [
              c.firstName,
              c.lastName,
              c.isEligible,
              c.ineligibilityReasons,
            ]),
          ),
        ).toBeGreaterThanOrEqual(2);
      };
      if (seed === 1) await checkCalloutCandidates();

      // Approving the pending LVN vacation (runs after the callout checks,
      // because approval cancels her shifts in the window).
      const { db } = await import("@/db");
      const schema = await import("@/db/schema");
      const { and, eq, inArray } = await import("drizzle-orm");
      const lvnLeave = db
        .select()
        .from(schema.staffLeave)
        .all()
        .find(
          (l) =>
            l.status === "pending" &&
            l.leaveType === "vacation" &&
            g.staffById.get(l.staffId)?.role === "LPN",
        )!;
      expect(lvnLeave, "the pending LVN vacation row").toBeDefined();
      expect([lvnLeave.startDate, lvnLeave.endDate]).toEqual([
        addIsoDays(todayIso, 20),
        addIsoDays(todayIso, 27),
      ]);
      const inWindow = g.working.filter((a) => {
        const date = g.ctx.shiftMap.get(a.shiftId)?.date ?? "";
        return (
          a.staffId === lvnLeave.staffId &&
          date >= lvnLeave.startDate &&
          date <= lvnLeave.endDate
        );
      });
      expect(
        inWindow.map((a) => {
          const sh = g.ctx.shiftMap.get(a.shiftId);
          return `${sh?.date} ${sh?.shiftType}`;
        }),
        `seed ${seed}: her shifts in the leave window`,
      ).not.toEqual([]);

      // Leave opens coverage for posted schedules only (1.32.3): post it.
      db.update(schema.schedule).set({ status: "published" }).run();
      const leaveRoute = await import("@/app/api/staff-leave/[id]/route");
      const approveRes = await leaveRoute.PUT(
        new Request(`http://localhost/api/staff-leave/${lvnLeave.id}`, {
          method: "PUT",
          body: JSON.stringify({ status: "approved" }),
        }),
        { params: Promise.resolve({ id: lvnLeave.id }) },
      );
      expect(approveRes.status).toBe(200);

      const shiftIds = inWindow.map((a) => a.shiftId);
      const openShifts = db
        .select()
        .from(schema.openShift)
        .where(
          and(
            eq(schema.openShift.originalStaffId, lvnLeave.staffId),
            inArray(schema.openShift.shiftId, shiftIds),
          ),
        )
        .all();
      const callouts = db
        .select()
        .from(schema.callout)
        .where(
          and(
            eq(schema.callout.staffId, lvnLeave.staffId),
            inArray(schema.callout.shiftId, shiftIds),
          ),
        )
        .all();
      // 20+ days out is beyond the callout threshold: coverage requests.
      expect(callouts, `seed ${seed}: callouts`).toEqual([]);
      expect(openShifts.length, `seed ${seed}: coverage requests`).toBe(
        shiftIds.length,
      );
      const firstRoles: string[] = [];
      for (const o of openShifts) {
        const recs = o.recommendations ?? [];
        expect(
          recs.length,
          `seed ${seed}: candidates for ${o.shiftId}`,
        ).toBeGreaterThan(0);
        const role = g.staffById.get(recs[0].staffId)?.role ?? "(none)";
        firstRoles.push(role);
        expect(
          ["RN", "LPN"],
          `seed ${seed}: first candidate ${recs[0].staffId}`,
        ).toContain(role);
      }
      console.log(
        `[sample-workbook] seed ${seed}: approving the pending LVN leave gives ${openShifts.length} coverage requests (${shiftIds.length} shifts in the window), first candidates: ${firstRoles.join(", ")}`,
      );
    });
  });

  it("the old ICU sample: what the generator could not fill is exactly what the checker flags", async () => {
    const g = await importAndGenerate(
      fs.readFileSync(ICU_FIXTURE_PATH),
      "ICU",
      1,
    );

    const warned = new Set(g.warnings.map((w) => w.shiftId));
    const flagged = new Set(g.staffingViolations.map((v) => v.shiftId ?? ""));
    expect([...warned].sort()).toEqual([...flagged].sort());

    // The generator now fully covers the old ICU sample: every shift holds
    // at least 4 RNs.
    const shortShifts = g.shiftIds.filter(
      (id) => g.rolesOn(id).filter((r) => r === "RN").length < 4,
    );
    expect(
      shortShifts.map((id) => g.describeShift(id)),
      "ICU shifts with fewer than 4 RNs",
    ).toEqual([]);

    // Every shift of this schedule starts on the green (Normal Census) band.
    for (const shiftId of g.shiftIds) {
      const rns = g.rolesOn(shiftId).filter((r) => r === "RN").length;
      if (rns >= 4) continue;
      const warning = g.warnings.find((w) => w.shiftId === shiftId);
      expect(warning, g.describeShift(shiftId)).toBeDefined();
      expect(warning?.shortByRole ?? "", g.describeShift(shiftId)).toContain(
        "RN",
      );
    }
  });
});
