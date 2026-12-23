import { formatDateAs } from "@/lib/date/display";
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
import {
  countCoverFlags,
  describeUnderstaffed,
  placeShortReasons,
  buildStateFrom,
} from "@/lib/engine/scheduler/understaffed";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { computeCoverage, formatCounts } from "@/lib/staffing/coverage";
import { shiftNeed } from "@/lib/staffing/need";
import { BALANCED } from "@/lib/engine/scheduler/weight-profiles";
import {
  makeShift,
  makeStaff,
  makeNeed,
  defaultUnitConfig,
} from "../helpers/context";

vi.setConfig({ testTimeout: 120_000 });

// ─── Fixtures (unit tests) ────────────────────────────────────────────────────

const MS = "Med-Surg";
const DAY = "2026-02-10";

function msShift(
  id: string,
  need: ReturnType<typeof makeNeed>,
  overrides: Partial<ShiftInfo> = {},
): ShiftInfo {
  return makeShift({
    id,
    date: DAY,
    unit: MS,
    need,
    requiredStaffCount: need.total,
    ...overrides,
  });
}

function person(id: string, overrides: Partial<StaffInfo> = {}): StaffInfo {
  return makeStaff({ id, homeUnit: MS, ...overrides });
}

function draft(
  staffId: string,
  shiftId: string,
  isChargeNurse = false,
): AssignmentDraft {
  return {
    shiftId,
    staffId,
    date: DAY,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: MS,
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

function buildCtx(
  shifts: ShiftInfo[],
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: MS,
    publicHolidays: [],
    ...overrides,
  };
}

const NO_GENUINE =
  "genuine shortage — no eligible staff available after repair";

// ─── describeUnderstaffed / placeShortReasons ─────────────────────────────────

describe("describeUnderstaffed", () => {
  it("a shift short 1 RN where every RN is on it: no more staff of that role", () => {
    const shift = msShift("A", makeNeed(2, 0, 0));
    const staff = [person("rn1"), person("cna1", { role: "CNA" })];
    const ctx = buildCtx([shift], staff);
    const out = describeUnderstaffed(
      [draft("rn1", "A"), draft("cna1", "A")],
      ctx,
    );
    expect(out).toHaveLength(1);
    expect(out[0].shortByRole).toBe("1 RN");
    expect(out[0].reasons).toEqual([
      "RN: no more staff of this role available",
    ]);
  });

  it("a shift short 1 RN where the only free RN fails a hard rule: a real reason", () => {
    const shift = msShift("A", makeNeed(2, 0, 0));
    const staff = [person("rn1"), person("rn2")];
    const ctx = buildCtx([shift], staff, {
      staffLeaves: [
        {
          staffId: "rn2",
          startDate: DAY,
          endDate: DAY,
          status: "approved",
        },
      ],
    });
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out).toHaveLength(1);
    expect(out[0].shortByRole).toBe("1 RN");
    expect(out[0].reasons).toHaveLength(1);
    expect(out[0].reasons[0]).toMatch(/^RN: /);
    expect(out[0].reasons[0]).not.toBe(
      "RN: no more staff of this role available",
    );
    expect(out[0].reasons[0]).not.toBe("RN: no staff of this role");
    expect(out[0].reasons[0]).toBe("RN: on approved leave");
  });

  it("a short RN place whose only free RN is trained for another unit says 'not trained for <Unit>'", () => {
    const shift = msShift("A", makeNeed(2, 0, 0));
    const staff = [person("rn1"), person("rn2", { homeUnit: "ICU" })];
    const ctx = buildCtx([shift], staff);
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out).toHaveLength(1);
    expect(out[0].reasons).toEqual(["RN: not trained for Med-Surg"]);
  });

  it("a short RN place whose only free RN holds another unit's overlapping shift names that shift", () => {
    const shift = msShift("A", makeNeed(2, 0, 0));
    const staff = [
      person("rn1"),
      person("rn2", { crossTrainedUnits: ["ICU"] }),
    ];
    const ctx = buildCtx([shift], staff, {
      priorAssignments: [
        {
          ...draft("rn2", "outside:rn2:0"),
          unit: "ICU",
          outside: true,
          outsideWindow: "inside",
          shiftName: "Day Shift",
        },
      ],
    });
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out).toHaveLength(1);
    expect(out[0].reasons).toEqual([
      `RN: already working ICU Day Shift on ${formatDateAs(shift.date, "EEE, MMM d")}`,
    ]);
  });

  it("a short CNA place on a roster with no CNA names the CNA place", () => {
    // RN 1, CNA 1. rn1 is on the shift, rn2 and lvn1 cannot work it. Nobody on
    // the roster holds the CNA role itself; higher licenses are what is left.
    const shift = msShift("A", makeNeed(1, 0, 1));
    const staff = [
      person("rn1"),
      person("rn2"),
      person("lvn1", { role: "LPN" }),
    ];
    const leave = (staffId: string) => ({
      staffId,
      startDate: DAY,
      endDate: DAY,
      status: "approved",
    });
    const ctx = buildCtx([shift], staff, {
      staffLeaves: [leave("rn2"), leave("lvn1")],
    });
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out).toHaveLength(1);
    expect(out[0].shortByRole).toBe("1 CNA");
    expect(out[0].reasons.length).toBeGreaterThan(0);
    for (const r of out[0].reasons) expect(r).toMatch(/^CNA: /);
  });

  it("a shift that only misses its charge nurse has no shortByRole", () => {
    const shift = msShift("A", makeNeed(1, 0, 0), {
      requiresChargeNurse: true,
    });
    const staff = [person("rn1")];
    const ctx = buildCtx([shift], staff);
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out).toHaveLength(1);
    expect(out[0].shortByRole).toBeUndefined();
    expect(out[0].reasons).toEqual(["no eligible charge nurse"]);
  });

  it("lists the places in the order RN, LVN, CNA, any role, de-duplicated, never empty", () => {
    const shift = msShift("A", makeNeed(1, 1, 1, 1));
    const staff = [person("rn1")];
    const ctx = buildCtx([shift], staff);
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out[0].shortByRole).toBe("1 LVN, 1 CNA, 1 any role");
    expect(out[0].reasons).toEqual([
      "LVN: no more staff of this role available",
      "CNA: no more staff of this role available",
      "Any role: no more staff of this role available",
    ]);
  });

  it("never prints the old repair-only text", () => {
    const shift = msShift("A", makeNeed(2, 0, 0));
    const ctx = buildCtx([shift], [person("rn1")]);
    const out = describeUnderstaffed([draft("rn1", "A")], ctx);
    expect(out.flatMap((u) => u.reasons)).not.toContain(NO_GENUINE);
  });
});

