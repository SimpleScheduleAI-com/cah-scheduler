/**
 * Rosters of the fillable-gap bound (fillable-gaps-bound.test.ts), shared
 * with the final-fill leaver bound (final-fill-leavers.test.ts, 1.27.1):
 * stress roster K (the default sample with K's vacancies, reserve and leave)
 * and the short ICU of the charge-flag invariant over four weeks. Moved here
 * unchanged from the bound's file.
 */
import { expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  SCHEDULE_START,
  TODAY,
  addIsoDays,
  trackHandle,
} from "./sample-harness";

// ── Stress roster K (copied from the stress run's workbook surgery) ─────────

type Row = (string | number)[];
export const D = (n: number) => addIsoDays(SCHEDULE_START, n);
const ALL_DAYS = "Mon, Tue, Wed, Thu, Fri, Sat, Sun";
const K_REMOVE = [
  // Med-Surg: 3 of 8 full-time RNs (one charge), 1 LVN, 2 CNAs
  "Kevin Turner",
  "Emily Cooper",
  "James Wilson",
  "Brenda Jenkins",
  "Anthony Gray",
  "Monica Rivera",
  // ICU: 2 of 9 full-time RNs (one charge)
  "Andre Castillo",
  "Dominic Rhodes",
];
/** The sample's agency charge nurses: K has none, D has all three. */
const AGENCY_CHARGE = ["Yvonne Marsh", "Zachary Nolan", "Abigail Owens"];
const K_ADD: {
  like: string;
  first: string;
  last: string;
  set?: Record<string, string | number>;
}[] = [
  {
    like: "Olivia Bennett",
    first: "Paula",
    last: "Diaz",
    set: { "PRN Available Days": "Mon, Wed, Fri, Sun" },
  },
  {
    like: "Olivia Bennett",
    first: "Quinn",
    last: "Ellis",
    set: { "PRN Available Days": "Tue, Thu, Sat" },
  },
  {
    like: "Natalie Price",
    first: "Rosa",
    last: "Flores",
    set: { "PRN Available Days": ALL_DAYS, "Preferred Shift": "any" },
  },
  {
    like: "Derek Washington",
    first: "Sonia",
    last: "Grant",
    set: { "PRN Available Days": "Tue, Thu, Sat, Sun" },
  },
  {
    like: "Isaiah Russell",
    first: "Tomas",
    last: "Hale",
    set: { "PRN Available Days": "Mon, Wed, Fri" },
  },
  {
    like: "Isaiah Russell",
    first: "Uma",
    last: "Iyer",
    set: { "PRN Available Days": ALL_DAYS },
  },
  {
    like: "Gregory Foster",
    first: "Victor",
    last: "Jones",
    set: { Role: "LVN", "Hourly Rate": 55 },
  },
  {
    like: "Naomi Whitaker",
    first: "Wendy",
    last: "Klein",
    set: { "PRN Available Days": "Fri, Sat, Sun, Mon" },
  },
  {
    like: "Gregory Foster",
    first: "Xavier",
    last: "Lopez",
    set: { "Home Unit": "ICU" },
  },
];
const K_LEAVE: string[][] = [
  ["Carol", "Ramirez", "vacation", D(14), D(27), "approved", "Stress"],
  ["Rebecca", "Hall", "vacation", D(28), D(34), "approved", "Stress"],
  ["Angela", "Torres", "sick", D(42), D(83), "approved", "Stress"],
  ["Yolanda", "Long", "vacation", D(49), D(62), "approved", "Stress"],
  ["Renee", "Foster", "vacation", D(21), D(34), "approved", "Stress"],
  ["Crystal", "Murphy", "vacation", D(63), D(76), "approved", "Stress"],
  ["Megan", "Foley", "vacation", D(28), D(41), "approved", "Stress"],
  ["Priya", "Nair", "sick", D(42), D(83), "approved", "Stress"],
  ["Teresa", "Holloway", "vacation", D(56), D(62), "approved", "Stress"],
];

