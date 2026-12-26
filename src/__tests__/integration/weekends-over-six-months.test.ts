/**
 * Weekends over six months through the real import, generation and history code
 * (1.35.0): three schedules of four weeks after each other for the sample's
 * Med-Surg unit, whose nurses work 0.9 or 0.6 of full time, with one nurse on
 * leave for the whole second schedule and one hired on its first day.
 *
 * The weekends and the fair numbers here are worked out from the stored rows by
 * this file's own arithmetic; nothing of src/lib/engine or src/lib/history is
 * asked, except for the figures the card stores, which must agree.
 */
import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { weekendShareWords } from "@/lib/scenarios/variant-wording";
import { rosterK } from "./fillable-rosters";
import {
  addIsoDays,
  generateForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 600_000 });

const UNIT = "Med-Surg";
const PERIODS = [0, 28, 56].map((n) => ({
  start: addIsoDays("2026-11-23", n),
  end: addIsoDays("2026-11-23", n + 27),
}));
const AWAY = "Rebecca Hall"; // RN, 0.9
const NEW = "Renee Foster"; // CNA, 0.9

/** Two more full-time RNs than the sample has: with its own ten, every full-time RN works as many weekends as the limit allows and no share can be evened out. */
const MORE_RNS = [
  ["Ivy", "Marsden", "day"],
  ["Noel", "Quist", "night"],
];

/** The sample with MORE_RNS, AWAY on leave and NEW hired, both for or from the second period. */
function roster(): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(TODAY), { type: "buffer" });
  const sheet = (name: string) =>
    XLSX.utils.sheet_to_json(wb.Sheets[name], {
      header: 1,
      defval: "",
    }) as (string | number)[][];
  const staff = sheet("Staff");
  const hired = staff[0].indexOf("Hire Date");
  staff.find((r) => `${r[0]} ${r[1]}` === NEW)![hired] = PERIODS[1].start;
  const col = (name: string) => staff[0].indexOf(name);
  for (const [first, last, prefers] of MORE_RNS) {
    const row = [...staff.find((r) => r[1] === "Peterson")!];
    row[0] = first;
    row[1] = last;
    row[col("Employment Type")] = "full_time";
    row[col("Email")] = `${first}.${last}@cah.local`.toLowerCase();
    row[col("Preferred Shift")] = prefers;
    staff.push(row);
  }
  wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet(staff);
  wb.Sheets["Staff Leave"] = XLSX.utils.aoa_to_sheet([
    ...sheet("Staff Leave"),
    [
      ...AWAY.split(" "),
      "vacation",
      PERIODS[1].start,
      PERIODS[1].end,
      "approved",
      "Four weeks",
    ],
  ]);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function saturdayOf(date: string): string | null {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 6 ? date : day === 0 ? addIsoDays(date, -1) : null;
}

interface Line {
  name: string;
  role: string;
  fte: number;
  worked: number;
  had: number;
  fair: number;
}

/** Every nurse in the share after the schedules `ids`, by this file's arithmetic. */
async function linesAfter(ids: string[], count: number): Promise<Line[]> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const rows = db
    .select({
      staffId: s.assignment.staffId,
      scheduleId: s.assignment.scheduleId,
      date: s.shift.date,
    })
    .from(s.assignment)
    .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
    .all()
    .filter((r) => ids.includes(r.scheduleId));
  const leaves = db.select().from(s.staffLeave).all();
  const avoid = new Set(
    db
      .select()
      .from(s.staffPreferences)
      .all()
      .filter((p) => p.avoidWeekends)
      .map((p) => p.staffId),
  );
  const saturdays = Array.from({ length: 4 * count }, (_, i) =>
    addIsoDays("2026-11-28", 7 * i),
  );
  const lines = db
    .select()
    .from(s.staff)
    .all()
    .filter(
      (n) =>
        n.homeUnit === UNIT &&
        !n.weekendExempt &&
        !avoid.has(n.id) &&
        ["full_time", "part_time", "float"].includes(n.employmentType),
    )
    .map((n) => {
      const worked = new Set(
        rows
          .filter((r) => r.staffId === n.id)
          .flatMap((r) => saturdayOf(r.date) ?? []),
      );
      const had = saturdays.filter(
        (sat) =>
          worked.has(sat) ||
          [sat, addIsoDays(sat, 1)].every(
            (d) =>
              d >= n.hireDate! &&
              !leaves.some(
                (l) =>
                  l.staffId === n.id &&
                  l.status === "approved" &&
                  l.startDate <= d &&
                  d <= l.endDate,
              ),
          ),
      ).length;
      return {
        name: `${n.firstName} ${n.lastName}`,
        role: n.role,
        fte: n.fte,
        worked: worked.size,
        had,
        fair: 0,
      };
    });
  // By FTE x weekends had, nobody above what she had, the rest shared again.
  for (const role of new Set(lines.map((l) => l.role))) {
    let open = lines.filter((l) => l.role === role);
    let left = open.reduce((n, l) => n + l.worked, 0);
    for (;;) {
      const weight = open.reduce((n, l) => n + l.fte * l.had, 0);
      for (const l of open) l.fair = (left * l.fte * l.had) / weight;
      const full = open.filter((l) => l.fair > l.had + 1e-9);
      if (full.length === 0) break;
      for (const l of full) {
        l.fair = l.had;
        left -= l.had;
      }
      open = open.filter((l) => !full.includes(l));
    }
  }
  return lines;
}

