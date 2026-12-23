/**
 * Cost Optimized on an overstaffed unit (1.28.0, the founder's option B), on
 * generated runs through the real import route, generation job and apply
 * route. The roster is the founder's Med-Surg test roster of 2026-12-20,
 * rebuilt in code: the default sample with one agency charge nurse at $95 an
 * hour in place of its two, January 2027 generated first for the ICU and
 * Med-Surg (four weeks each), then Med-Surg for eight weeks (2027-02-01 to
 * 2027-03-28) with James Wilson, Carol Ramirez and Denise Walker on leave
 * 2027-03-08 to 03-21. Every regular nurse is below her contract hours in
 * every build. On seed 7 the cheapest build that covers as well (the Cost own
 * run) takes one shift from Yolanda Long (252 h to 240 h of 288 h) and no
 * cheaper build cuts nobody: from 1.25.1 to 1.27.1 it was refused
 * (cost_below_contract, one card); since 1.28.0 it is offered with her named,
 * and applying it needs a reason. (Seed 2 until 1.33.0: with the weekend trade
 * two cheaper builds there cut nobody, and Cost Optimized offers one of those.)
 */
import { RUNS_NOT_COUNTED } from "@/lib/scenarios/variants";
import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  TODAY,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 900_000 });

useScratchDatabase();

const SEED = 7;
const PERIOD = { start: "2027-02-01", end: "2027-03-28" };
const JANUARY = { start: "2027-01-04", end: "2027-01-31" };
const ON_LEAVE = ["James Wilson", "Carol Ramirez", "Denise Walker"];

