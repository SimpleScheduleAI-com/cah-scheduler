/**
 * The short-staffed sample downloaded on 25 December 2026, both units, two
 * periods of four weeks: the demo path (1.41.2).
 *
 * The wording of 1.41.2 changed nothing the generator decides or stores for
 * these schedules: the hashes of picks, scores, figures, flags and assignments
 * were recorded on 1.41.1 (6b658c6), before it. A change of the engine made on
 * purpose records new ones.
 */
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { weekendShareWords } from "@/lib/scenarios/variant-wording";
import {
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
  type Generated,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });
vi.spyOn(console, "log").mockImplementation(() => {});

/** Ids are new on every import: names and shifts in their place, lists in one order. */
function plain(value: unknown, nameOf: Map<string, string>): unknown {
  if (typeof value === "string") return nameOf.get(value) ?? value;
  if (Array.isArray(value))
    return value
      .map((v) => plain(v, nameOf))
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .map(([k, v]) => [nameOf.get(k) ?? k, plain(v, nameOf)] as const)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return value;
}

/** Everything the generation decided and stored, but for its sentences. */
async function decided(run: Generated): Promise<string> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const nameOf = new Map<string, string>([
    ...[...run.staffById].map(
      ([id, p]) => [id, `${p.firstName} ${p.lastName}`] as const,
    ),
    ...[...run.ctx.shiftMap].map(
      ([id, sh]) => [id, `${sh.date} ${sh.shiftType}`] as const,
    ),
  ]);
  const options = db
    .select()
    .from(s.scenario)
    .where(eq(s.scenario.scheduleId, run.scheduleId))
    .all()
    .map((o) => ({
      name: o.name,
      status: o.status,
      offered: o.offered,
      why: o.notOfferedReason,
      scores: [
        ["overall", o.overallScore],
        ["coverage", o.coverageScore],
        ["fairness", o.fairnessScore],
        ["cost", o.costScore],
        ["preference", o.preferenceScore],
        ["skillMix", o.skillMixScore],
      ],
      figures: o.fairnessFigures,
      assignments: o.assignmentSnapshot,
    }));
  const picks = db
    .select()
    .from(s.exceptionLog)
    .where(eq(s.exceptionLog.entityId, run.scheduleId))
    .all()
    .filter((e) => e.action === "schedule_auto_generated")
    .map((e) => {
      const n = e.newState as Record<string, unknown>;
      return [n.variant, n.storedCandidate, n.candidates, n.perDiemMoves];
    });
  const flags = [
    ...run.result.hardViolations,
    ...run.result.softViolations,
  ].map((v) => [v.ruleId, v.shiftId, v.staffId]);
  const written = run.working.map((a) => [
    a.shiftId,
    a.staffId,
    a.isChargeNurse,
    a.isOvertime,
    a.isFloat,
  ]);
  return createHash("sha256")
    .update(JSON.stringify(plain({ options, picks, flags, written }, nameOf)))
    .digest("hex")
    .slice(0, 16);
}

const OFFERED =
  " These are days the nurse offered; the app does not limit a per-diem nurse's weekends.";