/** Furthest above to furthest below, in weekends. */
const spread = (lines: Line[]) => {
  const d = lines.map((l) => l.worked - l.fair);
  return Math.max(...d) - Math.min(...d);
};
const furthest = (lines: Line[]) =>
  Math.max(...lines.map((l) => Math.abs(l.worked - l.fair)));

/** The figures the Fairness card stores. */
async function figuresOf(scheduleId: string): Promise<FairnessFigures> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { SCENARIO_NAMES } = await import("@/lib/scenarios/variants");
  const row = db
    .select()
    .from(s.scenario)
    .where(eq(s.scenario.scheduleId, scheduleId))
    .all()
    .find((r) => r.name === SCENARIO_NAMES.fair)!;
  return row.fairnessFigures as FairnessFigures;
}

/** Every nurse the cards' and the schedule page's weekend lines speak of comes with her name. */
async function expectNamed(scheduleId: string, names: Record<string, string>) {
  const cards = (await (
    await (
      await import("@/app/api/scenarios/route")
    ).GET(new Request(`http://localhost/api/x?scheduleId=${scheduleId}`))
  ).json()) as {
    fairnessFigures: FairnessFigures;
    figureNames: Record<string, string>;
  }[];
  const page = (await (
    await (
      await import("@/app/api/schedules/[id]/route")
    ).GET(new Request("http://localhost/api/x"), {
      params: Promise.resolve({ id: scheduleId }),
    })
  ).json()) as {
    weekendShare: FairnessFigures["weekendShare"];
    shareNames: Record<string, string>;
  };
  for (const { share, sent } of [
    ...cards.map((c) => ({
      share: c.fairnessFigures.weekendShare!,
      sent: c.figureNames,
    })),
    { share: page.weekendShare!, sent: page.shareNames },
  ]) {
    expect(share.high!.length).toBeGreaterThan(0);
    for (const n of [...share.low, ...share.high!, ...(share.outside ?? [])])
      expect(sent[n.staffId]).toBe(names[n.staffId]);
  }
}

/** The names of the builds the run compared, from its audit entry. */
async function buildsOf(scheduleId: string): Promise<string[]> {
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  const entry = db
    .select()
    .from(exceptionLog)
    .all()
    .filter(
      (r) =>
        r.entityId === scheduleId && r.action === "schedule_auto_generated",
    )
    .map((r) => r.newState as { candidates?: Record<string, unknown> })
    .find((x) => x.candidates)!;
  return Object.keys(entry.candidates!);
}

/** The most the third schedule's spread may be, in weekends. */
const THIRD = 2.75;
/**
 * Known: seed 6 ends at 3.65, since 1.37.5 (2.95 before it), the price of keeping
 * every week at contract hours, which the founder chose. It must not get worse.
 * No other seed may be added here to make a change pass.
 */
const KNOWN_THIRD: Record<number, number> = { 6: 3.65 };