describe("countCoverFlags", () => {
  it("counts the shifts with and without a charge nurse, and the ICU/ER shifts with and without an RN supervisor", () => {
    // A and B need a charge nurse: A has one, B does not. ICU-1 and ICU-2 hold
    // staff: ICU-1 a Level 4 RN, ICU-2 only a Level 3. ICU-3 is empty: not
    // counted either way.
    const a = msShift("A", makeNeed(1, 0, 0), { requiresChargeNurse: true });
    const b = msShift("B", makeNeed(1, 0, 0), { requiresChargeNurse: true });
    const icu = (id: string) =>
      makeShift({ id, date: DAY, unit: "ICU", need: makeNeed(1, 0, 0) });
    const shifts = [a, b, icu("ICU-1"), icu("ICU-2"), icu("ICU-3")];
    const staff = [
      person("lead", { isChargeNurseQualified: true, icuCompetencyLevel: 4 }),
      person("plain"),
      person("sup", { homeUnit: "ICU", icuCompetencyLevel: 4 }),
      person("junior", { homeUnit: "ICU", icuCompetencyLevel: 3 }),
    ];
    const ctx = buildCtx(shifts, staff);
    const icuDraft = (staffId: string, shiftId: string) => ({
      ...draft(staffId, shiftId),
      unit: "ICU",
    });
    expect(
      countCoverFlags(
        [
          draft("lead", "A", true),
          draft("plain", "B"),
          icuDraft("sup", "ICU-1"),
          icuDraft("junior", "ICU-2"),
        ],
        ctx,
      ),
    ).toEqual({
      chargeCovered: 1,
      chargeMissing: 1,
      supervisorCovered: 1,
      supervisorMissing: 1,
    });
  });
});

describe("placeShortReasons", () => {
  it("says so when someone passes the hard rules in this state", () => {
    const shift = msShift("A", makeNeed(1, 0, 0));
    const ctx = buildCtx([shift], [person("rn1")]);
    const state = buildStateFrom([]);
    expect(placeShortReasons("rn", shift, state, ctx)).toEqual([
      "RN: no eligible staff found",
    ]);
  });

  it("ignores inactive staff", () => {
    const shift = msShift("A", makeNeed(1, 0, 0));
    const ctx = buildCtx([shift], [person("rn1", { isActive: false })]);
    expect(placeShortReasons("rn", shift, buildStateFrom([]), ctx)).toEqual([
      "RN: no staff of this role",
    ]);
  });
});

// ─── generateSchedule on a short roster ───────────────────────────────────────

const ORIGINAL_ENV = { ...process.env };
let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "understaffed-test-"));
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
});

