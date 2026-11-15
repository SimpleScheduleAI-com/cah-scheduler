/**
 * The demo workbook: parses clean, imports through the real import route into
 * a scratch database, and the schedule generator fully staffs it with no
 * agency staff, for fixed seeds. Also: callout candidates exist on the
 * generated schedule, the committed snapshot matches the code, leave dates
 * follow `today`, and the old ICU sample (kept as a fixture) still tells the
 * truth about what the generator could not fill.
 *
 * Same scratch-DB pattern as mixed-roster-generation.test.ts. The route's own
 * `new Date()` (it expands per-diem availability from "now") is pinned to the
 * test's `today` so the result does not depend on the day the test runs.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { parseExcelFile } from "@/lib/import/parse-excel";
import { getStandardHolidays } from "@/lib/holidays/standard-holidays";
import { canBeCharge } from "@/lib/staffing/qualifications";

vi.setConfig({ testTimeout: 180_000 });

const TODAY = new Date("2026-11-16T12:00:00Z");
const SCHEDULE_START = "2026-11-23";
const SCHEDULE_END = "2027-01-03"; // 6 weeks, 84 shifts
const SECOND_WEEK = "2026-11-30";
const SEEDS = [1, 2, 3];

/** `iso` (YYYY-MM-DD) plus `days`, as YYYY-MM-DD. */
function addIsoDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// (today, schedule start) alignments the generated demo schedule is checked
// under. The first is the original one, run for three seeds; the other two run
// one seed each to keep the run time down: a Wednesday today with the schedule
// starting three days later (a Saturday), and a mid-December today so the six
// weeks cross Christmas and New Year.
const ALIGNMENTS = [
  {
    label: "Monday today, schedule a week later",
    today: TODAY,
    start: SCHEDULE_START,
    end: SCHEDULE_END,
    seeds: SEEDS,
  },
  {
    label: "Wednesday today, schedule three days later",
    today: new Date("2026-11-18T12:00:00Z"),
    start: "2026-11-21",
    end: "2027-01-01",
    seeds: [1],
  },
  {
    label: "mid-December today, schedule crosses Christmas and New Year",
    today: new Date("2026-12-14T12:00:00Z"),
    start: "2026-12-21",
    end: "2027-01-31",
    seeds: [1],
  },
];
const STAFFING_RULES = ["min-staff", "charge-nurse", "level2-supervision"];
const SNAPSHOT_PATH = path.join(
  process.cwd(),
  "public",
  "sample-hospital-data.xlsx",
);
const ICU_FIXTURE_PATH = path.join(
  process.cwd(),
  "src",
  "__tests__",
  "fixtures",
  "icu-sample-v1.11.xlsx",
);

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "sample-workbook-test-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(
      `drizzle-kit push failed for template DB: ${push.stdout}\n${push.stderr}`,
    );
  }
}, 60_000);

beforeEach(() => {
  scratchDbPath = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratchDbPath);
  process.env.DATABASE_PATH = scratchDbPath;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
});

afterEach(() => {
  vi.useRealTimers();
  for (const handle of openHandles) {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
  openHandles = [];
  process.env = { ...ORIGINAL_ENV };
});

afterAll(() => {
  fs.rmSync(baseDir, { recursive: true, force: true });
});

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

/** The Staff sheet as an array of rows (header row first). */
function staffSheetRows(buf: Buffer): unknown[][] {
  const wb = XLSX.read(buf, { type: "buffer" });
  return XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
    header: 1,
    defval: "",
  }) as unknown[][];
}

/**
 * Imports `workbook` through the real import route into the scratch database,
 * creates a 6-week schedule for `unit` through the real schedules route, runs
 * one generation job, and reads back what the assertions need.
 */
