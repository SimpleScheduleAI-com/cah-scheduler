/**
 * Dashboard and onboarding counts with several units: every unit on the
 * dashboard, "current schedule" per unit, the schedule-ending-soon notice per
 * unit, and the PRN import template never counted or picked.
 *
 * Two units on one day each. Med-Surg: band 2 RN, 1 RN assigned (1 of 2 places
 * filled, short). ICU: band 1 RN, 1 RN assigned (1 of 1, full). Overall 2 of 3
 * places = 67%, not the 75% an average of 50% and 100% would give.
 *
 * Same scratch-DB pattern as src/__tests__/staffing/readers-agree.test.ts.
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
import { hospitalToday } from "@/lib/date/hospital-time";
import { addDays } from "@/lib/date/week";
import { formatDateAs } from "@/lib/date/display";

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-units-test-"));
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

function dayOut(n: number): string {
  return addDays(hospitalToday(), n);
}

interface SeedOptions {
  units?: ("Med-Surg" | "ICU")[];
  /** schedule rows beyond the two the helper adds when `defaultSchedules` */
  schedules?: {
    id: string;
    unit: string;
    status: "draft" | "published" | "archived";
    start: number;
    end: number;
    createdAt?: string;
  }[];
  /** with a shift (and assignment) per schedule listed here */
  withShifts?: string[];
}

async function seed(opts: SeedOptions) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  const units = opts.units ?? ["Med-Surg", "ICU"];

  for (const name of units) {
    db.insert(schema.unit)
      .values({ name, minStaffDay: 1, minStaffNight: 1 })
      .run();
    db.insert(schema.censusBand)
      .values({
        id: `green-${name}`,
        name: "Green",
        unit: name,
        minPatients: 0,
        maxPatients: 10,
        requiredRNs: name === "Med-Surg" ? 2 : 1,
        requiredLPNs: 0,
        requiredCNAs: 0,
        color: "green",
      })
      .run();
    db.insert(schema.shiftDefinition)
      .values({
        id: `def-${name}`,
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: name,
        requiredStaffCount: 1,
      })
      .run();
  }

  // Active staff: one RN per unit by home unit (FTE 1.0 and 0.5), one float
  // nurse with no home unit (counts under "All units" only).
  const people = [
    { id: "rn-ms", home: "Med-Surg", fte: 1.0 },
    { id: "rn-icu", home: "ICU", fte: 0.5 },
    { id: "float", home: null, fte: 1.0 },
  ];
  for (const p of people) {
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        homeUnit: p.home,
        crossTrainedUnits: p.home ? [] : ["Med-Surg", "ICU"],
        fte: p.fte,
      })
      .run();
  }

  for (const s of opts.schedules ?? []) {
    db.insert(schema.schedule)
      .values({
        id: s.id,
        name: `${s.unit} ${s.id}`,
        startDate: dayOut(s.start),
        endDate: dayOut(s.end),
        unit: s.unit,
        status: s.status,
        ...(s.createdAt ? { createdAt: s.createdAt } : {}),
      })
      .run();
    if (opts.withShifts?.includes(s.id)) {
      db.insert(schema.shift)
        .values({
          id: `shift-${s.id}`,
          scheduleId: s.id,
          shiftDefinitionId: `def-${s.unit}`,
          date: dayOut(s.start),
          censusBandId: `green-${s.unit}`,
        })
        .run();
      db.insert(schema.assignment)
        .values({
          id: `a-${s.id}`,
          scheduleId: s.id,
          shiftId: `shift-${s.id}`,
          staffId: s.unit === "ICU" ? "rn-icu" : "rn-ms",
          status: "assigned",
        })
        .run();
    }
  }
  return { db, schema };
}

async function dashboard(query = "") {
  const route = await import("@/app/api/dashboard/route");
  const res = await route.GET(
    new Request(`http://localhost/api/dashboard${query}`),
  );
  return res.json();
}

const TWO_UNITS: SeedOptions = {
  schedules: [
    { id: "ms1", unit: "Med-Surg", status: "published", start: -5, end: 30 },
    { id: "icu1", unit: "ICU", status: "published", start: -5, end: 30 },
  ],
  withShifts: ["ms1", "icu1"],
};

