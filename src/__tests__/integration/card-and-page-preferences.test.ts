/**
 * The two lines on preferences, on the cards and on the schedule page
 * (1.38.2). "Unmet preferences" is the number the fairness order compares, so
 * the fairer option never reads worse on it; regular nurses' weekend days off
 * that gave way have a line of their own. This roster (short-staffed sample,
 * Med-Surg, seed 20) is one where Fairness Optimized has more of those days
 * off than Cost Optimized: 11 against 10, and no unmet preference against 1.
 * Added into one number, as 1.38.0 did, both cards read 11.
 */
import { expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });
useScratchDatabase();

interface Row {
  id: string;
  name: string;
  offered: boolean | null;
  fairnessFigures: FairnessFigures;
  figureNames: Record<string, string>;
  comparison: Parameters<
    typeof import("@/lib/scenarios/variant-wording").lessFairLine
  >[0];
}

it("the card's two lines are the schedule page's two rows, for each option", async () => {
  const g = await importAndGenerate(
    buildSampleWorkbook(TODAY, { shortStaffed: true }),
    "Med-Surg",
    20,
  );
  const words = await import("@/lib/scenarios/variant-wording");
  const { compareFairness, stepValue } =
    await import("@/lib/scenarios/fairness-order");
  const { preferenceFlagRows } =
    await import("@/lib/schedules/preference-flags");
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const scheduleRoute = await import("@/app/api/schedules/[id]/route");
  const optionRoute = await import("@/app/api/scenarios/[id]/route");
  const optionsRoute = await import("@/app/api/scenarios/route");

  const rows: Row[] = await (
    await optionsRoute.GET(
      new Request(`http://localhost/api/scenarios?scheduleId=${g.scheduleId}`),
    )
  ).json();
  const fair = rows.find((r) => r.name === "Fairness Optimized")!;
  const cost = rows.find((r) => r.name === "Cost Optimized")!;
  expect(cost.offered).toBe(true);

  const onTheCard = ({ fairnessFigures: f, figureNames }: Row) => ({
    counts: [stepValue(f, "unmetPreferences"), words.weekendDaysOffGaveWay(f)],
    lines: [
      words.preferencesLine(f, figureNames),
      words.weekendDaysOffFolded(f)?.short,
    ],
  });
  const onThePage = async () => {
    const body = await (
      await scheduleRoute.GET(new Request("http://localhost/"), {
        params: Promise.resolve({ id: g.scheduleId }),
      })
    ).json();
    const boxRows = preferenceFlagRows(
      evaluateSchedule(g.scheduleId).softViolations,
      body.unmetPreferences,
      body.weekendDaysOffGaveWay,
    );
    const row = (label: string) =>
      boxRows.find((r) => r.label === label)?.count ?? 0;
    return {
      counts: [row("Unmet preferences"), row("Weekend days off that gave way")],
      lines: [body.preferencesLine, body.weekendDaysOff?.short],
    };
  };
  const apply = async (row: Row) => {
    const res = await optionRoute.PUT(
      new Request(`http://localhost/api/scenarios/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: row.id }) },
    );
    expect(res.status).toBe(200);
  };

  const [fairCard, costCard] = [onTheCard(fair), onTheCard(cost)];
  expect(
    compareFairness(fair.fairnessFigures, cost.fairnessFigures),
  ).toBeLessThan(0);
  expect(fairCard.counts[0]).toBeLessThanOrEqual(costCard.counts[0]);
  // What makes this roster the one to test: change the seed if it goes.
  expect(fairCard.counts[1]).toBeGreaterThan(costCard.counts[1]);
  // Cost has fewer of them: its card does not name them, or claim it is fairer.
  expect(words.lessFairLine(cost.comparison!)).toMatch(
    /^Less fair because: (?!.*weekend days? off)/,
  );
  expect(fairCard.lines[0]).toBe(
    "Unmet preferences: none besides weekend days off",
  );
  expect(fairCard.lines[1]).toMatch(
    /^Weekend days off that gave way: \d+ shifts, \d+ nurses$/,
  );

  expect(await onThePage()).toEqual(fairCard);
  await apply(cost);
  expect(await onThePage()).toEqual(costCard);
  await apply(fair);
  expect(await onThePage()).toEqual(fairCard);
});