/** The sample with one agency charge nurse ($95) in place of its two. */
function founderRoster(): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(TODAY), { type: "buffer" });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
    header: 1,
    defval: "",
  }) as (string | number)[][];
  const header = rows[0] as string[];
  const col = (name: string) => header.indexOf(name);
  const nameOf = (r: (string | number)[]) => `${r[0]} ${r[1]}`;
  const body = rows.slice(1);
  const kept = body.filter(
    (r) => !["Yvonne Marsh", "Zachary Nolan"].includes(nameOf(r)),
  );
  const agency = [...body.find((r) => nameOf(r) === "Yvonne Marsh")!];
  agency[0] = "Agency";
  agency[1] = "ChargeTest";
  agency[col("Hourly Rate")] = 95;
  agency[col("Email")] = "agency.chargetest@cah.local";
  agency[col("Phone")] = "325-555-0999";
  wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet([header, ...kept, agency]);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("Cost Optimized with contract cuts on an overstaffed unit (1.28.0)", () => {
  it("is offered with the nurse named, every regular nurse below contract, and applies only with a reason", async () => {
    const importBody = await importWorkbook(founderRoster());
    for (const unit of ["ICU", "Med-Surg"])
      await generateForUnit(unit, SEED, JANUARY, importBody);

    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const staff = db.select().from(s.staff).all();
    const idOf = (name: string) =>
      staff.find((p) => `${p.firstName} ${p.lastName}` === name)!.id;
    for (const who of ON_LEAVE)
      db.insert(s.staffLeave)
        .values({
          staffId: idOf(who),
          leaveType: "vacation",
          startDate: "2027-03-08",
          endDate: "2027-03-21",
          status: "approved",
          approvedAt: new Date().toISOString(),
          reason: "cost-contract-cuts test",
        })
        .run();
    const run = await generateForUnit("Med-Surg", SEED, PERIOD, importBody);

    // The stored rows and the audit entries.
    const rows = db
      .select()
      .from(s.scenario)
      .where(eq(s.scenario.scheduleId, run.scheduleId))
      .all();
    const fairRow = rows.find((r) => r.name === "Fairness Optimized")!;
    const costRow = rows.find((r) => r.name === "Cost Optimized")!;
    const entries = db
      .select()
      .from(s.exceptionLog)
      .where(eq(s.exceptionLog.entityId, run.scheduleId))
      .all()
      .filter((e) => e.action === "schedule_auto_generated");
    type State = {
      variant: string;
      storedCandidate: string;
      offered?: boolean;
      notOfferedReason?: string | null;
      refusedCandidate?: unknown;
      dollars?: number | null;
      fairnessDollars?: number | null;
      contractCuts?: unknown[];
      cutsBySource?: Record<string, string[]>;
      candidates?: Record<
        string,
        {
          inPool: boolean;
          dollars: number | null;
          placesShort: number;
          chargeMissing: number;
          supervisorMissing: number;
        }
      >;
    };
    const stateOf = (v: string) =>
      entries.map((e) => e.newState as State).find((x) => x.variant === v)!;
    const fair = stateOf("fair");
    const cost = stateOf("cost");
    const costEntry = entries.find(
      (e) => (e.newState as State).variant === "cost",
    )!;

    // Offered, with Yolanda Long recorded: 240 h here, 252 h in Fairness
    // Optimized, contract 288 h.
    const yolanda = idOf("Yolanda Long");
    expect(costRow.offered).toBe(true);
    expect(costRow.notOfferedReason).toBeNull();
    expect(cost.refusedCandidate).toBeNull();
    expect(costRow.fairnessFigures?.contractCuts).toEqual([
      {
        staffId: yolanda,
        targetHours: 288,
        fairnessHours: 252,
        costHours: 240,
      },
    ]);
    expect(fairRow.fairnessFigures?.contractCuts).toBeUndefined();
    expect(costEntry.description).toContain(
      "Cost Optimized offered with contract cuts: ",
    );
    expect(costEntry.description).toContain(
      "This schedule gives fewer hours to 1 nurse who is already under her contract hours. Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288).",
    );
    expect(cost.contractCuts).toEqual([
      {
        staffId: yolanda,
        targetHours: 288,
        fairnessHours: 252,
        costHours: 240,
        name: "Yolanda Long",
      },
    ]);
    // At least $50 cheaper, and no pool build that cuts nobody and covers no
    // less was $50 cheaper (it would have been offered instead).
    const cents = (d: number) => Math.round(d * 100);
    expect(cents(cost.fairnessDollars!) - cents(cost.dollars!)).toBeGreaterThan(
      5_000,
    );
    const fairSum = fair.candidates![fair.storedCandidate];
    for (const [source, c] of Object.entries(fair.candidates!)) {
      if (!c.inPool || source === fair.storedCandidate) continue;
      // Cost is chosen among the builds that count the runs nurses arrive with
      // (costPool, 1.34.1); the others are only for Fairness.
      if (!cost.cutsBySource![source]) {
        expect(source.endsWith(RUNS_NOT_COUNTED)).toBe(true);
        continue;
      }
      if (
        cost.cutsBySource![source].length === 0 &&
        c.placesShort <= fairSum.placesShort &&
        c.chargeMissing <= fairSum.chargeMissing &&
        c.supervisorMissing <= fairSum.supervisorMissing
      )
        expect(
          cents(fairSum.dollars!) - cents(c.dollars!),
          source,
        ).toBeLessThan(5_000);
    }
    expect(cost.cutsBySource![cost.storedCandidate]).toEqual([yolanda]);

    // Overstaffed: every regular nurse with a contract is below it in the
    // Fairness row, and nobody is above it in the Cost row (the nurses who
    // take the agency and per-diem shifts there come up to it at most).
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { contractHours } = await import("@/lib/engine/scheduler/contract");
    const { buildStateFrom } =
      await import("@/lib/engine/scheduler/understaffed");
    const ctx = buildSchedulerContext(run.scheduleId);
    const hoursOf = (row: typeof fairRow) => {
      const drafts = (row.assignmentSnapshot ?? []).map((a) => {
        const sh = ctx.shiftMap.get(a.shiftId)!;
        return {
          shiftId: a.shiftId,
          staffId: a.staffId,
          date: sh.date,
          shiftType: sh.shiftType,
          startTime: sh.startTime,
          endTime: sh.endTime,
          durationHours: sh.durationHours,
          unit: sh.unit,
          isChargeNurse: a.isChargeNurse,
          isOvertime: a.isOvertime,
          isFloat: false,
          floatFromUnit: null,
        };
      });
      return contractHours(buildStateFrom(drafts, ctx.priorAssignments), ctx);
    };
    const fairContract = Object.values(hoursOf(fairRow));
    expect(fairContract.length).toBe(25);
    for (const c of fairContract) expect(c.hours).toBeLessThan(c.target);
    for (const c of Object.values(hoursOf(costRow)))
      expect(c.hours).toBeLessThanOrEqual(c.target);

    // The card reads it from the API: the warning names her.
    const list = await import("@/app/api/scenarios/route");
    const res = await list.GET(
      new Request(
        `http://localhost/api/scenarios?scheduleId=${run.scheduleId}`,
      ),
    );
    const cards = (await res.json()) as {
      name: string;
      fairnessFigures:
        import("@/lib/scenarios/fairness-order").FairnessFigures | null;
      figureNames: Record<string, string>;
    }[];
    const card = cards.find((c) => c.name === "Cost Optimized")!;
    const { contractCutsWarning } =
      await import("@/lib/scenarios/variant-wording");
    expect(contractCutsWarning(card.fairnessFigures, card.figureNames)).toEqual(
      {
        heading:
          "This schedule gives fewer hours to 1 nurse who is already under her contract hours.",
        lines: [
          "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)",
        ],
        more: null,
        reason: "Applying it needs a reason.",
      },
    );

    // Apply: refused without a reason (nothing changes), applied with one.
    const route = await import("@/app/api/scenarios/[id]/route");
    const apply = (body: Record<string, unknown>) =>
      route.PUT(
        new Request(`http://localhost/api/scenarios/${costRow.id}`, {
          method: "PUT",
          body: JSON.stringify({ action: "apply", ...body }),
        }),
        { params: Promise.resolve({ id: costRow.id }) },
      );
    const pairs = () =>
      db
        .select()
        .from(s.assignment)
        .where(eq(s.assignment.scheduleId, run.scheduleId))
        .all()
        .map((a) => `${a.shiftId}|${a.staffId}`)
        .sort();
    const before = pairs();
    expect((await apply({})).status).toBe(400);
    expect(pairs()).toEqual(before);
    expect((await apply({ reason: "Over budget this quarter" })).status).toBe(
      200,
    );
    expect(pairs()).toEqual(
      (costRow.assignmentSnapshot ?? [])
        .map((a) => `${a.shiftId}|${a.staffId}`)
        .sort(),
    );
    const applied = db
      .select()
      .from(s.exceptionLog)
      .where(eq(s.exceptionLog.entityId, costRow.id))
      .all()
      .filter((e) => e.action === "scenario_applied");
    expect(applied).toHaveLength(1);
    expect(applied[0].justification).toBe("Over budget this quarter");
    expect(applied[0].description).toContain(
      "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288). Reason: Over budget this quarter",
    );
  });
});