describe("three schedules in a row (the stage's gate)", () => {
  const thirdSpreads = new Map<number, number>();

  // Twelve seeds since 1.41.6: seeds 1 to 3 alone did not show what 1.37.5 did to seed 6.
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    "seed %i: nobody drifts away from her fair number, a part-timer works in proportion to her hours, nobody makes up for leave or for the time before she came",
    async (seed) => {
      const body = await importWorkbook(roster());
      const ids: string[] = [];
      const after: Line[][] = [];
      for (const [i, period] of PERIODS.entries()) {
        const run = await generateForUnit(UNIT, seed, period, body);
        // Every set of five is whole (1.36.0): the runner once left Fairness
        // builds out when the fairest so far had nothing above the six-month
        // gap, and lost 1.34.2's choice, equal on the gap and better after it.
        const made = await buildsOf(run.scheduleId);
        expect(made.length % 5, `${period.start}: ${made.length} builds`).toBe(
          0,
        );
        ids.push(run.scheduleId);
        after.push(await linesAfter(ids, i + 1));
        // On the staff list from the start, but not hired before the second one.
        expect(
          run.working.some((r) => {
            const s = run.staffById.get(r.staffId);
            return `${s?.firstName} ${s?.lastName}` === NEW;
          }),
          `${NEW} works in schedule ${i + 1}`,
        ).toBe(i > 0);
        // Cover first: every place, charge nurse and supervisor is there.
        expect(run.staffingViolations.map((v) => v.description)).toEqual([]);

        // The card's six months are this file's own count.
        const share = (await figuresOf(run.scheduleId)).weekendShare!;
        if (i === 0) {
          expect(share).not.toHaveProperty("sixMonths");
          continue;
        }
        const worked = after[i].map((l) => l.worked);
        expect(share.sixMonths).toEqual({
          fewest: Math.min(...worked),
          most: Math.max(...worked),
          widestGap: Math.floor(spread(after[i]) + 1e-9),
        });
      }
      // On 1.34.2 the furthest nurse was 2.2 to 2.8 weekends from her fair
      // number after the third schedule, and the distance between the furthest
      // above and the furthest below grew from 3.1-3.4 weekends to 4.0-5.1.
      const [, second, third] = after;
      expect(furthest(second)).toBeLessThan(2);
      expect(furthest(third)).toBeLessThan(2);
      expect(spread(second)).toBeLessThan(3.5);
      thirdSpreads.set(seed, spread(third));
      expect(spread(third)).toBeLessThan(KNOWN_THIRD[seed] ?? 3.5);
      // And it does not grow from schedule to schedule, as it did on 1.34.2:
      // 2.1 to 2.6, 3.1 to 2.6 and 2.8 to 2.2 for seeds 1 to 3 (1.36.0). It may
      // widen a little: weekends come whole, and cover, overtime and wishes come
      // first. One fixed limit on the third schedule, not one that moves with
      // the second: a second schedule that came out more even does not make the
      // third one worse, and a looser second one must not excuse it (1.37.5:
      // seed 1 goes 1.5 to 2.7, where 1.37.4 went 2.1 to 2.7).
      expect(spread(third)).toBeLessThanOrEqual(KNOWN_THIRD[seed] ?? THIRD);

      // The export and Analytics give the same numbers.
      const numbers = new Map(
        third.map((l) => [l.name, [l.worked, Math.round(l.fair * 10) / 10]]),
      );
      const perStaffList = async (id: string) => {
        const exported = await (
          await import("@/app/api/schedules/[id]/export/route")
        ).GET(new Request("http://localhost/api/x"), {
          params: Promise.resolve({ id }),
        });
        return XLSX.read(await exported.arrayBuffer()).Sheets["Per-Staff List"];
      };
      const sheet = await perStaffList(ids[2]);
      // Nothing to look back at before the first schedule: no such columns (1.35.2).
      const headers = (of: XLSX.WorkSheet) =>
        XLSX.utils.sheet_to_json<string[]>(of, { header: 1 })[0];
      expect(headers(sheet).join()).toContain("Over Six Months");
      expect(headers(await perStaffList(ids[0])).join()).not.toContain(
        "Over Six Months",
      );
      const inExport = XLSX.utils.sheet_to_json<Record<string, string>>(sheet);
      const analytics = await (
        await import("@/app/api/analytics/route")
      ).GET(new Request(`http://localhost/api/analytics?scheduleId=${ids[2]}`));
      const { weekendsOverSixMonths } = (await analytics.json()) as {
        weekendsOverSixMonths: {
          name: string;
          sixMonths: number;
          fairNumber: number;
        }[];
      };
      expect(
        new Map(
          weekendsOverSixMonths.map((n) => [
            n.name,
            [n.sixMonths, n.fairNumber],
          ]),
        ),
      ).toEqual(numbers);
      for (const row of inExport) {
        const name = Object.values(row).find((v) => numbers.has(v));
        if (name)
          expect(
            [
              Number(row["Weekends Over Six Months (This Schedule Included)"]),
              Number(row["Fair Number of Weekends Over Six Months"]),
            ],
            name,
          ).toEqual(numbers.get(name));
      }

      const of = (name: string) => third.find((l) => l.name === name)!;
      // The LVNs, whom neither the limit nor a wish holds back: everyone is
      // within a weekend of her number, which at 0.6 is two thirds of a 0.9's.
      const lvns = third.filter((l) => l.role === of("Yolanda Long").role);
      expect(lvns).toHaveLength(6);
      for (const l of lvns)
        expect(Math.abs(l.worked - l.fair), l.name).toBeLessThan(1);
      expect(of("Tamara Hughes").fair / of("Yolanda Long").fair).toBeCloseTo(
        0.6 / 0.9,
      );
      // Back from four weeks away, and hired after four: no catching up.
      for (const [name, had] of [
        [AWAY, 8],
        [NEW, 8],
      ] as const) {
        expect(of(name).had, name).toBe(had);
        expect(of(name).worked, name).toBeLessThan(of(name).fair + 1);
      }
    },
  );

  it("over the twelve seeds: 2.69 weekends apart on average, 3.65 at worst", () => {
    // Runs on what the twelve above found, so not alone with -t.
    const all = [...thirdSpreads.values()];
    expect(all).toHaveLength(12);
    // 1.37.4: 2.72 on average, 3.62 at worst (seed 4).
    expect(all.reduce((n, x) => n + x, 0) / 12).toBeLessThanOrEqual(2.7);
    expect(Math.max(...all)).toBeLessThanOrEqual(3.65);
  });
});

