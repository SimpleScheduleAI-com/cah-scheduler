/**
 * PUT /api/callouts/[id]: what a fill writes to the audit trail, on a scratch
 * database. Until 1.32.2 this file ran on a mocked database and pinned that
 * "callout_filled" was written even when the replacement could not be added;
 * that swallowed error is gone (a fill that cannot add its replacement changes
 * nothing: src/__tests__/coverage/fill-once.test.ts).
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function world() {
  const w = await fillWorld();
  w.person("out");
  w.person("ann");
  const calloutId = w.calloutRow(w.put("out", day(4)));
  return { ...w, calloutId };
}

describe("PUT /api/callouts/[id]: audit trail", () => {
  it("a fill writes the new assignment, then the filled callout", async () => {
    const w = await world();
    expect((await w.fillBy("callout", w.calloutId, "ann")).status).toBe(200);
    const audit = w.snapshot().audit;
    expect(audit.map((a) => [a.entityType, a.action, a.entityId])).toEqual([
      ["assignment", "manual_assignment", "ann"],
      ["callout", "callout_filled", w.calloutId],
    ]);
  });

  it("closing it to run short writes one row and adds nobody", async () => {
    const w = await world();
    const res = await w.putCallout(w.calloutId, {
      status: "unfilled_approved",
    });
    expect(res.body.status).toBe("unfilled_approved");
    const { audit, assignments } = w.snapshot();
    expect(audit.map((a) => a.action)).toEqual(["updated"]);
    expect(assignments).toHaveLength(1);
  });

  it("an unknown callout is 404 and writes nothing", async () => {
    const w = await world();
    const before = w.snapshot();
    expect((await w.fillBy("callout", "nope", "ann")).status).toBe(404);
    expect(w.snapshot()).toEqual(before);
  });
});