describe("GET /api/dashboard with several units", () => {
  it("all units: a card per unit, totals summed, fill rate is places filled of places needed", async () => {
    const { db, schema } = await seed(TWO_UNITS);
    // one open callout on the ICU shift
    db.insert(schema.callout)
      .values({
        assignmentId: "a-icu1",
        staffId: "rn-icu",
        shiftId: "shift-icu1",
        reason: "sick",
      })
      .run();

    const body = await dashboard();
    expect(body.selectedUnit).toBe("all");
    expect(body.unitNames).toEqual(["Med-Surg", "ICU"]);
    expect(body.unitCards).toHaveLength(2);
    const [ms, icu] = body.unitCards;
    expect(ms).toMatchObject({
      unit: "Med-Surg",
      staffCount: 1,
      totalSlots: 2,
      filledSlots: 1,
      fillRate: 50,
      understaffedShifts: 1,
      openCallouts: 0,
    });
    expect(ms.scheduleInfo.id).toBe("ms1");
    expect(icu).toMatchObject({
      unit: "ICU",
      staffCount: 1,
      totalSlots: 1,
      filledSlots: 1,
      fillRate: 100,
      understaffedShifts: 0,
      openCallouts: 1,
    });

    // hospital totals: all 3 active staff (the float nurse counts here only)
    expect(body.staffCount).toBe(3);
    expect(body.totalFTE).toBeCloseTo(2.5);
    expect(body.totalShifts).toBe(2);
    expect(body.totalSlots).toBe(3);
    expect(body.filledSlots).toBe(2);
    expect(body.fillRate).toBe(66); // 2 of 3, rounded down; not (50 + 100) / 2
    expect(body.understaffedShifts).toBe(1);
    expect(body.openCallouts).toBe(1);
    expect(body.scheduleInfo).toBeNull();
  });

  it("unit=ICU shows only the ICU: its staff by home unit, its schedule, its callouts", async () => {
    const { db, schema } = await seed(TWO_UNITS);
    db.insert(schema.callout)
      .values({
        assignmentId: "a-icu1",
        staffId: "rn-icu",
        shiftId: "shift-icu1",
        reason: "sick",
      })
      .run();

    const icu = await dashboard("?unit=ICU");
    expect(icu.selectedUnit).toBe("ICU");
    expect(icu.unitCards).toBeNull();
    expect(icu.scheduleInfo.id).toBe("icu1");
    expect(icu.staffCount).toBe(1);
    expect(icu.totalFTE).toBeCloseTo(0.5);
    expect(icu.totalSlots).toBe(1);
    expect(icu.fillRate).toBe(100);
    expect(icu.openCallouts).toBe(1);

    const ms = await dashboard("?unit=Med-Surg");
    expect(ms.scheduleInfo.id).toBe("ms1");
    expect(ms.fillRate).toBe(50);
    expect(ms.understaffedShifts).toBe(1);
    expect(ms.openCallouts).toBe(0);
  });

  it("an unknown unit name falls back to all units", async () => {
    await seed(TWO_UNITS);
    const body = await dashboard("?unit=Nowhere");
    expect(body.selectedUnit).toBe("all");
    expect(body.unitCards).toHaveLength(2);
  });

  it("the unit's current schedule is the published one covering today, not a later draft", async () => {
    await seed({
      schedules: [
        {
          id: "ms-old",
          unit: "Med-Surg",
          status: "published",
          start: -60,
          end: -20,
        },
        {
          id: "ms-now",
          unit: "Med-Surg",
          status: "published",
          start: -10,
          end: 30,
        },
        {
          id: "ms-next",
          unit: "Med-Surg",
          status: "draft",
          start: 31,
          end: 70,
        },
        { id: "icu-d", unit: "ICU", status: "draft", start: 0, end: 40 },
      ],
    });
    const ms = await dashboard("?unit=Med-Surg");
    expect(ms.scheduleInfo.id).toBe("ms-now");
    const icu = await dashboard("?unit=ICU");
    expect(icu.scheduleInfo.id).toBe("icu-d");
  });

  it("schedule ending soon is per unit and names the unit", async () => {
    await seed({
      schedules: [
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -39,
          end: 3,
        },
        { id: "icu1", unit: "ICU", status: "published", start: -5, end: 30 },
        // a later ICU period must not hide Med-Surg's warning
        { id: "icu2", unit: "ICU", status: "draft", start: 31, end: 70 },
      ],
    });
    const all = await dashboard();
    const [ms, icu] = all.unitCards;
    expect(ms.scheduleEndingSoon).toEqual({
      daysUntilEnd: 3,
      unit: "Med-Surg",
    });
    expect(icu.scheduleEndingSoon).toBeNull();

    const one = await dashboard("?unit=Med-Surg");
    expect(one.scheduleEndingSoon).toEqual({
      daysUntilEnd: 3,
      unit: "Med-Surg",
    });
    expect((await dashboard("?unit=ICU")).scheduleEndingSoon).toBeNull();
  });

  it("an ended published schedule with a draft covering today for the same unit says to publish that draft; the other unit names the next one", async () => {
    const { endedNoticeText } = await import("@/lib/schedules/ended-notice");
    await seed({
      schedules: [
        // Med-Surg: published period over, a draft for today's dates exists.
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -20,
          end: -2,
        },
        { id: "ms2", unit: "Med-Surg", status: "draft", start: -1, end: 40 },
        // ICU: published period over, only a draft for the future.
        { id: "icu1", unit: "ICU", status: "published", start: -20, end: -2 },
        { id: "icu2", unit: "ICU", status: "draft", start: 10, end: 50 },
      ],
    });
    const all = await dashboard();
    const [ms, icu] = all.unitCards;
    expect(ms.scheduleEnded).toEqual({
      endDate: dayOut(-2),
      daysAgo: 2,
      unit: "Med-Surg",
      scheduleName: "Med-Surg ms1",
      draft: { id: "ms2", name: "Med-Surg ms2" },
    });
    expect(endedNoticeText(ms.scheduleEnded)).toBe(
      'Med-Surg: "Med-Surg ms1" has ended. Publish "Med-Surg ms2" to put the current period in front of your nurses.',
    );
    expect(icu.scheduleEnded.draft).toBeUndefined();
    expect(endedNoticeText(icu.scheduleEnded)).toBe(
      `ICU: no schedule covers today. Next: "ICU icu2" starts ${formatDateAs(dayOut(10), "EEE, MMM d")}, not published yet.`,
    );
    // What each card shows says what it is.
    expect(ms.scheduleInfo).toMatchObject({ id: "ms2", state: "draft" });
    expect(ms.scheduleNote).toBe("Draft, not published");
    expect(icu.scheduleInfo).toMatchObject({ id: "icu2", state: "next" });
    // One unit alone, through the switcher.
    const one = await dashboard("?unit=Med-Surg");
    expect(one.scheduleEnded.draft).toEqual({
      id: "ms2",
      name: "Med-Surg ms2",
    });
  });

  it("a draft of another unit covering today does not count for this unit", async () => {
    await seed({
      schedules: [
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -20,
          end: -2,
        },
        { id: "icu2", unit: "ICU", status: "draft", start: -1, end: 40 },
      ],
    });
    const all = await dashboard();
    expect(all.unitCards[0].scheduleEnded.draft).toBeUndefined();
  });

  it("the PRN import template is never a unit's current schedule", async () => {
    const { PRN_TEMPLATE_SCHEDULE_ID } = await import("@/lib/prn-availability");
    await seed({
      schedules: [
        {
          id: PRN_TEMPLATE_SCHEDULE_ID,
          unit: "ICU",
          status: "archived",
          start: -100,
          end: 400,
        },
      ],
    });
    const icu = await dashboard("?unit=ICU");
    expect(icu.scheduleInfo).toBeNull();
    const all = await dashboard();
    expect(
      all.unitCards.every((c: { scheduleInfo: unknown }) => !c.scheduleInfo),
    ).toBe(true);
  });
});