/** The default sample workbook with K's vacancies, reserve and leave. */
export function rosterK(): Buffer {
  return stressRoster([...K_REMOVE, ...AGENCY_CHARGE]);
}
/** Stress roster D: K with the sample's agency charge nurses. */
export function rosterD(): Buffer {
  return stressRoster(K_REMOVE);
}

function stressRoster(remove: string[]): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(TODAY), { type: "buffer" });
  const staff = XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
    header: 1,
    defval: "",
  }) as Row[];
  const header = staff[0] as string[];
  const col = (name: string) => header.indexOf(name);
  const nameOf = (r: Row) => `${r[0]} ${r[1]}`;
  const body = staff.slice(1);
  const kept = body.filter((r) => !remove.includes(nameOf(r)));
  const added = K_ADD.map((a, i) => {
    const r = [...body.find((x) => nameOf(x) === a.like)!];
    r[0] = a.first;
    r[1] = a.last;
    r[col("Email")] = `${a.first}.${a.last}@cah.local`.toLowerCase();
    r[col("Phone")] = `325-555-${String(900 + i).padStart(4, "0")}`;
    for (const [k, v] of Object.entries(a.set ?? {})) r[col(k)] = v;
    return r;
  });
  wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet([header, ...kept, ...added]);
  const leave = XLSX.utils.sheet_to_json(wb.Sheets["Staff Leave"], {
    header: 1,
    defval: "",
  }) as Row[];
  wb.Sheets["Staff Leave"] = XLSX.utils.aoa_to_sheet([
    leave[0],
    ...leave.slice(1).filter((r) => !remove.includes(nameOf(r))),
    ...K_LEAVE,
  ]);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

// ── The short ICU of the charge-flag invariant, over four weeks ───────────

const ICU_DATES = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
);

const ICU_ROSTER = [
  { id: "rn5-a", level: 5, charge: true, agency: false },
  { id: "rn4-a", level: 4, charge: true, agency: false },
  { id: "rn4-b", level: 4, charge: true, agency: false },
  { id: "ag3-a", level: 3, charge: false, agency: true },
  { id: "ag3-b", level: 3, charge: false, agency: true },
];

/** Seeds the short ICU and runs one generation job. */
export async function generateIcu(seed: number): Promise<string> {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  trackHandle(dbMod.sqlite);
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  db.insert(schema.unit)
    .values({ name: "ICU", minStaffDay: 2, minStaffNight: 2 })
    .run();
  db.insert(schema.censusBand)
    .values({
      id: "icu-band",
      name: "Normal",
      unit: "ICU",
      minPatients: 0,
      maxPatients: 4,
      requiredRNs: 2,
      requiredLPNs: 0,
      requiredCNAs: 0,
      color: "green",
    })
    .run();
  db.insert(schema.shiftDefinition)
    .values(
      (["day", "night"] as const).map((kind) => ({
        id: `icu-${kind}`,
        name: kind,
        shiftType: kind,
        startTime: kind === "day" ? "07:00" : "19:00",
        endTime: kind === "day" ? "19:00" : "07:00",
        durationHours: 12,
        unit: "ICU",
        requiredStaffCount: 2,
        requiresChargeNurse: true,
      })),
    )
    .run();
  db.insert(schema.rule)
    .values({
      name: "Charge Nurse Required",
      ruleType: "hard",
      category: "staffing",
      description: "Shifts requiring a charge nurse must have one assigned",
      parameters: { evaluator: "charge-nurse" },
      weight: 1.0,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "icu1",
      name: "ICU four weeks",
      startDate: ICU_DATES[0],
      endDate: ICU_DATES[ICU_DATES.length - 1],
      unit: "ICU",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values(
      ICU_DATES.flatMap((date) =>
        ["day", "night"].map((kind) => ({
          id: `s-${date}-${kind}`,
          scheduleId: "icu1",
          shiftDefinitionId: `icu-${kind}`,
          date,
          censusBandId: "icu-band",
        })),
      ),
    )
    .run();
  for (const p of ICU_ROSTER)
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: "RN",
        employmentType: p.agency ? "agency" : "full_time",
        fte: p.agency ? 0 : 1.0,
        hireDate: "2024-01-01",
        icuCompetencyLevel: p.level,
        isChargeNurseQualified: p.charge,
        homeUnit: "ICU",
        hourlyRate: p.agency ? 85 : 50,
      })
      .run();

  const job = db
    .insert(schema.generationJob)
    .values({ scheduleId: "icu1", status: "pending", progress: 0 })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await runGenerationJob(job.id, "icu1", { seed });
  } finally {
    log.mockRestore();
  }
  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  expect(finished?.status, finished?.error ?? "").toBe("completed");
  return "icu1";
}

