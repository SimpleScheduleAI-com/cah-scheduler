/**
 * Practice mode on generated schedules of the sample hospital: the roster the import
 * route hands out (`trimmed`) and the full one, for three start dates, started 8 days
 * and 2 days before the schedule. The example swap can be approved at the start and
 * still after the callout and the open shift were filled: 8 days ahead with the first
 * nurse each list offers, 2 days ahead with a nurse of the swap where one is offered.
 * Removing the examples leaves every assignment as it was.
 */
import { describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "../integration/sample-harness";

vi.setConfig({ testTimeout: 180_000 });
useScratchDatabase();

const STARTS = ["2027-01-04", "2027-01-18", "2027-02-15"];
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = () => new Request("http://localhost/x");
const put = (body: object) =>
  new Request("http://localhost/x", {
    method: "PUT",
    body: JSON.stringify(body),
  });

describe.each([
  ["the demo sample", true],
  ["the full roster", false],
])("%s", (_, trimmed) => {
  it.each(STARTS)("a schedule from %s", async (start) => {
    const clock = (daysBefore: number) => {
      const now = new Date(`${addIsoDays(start, -daysBefore)}T18:00:00Z`);
      vi.setSystemTime(now);
      return now;
    };
    const importBody = await importWorkbook(
      buildSampleWorkbook(clock(8), { trimmed }),
    );
    const { db } = await import("@/db");
    const schema = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const practice = await import("@/app/api/practice-examples/route");
    const leave = await import("@/app/api/staff-leave/[id]/route");
    const callout = await import("@/app/api/callouts/[id]/route");
    const openShift = await import("@/app/api/open-shifts/[id]/route");
    const swap = await import("@/app/api/swap-requests/[id]/route");
    const validate =
      await import("@/app/api/swap-requests/[id]/validate/route");
    const { findCandidatesForShift } =
      await import("@/lib/coverage/find-candidates");

    const items = async () => (await (await practice.GET()).json()).items;
    const swapAnswer = async () => {
      const { id, blocked } = (await items()).swap;
      const said = await (await validate.GET(get(), ctx(id))).json();
      return { valid: said.valid, violations: said.violations, blocked };
    };
    const FINE = { valid: true, violations: [], blocked: null };
    const state = () =>
      db
        .select()
        .from(schema.assignment)
        .all()
        .map((a) => ({ ...a, updatedAt: "", createdAt: "" }))
        .sort((a, b) => a.id.localeCompare(b.id));

    for (const unit of ["Med-Surg", "ICU"]) {
      clock(8);
      await generateForUnit(
        unit,
        undefined,
        { start, end: addIsoDays(start, 27) },
        importBody,
      );
      // Only this unit's schedule is live, so its nurses are the examples.
      db.update(schema.schedule).set({ status: "draft" }).run();
      db.update(schema.schedule)
        .set({ status: "published" })
        .where(eq(schema.schedule.unit, unit))
        .run();
      const before = state();

      for (const daysBefore of [8, 2]) {
        clock(daysBefore);
        const label = `${unit}, ${daysBefore} days ahead`;
        const began = performance.now();
        const started = await practice.POST();
        const took = performance.now() - began;
        expect(started.status, label).toBe(201);
        expect((await started.json()).skipped, label).toEqual([]);
        expect(took, label).toBeLessThan(3000);
        expect(await swapAnswer(), label).toEqual(FINE);

        const { leaveA, leaveB } = await items();
        const request = db.select().from(schema.shiftSwapRequest).all()[0];
        /** Who the manager chooses from a list. */
        const choose = <T extends { staffId: string }>(offered: T[]) =>
          (daysBefore === 2 &&
            offered.find((c) =>
              [request.requestingStaffId, request.targetStaffId].includes(
                c.staffId,
              ),
            )) ||
          offered[0];
        for (const l of [leaveA, leaveB])
          if (l)
            expect(
              (await leave.PUT(put({ status: "approved" }), ctx(l.id))).status,
              label,
            ).toBe(200);
        expect(await swapAnswer(), label).toEqual(FINE);

        const call = (await items()).generatedCallout;
        const { escalationOptions } = await (
          await callout.GET(get(), ctx(call.id))
        ).json();
        const first = choose<{ staffId: string; source: string }>(
          escalationOptions.filter(
            (c: { isEligible: boolean; isAvailable: boolean }) =>
              c.isEligible && c.isAvailable,
          ),
        );
        if (first) {
          const filled = await callout.PUT(
            put({
              replacementStaffId: first.staffId,
              replacementSource: first.source,
              status: "filled",
            }),
            ctx(call.id),
          );
          expect(filled.status, label).toBe(200);
        }
        expect(await swapAnswer(), label).toEqual(FINE);

        const open = db.select().from(schema.openShift).all()[0];
        const { candidates } = await findCandidatesForShift(
          open.shiftId,
          open.originalStaffId,
          Infinity,
        );
        const next = choose(candidates.filter((c) => c.staffId !== "agency"));
        if (next) {
          const filled = await openShift.PUT(
            put({ action: "approve", selectedStaffId: next.staffId }),
            ctx(open.id),
          );
          expect(filled.status, label).toBe(200);
        }
        // The lesson is not empty: somebody could be chosen.
        expect(first ?? next, label).toBeTruthy();
        expect(await swapAnswer(), label).toEqual(FINE);

        const { id } = (await items()).swap;
        const approved = await swap.PUT(put({ status: "approved" }), ctx(id));
        expect(approved.status, label).toBe(200);
        expect(state(), label).not.toEqual(before);

        const removed = await practice.DELETE();
        expect((await removed.json()).kept, label).toEqual([]);
        expect(state(), label).toEqual(before);
      }
    }
  });
});