describe("GET /api/dashboard with one unit", () => {
  it("has no switcher data, ignores ?unit and counts all active staff", async () => {
    await seed({
      units: ["Med-Surg"],
      schedules: [
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -5,
          end: 30,
        },
      ],
      withShifts: ["ms1"],
    });
    const body = await dashboard("?unit=ICU");
    expect(body).not.toHaveProperty("unitNames");
    expect(body).not.toHaveProperty("selectedUnit");
    expect(body).not.toHaveProperty("unitCards");
    expect(body.scheduleInfo.id).toBe("ms1");
    expect(body.staffCount).toBe(3);
    expect(body.fillRate).toBe(50);
    expect(body.scheduleEndingSoon).toBeNull();
  });
});

describe("GET /api/dashboard with one unit, an ended period and a draft for today", () => {
  it("names the ended schedule and the draft, without a unit prefix", async () => {
    const { endedNoticeText } = await import("@/lib/schedules/ended-notice");
    await seed({
      units: ["Med-Surg"],
      schedules: [
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -20,
          end: -2,
        },
        { id: "ms2", unit: "Med-Surg", status: "draft", start: -1, end: 40 },
      ],
    });
    const body = await dashboard();
    expect(body.scheduleEnded).toEqual({
      endDate: dayOut(-2),
      daysAgo: 2,
      scheduleName: "Med-Surg ms1",
      draft: { id: "ms2", name: "Med-Surg ms2" },
    });
    expect(endedNoticeText(body.scheduleEnded)).toBe(
      '"Med-Surg ms1" has ended. Publish "Med-Surg ms2" to put the current period in front of your nurses.',
    );
  });
});