afterEach(() => {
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

const DATES = Array.from({ length: 14 }, (_, i) =>
  new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
);

describe("generateSchedule on a short roster", () => {
  it("every entry's shortByRole describes the returned schedule", async () => {
    vi.resetModules();
    const dbMod = await import("@/db");
    const schema = await import("@/db/schema");
    openHandles.push(dbMod.sqlite);
    const { db } = dbMod;

    db.insert(schema.unit)
      .values({ name: MS, minStaffDay: 3, minStaffNight: 3 })
      .run();
    db.insert(schema.censusBand)
      .values({
        id: "green-ms",
        name: "Green",
        unit: MS,
        minPatients: 0,
        maxPatients: 10,
        requiredRNs: 2,
        requiredLPNs: 1,
        requiredCNAs: 1,
        color: "green",
      })
      .run();
    db.insert(schema.shiftDefinition)
      .values([
        {
          id: "ms-day",
          name: "Day",
          shiftType: "day",
          startTime: "07:00",
          endTime: "19:00",
          durationHours: 12,
          unit: MS,
          requiredStaffCount: 4,
          requiresChargeNurse: true,
        },
        {
          id: "ms-night",
          name: "Night",
          shiftType: "night",
          startTime: "19:00",
          endTime: "07:00",
          durationHours: 12,
          unit: MS,
          requiredStaffCount: 4,
          requiresChargeNurse: true,
        },
      ])
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch1",
        name: "Test",
        startDate: DATES[0],
        endDate: DATES[DATES.length - 1],
        unit: MS,
        status: "draft",
      })
      .run();
    db.insert(schema.shift)
      .values(
        DATES.flatMap((date) =>
          ["day", "night"].map((kind) => ({
            id: `s-${date}-${kind}`,
            scheduleId: "sch1",
            shiftDefinitionId: `ms-${kind}`,
            date,
            censusBandId: "green-ms",
          })),
        ),
      )
      .run();
    // Short of RNs: five RNs against two RN places on every shift.
    const roster: [string, "RN" | "LPN" | "CNA", number, boolean][] = [
      ["rn5-1", "RN", 5, true],
      ["rn5-2", "RN", 5, true],
      ["rn3-1", "RN", 3, false],
      ["rn3-2", "RN", 3, false],
      ["rn3-3", "RN", 3, false],
      ...[1, 2, 3, 4, 5, 6].map((i): [string, "LPN", number, boolean] => [
        `lvn-${i}`,
        "LPN",
        3,
        false,
      ]),
      ...[1, 2, 3, 4, 5, 6].map((i): [string, "CNA", number, boolean] => [
        `cna-${i}`,
        "CNA",
        2,
        false,
      ]),
    ];
    for (const [id, role, level, charge] of roster) {
      db.insert(schema.staff)
        .values({
          id,
          firstName: id,
          lastName: "Test",
          role,
          employmentType: "full_time",
          fte: 1.0,
          hireDate: "2024-01-01",
          icuCompetencyLevel: level,
          isChargeNurseQualified: charge,
          homeUnit: MS,
        })
        .run();
    }

    const { generateSchedule, buildSchedulerContext } =
      await import("@/lib/engine/scheduler");
    const result = generateSchedule("sch1", BALANCED, 200, undefined, 1);
    const ctx = buildSchedulerContext("sch1");

    expect(result.understaffed.length).toBeGreaterThan(0);

    const rolesOn = (shiftId: string) =>
      result.assignments
        .filter((a) => a.shiftId === shiftId)
        .map((a) => ctx.staffMap.get(a.staffId)?.role ?? "");

    // The list holds exactly the shifts that are short, each labelled from the
    // roles on the returned schedule, each with at least one reason.
    const expectedShort = ctx.shifts
      .filter(
        (s) => computeCoverage(rolesOn(s.id), shiftNeed(s, ctx)).shortTotal > 0,
      )
      .map((s) => s.id);
    const listedShort = result.understaffed
      .filter((u) => u.shortByRole !== undefined)
      .map((u) => u.shiftId);
    expect(listedShort.sort()).toEqual(expectedShort.sort());

    for (const u of result.understaffed) {
      const shift = ctx.shiftMap.get(u.shiftId)!;
      const coverage = computeCoverage(
        rolesOn(u.shiftId),
        shiftNeed(shift, ctx),
      );
      if (coverage.shortTotal > 0) {
        expect(u.shortByRole, u.shiftId).toBe(formatCounts(coverage.short));
      }
      expect(u.assigned, u.shiftId).toBe(rolesOn(u.shiftId).length);
      expect(u.reasons.length, u.shiftId).toBeGreaterThan(0);
      expect(u.reasons, u.shiftId).not.toContain(NO_GENUINE);
    }
  });
});