// ── An ICU whose charge nurses keep to three days in a row (1.27.1) ────────

/**
 * Seeds an ICU of four weeks from Monday 2026-03-02 (day and night shifts of
 * 12 hours, three RNs and a charge nurse each) with three charge nurses
 * (Level 5, 4, 4) who keep to three days in a row themselves, `regular`
 * full-time Level 3 RNs and no agency, and runs one generation job. Charge
 * nights near the end of the period are left open by repair, and only the
 * final fill's last resort (a charge nurse past her own three days, within
 * the hospital's five) can cover one, on a night that already has its three
 * RNs: with 8 RNs the nurse who gives up her place is on overtime that week;
 * with 12 every RN on the night is below her period target, so the night
 * keeps one extra nurse (on 1.27.0 one of them lost the shift). Found by a
 * probe of the final fill's leaver path; the bound's other rosters never
 * reach it.
 */
export async function generateOwnLimitIcu(
  regular: number,
  seed: number,
): Promise<string> {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  trackHandle(dbMod.sqlite);
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");
  const dates = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
  );

  db.insert(schema.unit)
    .values({ name: "ICU", minStaffDay: 3, minStaffNight: 3 })
    .run();
  db.insert(schema.censusBand)
    .values({
      id: "icu-band",
      name: "Normal",
      unit: "ICU",
      minPatients: 0,
      maxPatients: 9,
      requiredRNs: 3,
      requiredLPNs: 0,
      requiredCNAs: 0,
      color: "green",
    })
    .run();
  db.insert(schema.shiftDefinition)
    .values(
      (["day", "night"] as const).map((kind) => ({
        id: `icu-${kind}`,
        name: kind,
        shiftType: kind,
        startTime: kind === "day" ? "07:00" : "19:00",
        endTime: kind === "day" ? "19:00" : "07:00",
        durationHours: 12,
        unit: "ICU",
        requiredStaffCount: 3,
        requiresChargeNurse: true,
      })),
    )
    .run();
  db.insert(schema.rule)
    .values({
      name: "Charge Nurse Required",
      ruleType: "hard",
      category: "staffing",
      description: "Shifts requiring a charge nurse must have one assigned",
      parameters: { evaluator: "charge-nurse" },
      weight: 1.0,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "icu-own",
      name: "ICU four weeks",
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      unit: "ICU",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values(
      dates.flatMap((date) =>
        ["day", "night"].map((kind) => ({
          id: `s-${date}-${kind}`,
          scheduleId: "icu-own",
          shiftDefinitionId: `icu-${kind}`,
          date,
          censusBandId: "icu-band",
        })),
      ),
    )
    .run();
  const people = [
    ...[5, 4, 4].map((level, i) => ({ id: `ch${i}`, level, charge: true })),
    ...Array.from({ length: regular }, (_, i) => ({
      id: `rn${i}`,
      level: 3,
      charge: false,
    })),
  ];
  for (const p of people) {
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: "RN",
        employmentType: "full_time",
        fte: 1.0,
        hireDate: "2024-01-01",
        icuCompetencyLevel: p.level,
        isChargeNurseQualified: p.charge,
        homeUnit: "ICU",
        hourlyRate: 50,
      })
      .run();
    db.insert(schema.staffPreferences)
      .values({ staffId: p.id, maxConsecutiveDays: 3 })
      .run();
  }

  const job = db
    .insert(schema.generationJob)
    .values({ scheduleId: "icu-own", status: "pending", progress: 0 })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await runGenerationJob(job.id, "icu-own", { seed });
  } finally {
    log.mockRestore();
  }
  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  expect(finished?.status, finished?.error ?? "").toBe("completed");
  return "icu-own";
}