async function importAndGenerate(
  workbook: Buffer,
  unit: string,
  seed: number,
  period: { start: string; end: string } = {
    start: SCHEDULE_START,
    end: SCHEDULE_END,
  },
) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  const importRoute = await import("@/app/api/import/route");
  const form = new FormData();
  form.append("file", new File([new Uint8Array(workbook)], "sample.xlsx"));
  const importRes = await importRoute.POST(
    new Request("http://localhost/api/import", { method: "POST", body: form }),
  );
  const importBody = await importRes.json();
  expect(importRes.status, JSON.stringify(importBody)).toBe(200);
  expect(importBody.success).toBe(true);

  const schedulesRoute = await import("@/app/api/schedules/route");
  const createRes = await schedulesRoute.POST(
    new Request("http://localhost/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        name: "Six-week test",
        startDate: period.start,
        endDate: period.end,
        unit,
      }),
    }),
  );
  expect(createRes.status).toBe(201);
  const created = await createRes.json();
  const scheduleId: string = created.id;

  const job = db
    .insert(schema.generationJob)
    .values({
      scheduleId,
      status: "pending",
      progress: 0,
      currentPhase: "Queued",
    })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  await runGenerationJob(job.id, scheduleId, { seed });

  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  expect(finished?.error).toBeNull();
  expect(finished?.status).toBe("completed");
  const warnings = finished?.warnings ?? [];

  const { evaluateSchedule, buildContext } =
    await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const result = evaluateSchedule(scheduleId);
  const ctx = buildContext(scheduleId);

  const staffById = new Map(
    db
      .select()
      .from(schema.staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const working = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, scheduleId))
    .all()
    .filter((a) => isWorkingStatus(a.status));
  const rolesOn = (shiftId: string) =>
    working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => staffById.get(a.staffId)?.role ?? "");

  const staffingViolations = result.hardViolations.filter((v) =>
    STAFFING_RULES.includes(v.ruleId),
  );

  const describeShift = (shiftId: string) => {
    const sh = ctx.shiftMap.get(shiftId);
    const people = working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => {
        const s = staffById.get(a.staffId);
        return `${s?.firstName} ${s?.lastName}(${s?.role}${a.isChargeNurse ? ",charge" : ""})`;
      })
      .join(" ");
    const viols = staffingViolations
      .filter((v) => v.shiftId === shiftId)
      .map((v) => `[${v.ruleId}] ${v.description}`)
      .join(" | ");
    const warn = warnings
      .filter((w) => w.shiftId === shiftId)
      .map((w) => `${w.shortByRole ?? "(charge)"}: ${w.reasons.join("; ")}`)
      .join(" | ");
    return `${shiftId} ${sh?.date} ${sh?.shiftType}: people=${people}; violations=${viols || "none"}; warnings=${warn || "none"}`;
  };

  return {
    seed,
    scheduleId,
    importBody,
    warnings,
    result,
    ctx,
    staffById,
    working,
    rolesOn,
    staffingViolations,
    describeShift,
    shiftIds: [...ctx.shiftMap.keys()],
  };
}

