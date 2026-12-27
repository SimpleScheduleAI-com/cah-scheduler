/**
 * The default rules exist twice: the import writes one list
 * (`src/app/api/import/route.ts`, with `UNIT_QUALIFICATION_RULE` from
 * `src/lib/units/setup.ts`) and the sample data another
 * (`src/db/seed-core.ts`). Their names differ on purpose for now; their
 * evaluators, their hard/soft kind and their limits must not drift apart.
 * Both lists are read back from a scratch database, written by the real code.
 */
import { describe, expect, it, vi } from "vitest";
import {
  trackHandle,
  useScratchDatabase,
} from "@/__tests__/integration/sample-harness";

vi.setConfig({ testTimeout: 60_000 });
useScratchDatabase();

type RuleRow = { ruleType: string; parameters: Record<string, unknown> };

/** The parameters of a rule that are numbers: its limits and weights. */
function numbersOf(p: Record<string, unknown>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(p).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  );
}

/**
 * The limits the sample data writes out and the import leaves to the
 * evaluator's own default (or the unit's setting, for on-call). Pinned, so a
 * change to either side shows.
 */
const WRITTEN_BY_THE_SEED_ONLY: Record<string, Record<string, number>> = {
  "on-call-limits": { maxOnCallPerWeek: 1, maxOnCallWeekendsPerMonth: 1 },
  "level1-preceptor": { minPreceptorLevel: 5 },
  "level2-supervision": { minSupervisorLevel: 4 },
};

async function openDb() {
  vi.resetModules();
  const dbMod = await import("@/db");
  trackHandle(dbMod.sqlite);
  return dbMod;
}

function rulesByEvaluator(
  dbMod: Awaited<ReturnType<typeof openDb>>,
): Record<string, RuleRow> {
  const rows = dbMod.db.select().from(dbMod.schema.rule).all();
  const byId = Object.fromEntries(
    rows.map((r) => [String(r.parameters.evaluator), r]),
  );
  // No two rows of one list name the same evaluator.
  expect(Object.keys(byId)).toHaveLength(rows.length);
  return byId;
}

async function rulesOfTheImport() {
  const dbMod = await openDb();
  const { buildSampleWorkbook } = await import("@/lib/demo/sample-hospital");
  const { POST } = await import("@/app/api/import/route");
  const form = new FormData();
  form.append(
    "file",
    new File([buildSampleWorkbook(new Date())], "sample.xlsx"),
  );
  const res = await POST(
    new Request("http://localhost/api/import", { method: "POST", body: form }),
  );
  expect(res.status).toBe(200);
  return rulesByEvaluator(dbMod);
}

async function rulesOfTheSeed() {
  const dbMod = await openDb();
  const { seedDatabase } = await import("@/db/seed-core");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await seedDatabase(dbMod.sqlite, dbMod.db);
  log.mockRestore();
  return rulesByEvaluator(dbMod);
}

describe("the two lists of default rules", () => {
  it("hold the same 23 rules with the same kind and the same limits", async () => {
    // The seed clears the rule table first, so one scratch file serves both.
    const byImport = await rulesOfTheImport();
    const bySeed = await rulesOfTheSeed();

    expect(Object.keys(byImport)).toHaveLength(23);
    expect(Object.keys(byImport).sort()).toEqual(Object.keys(bySeed).sort());
    for (const id of Object.keys(byImport)) {
      expect(byImport[id].ruleType, id).toBe(bySeed[id].ruleType);
      if (id in WRITTEN_BY_THE_SEED_ONLY) continue; // pinned below
      expect(numbersOf(byImport[id].parameters), id).toEqual(
        numbersOf(bySeed[id].parameters),
      );
    }

    for (const [id, limits] of Object.entries(WRITTEN_BY_THE_SEED_ONLY)) {
      expect(numbersOf(bySeed[id].parameters), id).toEqual(limits);
      expect(numbersOf(byImport[id].parameters), id).toEqual({});
    }
  });
});