describe("GET /api/notifications onboarding counts", () => {
  async function onboarding() {
    const route = await import("@/app/api/notifications/route");
    const res = await route.GET();
    return (await res.json()).onboarding;
  }

  it("the PRN import template counts as no schedule created or published and is not the active schedule", async () => {
    const { PRN_TEMPLATE_SCHEDULE_ID } = await import("@/lib/prn-availability");
    await seed({
      schedules: [
        {
          id: PRN_TEMPLATE_SCHEDULE_ID,
          unit: "Med-Surg",
          status: "archived",
          start: -100,
          end: 400,
        },
      ],
    });
    const none = await onboarding();
    expect(none.scheduleCount).toBe(0);
    expect(none.publishedCount).toBe(0);
    expect(none.generatedCount).toBe(0);
    expect(none.activeSchedule).toBeNull();
  });

  it("with several units the guide follows the unit furthest from done", async () => {
    await seed({
      schedules: [
        // Med-Surg: published and generated, created last
        {
          id: "ms1",
          unit: "Med-Surg",
          status: "published",
          start: -5,
          end: 30,
          createdAt: "2026-03-02 10:00:00",
        },
        // ICU: an empty draft, created earlier
        {
          id: "icu1",
          unit: "ICU",
          status: "draft",
          start: -5,
          end: 30,
          createdAt: "2026-03-01 10:00:00",
        },
      ],
      withShifts: ["ms1"],
    });
    const o = await onboarding();
    expect(o.scheduleCount).toBe(2);
    expect(o.activeSchedule).toEqual({
      id: "icu1",
      status: "draft",
      hasAssignments: false,
    });
  });

  it("a schedule that holds only cancelled records is not generated", async () => {
    await seed({
      units: ["Med-Surg"],
      schedules: [
        { id: "ms1", unit: "Med-Surg", status: "draft", start: -5, end: 30 },
      ],
      withShifts: ["ms1"],
    });
    expect((await onboarding()).activeSchedule.hasAssignments).toBe(true);
    const { db } = await import("@/db");
    const { assignment } = await import("@/db/schema");
    db.update(assignment).set({ status: "cancelled" }).run();
    const o = await onboarding();
    expect(o.generatedCount).toBe(0);
    expect(o.activeSchedule.hasAssignments).toBe(false);
  });

  it("with one unit the newest non-archived schedule drives the guide, as before", async () => {
    await seed({
      units: ["Med-Surg"],
      schedules: [
        {
          id: "old",
          unit: "Med-Surg",
          status: "published",
          start: -50,
          end: -10,
          createdAt: "2026-03-01 10:00:00",
        },
        {
          id: "new",
          unit: "Med-Surg",
          status: "draft",
          start: -9,
          end: 30,
          createdAt: "2026-03-02 10:00:00",
        },
      ],
      withShifts: ["old"],
    });
    const o = await onboarding();
    expect(o.activeSchedule).toEqual({
      id: "new",
      status: "draft",
      hasAssignments: false,
    });
  });
});

describe("GET /api/analytics default schedule", () => {
  async function analyticsScheduleId(query = "") {
    const route = await import("@/app/api/analytics/route");
    const res = await route.GET(
      new Request(`http://localhost/api/analytics${query}`),
    );
    return (await res.json()).scheduleId;
  }

  it("is a unit's current schedule: the asked-for unit, else the first unit that has one", async () => {
    await seed({
      schedules: [
        // the first unit has only an archived schedule: no current one
        {
          id: "ms-arch",
          unit: "Med-Surg",
          status: "archived",
          start: -5,
          end: 30,
        },
        { id: "icu-pub", unit: "ICU", status: "published", start: -5, end: 30 },
        { id: "icu-next", unit: "ICU", status: "draft", start: 31, end: 70 },
      ],
    });
    expect(await analyticsScheduleId("?unit=ICU")).toBe("icu-pub");
    expect(await analyticsScheduleId()).toBe("icu-pub");
    expect(await analyticsScheduleId("?unit=Med-Surg")).toBeNull();
  });
});