describe("the demo workbook", () => {
  it("parses with no errors and no warnings, and holds the hospital in the brief", () => {
    const parsed = parseExcelFile(toArrayBuffer(buildSampleWorkbook(TODAY)));
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);

    expect(parsed.staff).toHaveLength(39);
    const count = (pred: (s: (typeof parsed.staff)[number]) => boolean) =>
      parsed.staff.filter(pred).length;
    expect(count((s) => s.role === "RN")).toBe(20);
    expect(count((s) => s.role === "LPN")).toBe(7);
    expect(count((s) => s.role === "CNA")).toBe(12);

    // role x employment type
    const table: Record<string, number> = {};
    for (const s of parsed.staff) {
      const key = `${s.role}/${s.employmentType}`;
      table[key] = (table[key] ?? 0) + 1;
    }
    expect(table).toEqual({
      "RN/full_time": 11,
      "RN/part_time": 2,
      "RN/float": 2,
      "RN/per_diem": 3,
      "RN/agency": 2,
      "LPN/full_time": 5,
      "LPN/part_time": 1,
      "LPN/per_diem": 1,
      "CNA/full_time": 8,
      "CNA/part_time": 1,
      "CNA/per_diem": 1,
      "CNA/agency": 1,
      "CNA/float": 1,
    });

    // everyone is on the one unit, nobody is Level 1, names and emails are unique
    expect(parsed.staff.every((s) => s.homeUnit === "Med-Surg")).toBe(true);
    expect(parsed.staff.every((s) => s.crossTrainedUnits.length === 0)).toBe(
      true,
    );
    expect(parsed.staff.every((s) => s.icuCompetencyLevel >= 2)).toBe(true);
    expect(parsed.staff.every((s) => s.maxHoursPerWeek === 40)).toBe(true);
    expect(parsed.staff.every((s) => s.maxConsecutiveDays === 3)).toBe(true);
    expect(
      new Set(parsed.staff.map((s) => `${s.firstName} ${s.lastName}`)).size,
    ).toBe(39);
    expect(new Set(parsed.staff.map((s) => s.email)).size).toBe(39);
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
    const fullTimeRNs = parsed.staff.filter(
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
      5,
    );
    expect(fullTimeRNs.filter((s) => s.weekendExempt)).toHaveLength(1);
    expect(parsed.staff.filter((s) => s.weekendExempt)).toHaveLength(1);

    // preferred days off: never the same day for more than three of one role
    for (const role of ["RN", "LPN", "CNA"]) {
      const perDay = new Map<string, number>();
      for (const s of parsed.staff.filter((x) => x.role === role))
        for (const d of s.preferredDaysOff)
          perDay.set(d, (perDay.get(d) ?? 0) + 1);
      for (const [day, n] of perDay)
        expect(n, `${role} days off on ${day}`).toBeLessThanOrEqual(3);
    }

    // per-diem availability: three weekdays each, all seven covered between them
    const perDiem = parsed.staff.filter((s) => s.employmentType === "per_diem");
    expect(perDiem).toHaveLength(5);
    for (const s of perDiem) expect(s.prnAvailableDays).toHaveLength(3);
    expect(new Set(perDiem.flatMap((s) => s.prnAvailableDays)).size).toBe(7);

    // unit and census bands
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
    ]);
    expect(
      parsed.censusBands.map((b) => [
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

  it("places leave relative to today: pending LVN vacation runs 20 to 27 days out", () => {
    const parsed = parseExcelFile(toArrayBuffer(buildSampleWorkbook(TODAY)));
    const staffOf = (l: { firstName: string; lastName: string }) =>
      parsed.staff.find(
        (s) => s.firstName === l.firstName && s.lastName === l.lastName,
      )!;

    expect(parsed.leaves).toHaveLength(4);

    const pendingLvn = parsed.leaves.find(
      (l) => l.status === "pending" && staffOf(l).role === "LPN",
    )!;
    expect(staffOf(pendingLvn).employmentType).toBe("full_time");
    expect(pendingLvn.leaveType).toBe("vacation");
    expect(pendingLvn.startDate).toBe("2026-12-06"); // 2026-11-16 + 20
    expect(pendingLvn.endDate).toBe("2026-12-13"); // + 27: a week-long request

    const approvedVacation = parsed.leaves.find(
      (l) => l.status === "approved" && l.leaveType === "vacation",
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

  it("the committed snapshot's Staff sheet equals the code's, row for row", () => {
    const committed = fs.readFileSync(SNAPSHOT_PATH);
    expect(staffSheetRows(committed)).toEqual(
      staffSheetRows(buildSampleWorkbook(TODAY)),
    );
  });

  it("GET /api/import on an empty database serves a freshly built workbook", async () => {
    vi.resetModules();
    const dbMod = await import("@/db");
    openHandles.push(dbMod.sqlite);
    const route = await import("@/app/api/import/route");
    const res = await route.GET();
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename=cah-scheduler-sample-data.xlsx",
    );
    const served = Buffer.from(await res.arrayBuffer());
    // The fake clock is pinned to TODAY, so the served leave dates match it.
    expect(served.equals(buildSampleWorkbook(TODAY))).toBe(true);
  });
});

describe("the demo hospital, imported and generated", () => {
  describe.each(
    ALIGNMENTS.flatMap((a) => a.seeds.map((seed) => ({ ...a, seed }))),
  )("$label, seed $seed", ({ today, start, end, seed }) => {
    it("fills every shift with no agency staff, and callouts have candidates", async () => {
      vi.setSystemTime(today);
      const todayIso = today.toISOString().slice(0, 10);
      const secondWeek = addIsoDays(start, 7);
      const g = await importAndGenerate(
        buildSampleWorkbook(today),
        "Med-Surg",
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
