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
import { closeReasonOf } from "@/lib/callout/close-callout";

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
      closeReason: "  Covered by Bea, added by hand  ",
    });
    expect(res.body.status).toBe("unfilled_approved");
    const { audit, assignments, callouts } = w.snapshot();
    expect(audit).toMatchObject([
      {
        entityType: "callout",
        entityId: w.calloutId,
        action: "updated",
        description:
          "Callout closed without a replacement: Covered by Bea, added by hand",
        justification: "Covered by Bea, added by hand",
      },
    ]);
    // The list reads the reason from the callout itself.
    expect(closeReasonOf(callouts[0].escalationStepsTaken)).toBe(
      "Covered by Bea, added by hand",
    );
    expect(callouts[0].resolvedAt).toBeTruthy();
    expect(assignments).toHaveLength(1);
  });

  it.each([undefined, "", "   ", 7])(
    "closing it needs a reason (%o)",
    async (closeReason) => {
      const w = await world();
      const before = w.snapshot();
      const res = await w.putCallout(w.calloutId, {
        status: "unfilled_approved",
        closeReason,
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(
        "Say why the callout is closed without a replacement.",
      );
      expect(w.snapshot()).toEqual(before);
    },
  );

  it("keeps the steps already recorded, and a second close is refused", async () => {
    const w = await world();
    const step = {
      step: "float",
      attempted: true,
      result: "nobody",
      timestamp: "2026-03-04T10:00:00Z",
    };
    w.db
      .update(w.schema.callout)
      .set({ escalationStepsTaken: [step] })
      .run();
    const close = (closeReason: string) =>
      w.putCallout(w.calloutId, { status: "unfilled_approved", closeReason });
    expect((await close("Ran short")).body.escalationStepsTaken[0]).toEqual(
      step,
    );
    const again = await close("Other");
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("This callout was already closed.");
  });

  it("an unknown callout is 404 and writes nothing", async () => {
    const w = await world();
    const before = w.snapshot();
    expect((await w.fillBy("callout", "nope", "ann")).status).toBe(404);
    expect(w.snapshot()).toEqual(before);
  });
});