describe("too few nurses (stress roster K)", () => {
  it("cover wins, and the card names who is over and who is low", async () => {
    const body = await importWorkbook(rosterK());
    const periods = [
      { start: "2026-11-23", end: "2027-01-03" },
      { start: "2027-01-04", end: "2027-02-14" },
    ];
    let scheduleId = "";
    for (const period of periods)
      ({ scheduleId } = await generateForUnit(UNIT, 1, period, body));

    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { and, eq } = await import("drizzle-orm");
    type Build = Record<
      "placesShort" | "chargeMissing" | "supervisorMissing",
      number
    >;
    const run = db
      .select()
      .from(s.exceptionLog)
      .where(
        and(
          eq(s.exceptionLog.entityId, scheduleId),
          eq(s.exceptionLog.action, "schedule_auto_generated"),
        ),
      )
      .all()
      .map(
        (r) =>
          r.newState as {
            storedCandidate: string;
            candidates?: Record<string, Build>;
          },
      )
      .find((x) => x.candidates)!;
    const gaps = (b: Build) =>
      b.placesShort + b.chargeMissing + b.supervisorMissing;
    const builds = Object.entries(run.candidates!);
    // Somebody arrives with a run: three fives.
    expect(builds).toHaveLength(15);
    for (const [name, b] of builds)
      expect(
        gaps(run.candidates![run.storedCandidate]),
        name,
      ).toBeLessThanOrEqual(gaps(b));

    const figures = await figuresOf(scheduleId);
    const names = Object.fromEntries(
      db
        .select()
        .from(s.staff)
        .all()
        .map((n) => [n.id, `${n.firstName} ${n.lastName}`]),
    );
    expect(figures.weekendRuns!.over.length).toBeGreaterThan(0);
    const low = figures.weekendShare!.low;
    const words = weekendShareWords(figures.weekendShare!, names, "generated")!;
    expect(words.range).toMatch(
      /^Weekends worked per regular nurse in this schedule: \d to \d\. Over the last six months, this schedule included: \d+ to \d+\.$/,
    );
    for (const n of low.slice(0, 3))
      expect(words.low!.shown).toContain(names[n.staffId]);
    await expectNamed(scheduleId, names);
  });
});