/** The per-diem line on each card, the schedule page and the leader summary, and the bars of Analytics. */
async function screens(run: Generated) {
  const cards = await import("@/app/api/scenarios/route");
  const rows = (await (
    await cards.GET(
      new Request(
        `http://localhost/api/scenarios?scheduleId=${run.scheduleId}`,
      ),
    )
  ).json()) as {
    name: string;
    perDiemWeekendsLine: string | null;
    fairnessFigures: FairnessFigures;
  }[];
  const one = await import("@/app/api/schedules/[id]/route");
  const page = await (
    await one.GET(
      new Request(`http://localhost/api/schedules/${run.scheduleId}`),
      { params: Promise.resolve({ id: run.scheduleId }) },
    )
  ).json();
  const { loadLeaderSummary } = await import("@/lib/leader/leader-summary");
  const leader = loadLeaderSummary()
    .periods.flatMap((p) => loadLeaderSummary(p.key).units)
    .find((u) => u.schedule?.id === run.scheduleId)!.fairness!;
  const analytics = await import("@/app/api/analytics/route");
  const { weekendDistribution: bars } = (await (
    await analytics.GET(
      new Request(
        `http://localhost/api/analytics?scheduleId=${run.scheduleId}`,
      ),
    )
  ).json()) as {
    weekendDistribution: { label: string; value: number; color: string }[];
  };
  return {
    lines: Object.fromEntries(rows.map((r) => [r.name, r.perDiemWeekendsLine])),
    ranges: rows.map(
      (r) =>
        weekendShareWords(r.fairnessFigures.weekendShare, {}, "generated")!
          .range,
    ),
    page: page.perDiemWeekendsLine as string | null,
    leader: leader.perDiemWeekends,
    regular: [...leader.inARow.names, ...leader.overLimit.names],
    natalie: bars.find((b) => b.label === "N. Price"),
  };
}

it("the demo path: the schedules of 1.41.1, and Natalie Price named where weekends are counted", async () => {
  const today = new Date("2026-12-25T12:00:00Z");
  vi.setSystemTime(today);
  const body = await importWorkbook(
    buildSampleWorkbook(today, { shortStaffed: true }),
  );
  const generate = (unit: string, start: string) =>
    generateForUnit(
      unit,
      undefined,
      { start, end: addIsoDays(start, 27) },
      body,
    );
  const first = await generate("Med-Surg", "2026-12-28");
  const alone = await screens(first);
  const icu = await generate("ICU", "2026-12-28");
  const second = await generate("Med-Surg", "2027-01-25");
  const runs = [first, icu, second, await generate("ICU", "2027-01-25")];
  const hashes: string[] = [];
  for (const run of runs) hashes.push(await decided(run));
  expect(hashes).toEqual([
    "84db45151cb79326",
    "f94d92406b50761b",
    "a17863a127dff457",
    "82faa25893799a85",
  ]);

  // Two weekends of four in the first period, none in a row: no line yet.
  expect(alone).toEqual({
    lines: { "Fairness Optimized": null, "Cost Optimized": null },
    ranges: Array(2).fill("Weekends worked per regular nurse: 1 to 2."),
    page: null,
    leader: null,
    regular: [],
    natalie: { label: "N. Price", value: 2, color: "#94a3b8" },
  });
  const later = await screens(second);
  const natalie = `Natalie Price (per diem) works 5 weekends in a row, Jan 23 to Feb 21, earlier schedules counted, and 4 of the 4 weekends in this schedule.${OFFERED}`;
  expect(later).toMatchObject({
    lines: {
      "Fairness Optimized": natalie,
      "Cost Optimized": `Naomi Whitaker (per diem) works 3 weekends in a row, Jan 23 to Feb 7, earlier schedules counted.${OFFERED}`,
    },
    page: natalie,
    leader: natalie,
    regular: [],
    natalie: { label: "N. Price", value: 4, color: "#94a3b8" },
  });
  for (const range of later.ranges)
    expect(range).toMatch(
      /^Weekends worked per regular nurse in this schedule: 1 to 2\. /,
    );
  // Nobody to name in the ICU, in either period.
  for (const run of [icu, runs[3]])
    expect(await screens(run)).toMatchObject({
      lines: { "Fairness Optimized": null },
      page: null,
      leader: null,
    });
  // The first schedule's cards and page then name the run into the second, as they do for
  // a regular nurse; the leader summary looks back only, as for one too.
  const { lines, page, leader } = await screens(first);
  const across = `Natalie Price (per diem) works 5 weekends in a row, Jan 23 to Feb 21, 1 of them in this schedule, the schedule that follows ("Six-week test, Med-Surg") counted.${OFFERED}`;
  expect(lines).toEqual({
    "Fairness Optimized": across,
    "Cost Optimized": across,
  });
  expect(page).toBe(across);
  expect(leader).toBeNull();
});
