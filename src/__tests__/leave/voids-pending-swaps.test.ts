/**
 * Tests for PUT /api/staff-leave/[id]: approving leave voids pending swaps.
 *
 * Approving leave cancels the nurse's assignments, but a waiting swap request
 * still names them. Approved later, it would move a cancelled assignment: both
 * nurses vanish from the grid and the shift is doubly uncovered. The approval
 * therefore denies them, with an audit entry. (The exact texts are pinned in
 * swap/swap-ownership.test.ts.) On the real route and a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

describe("PUT /api/staff-leave/[id] voids pending swaps on cancelled assignments", () => {
  it.each([["posted"], ["draft"]])(
    "denies and audit-logs a request naming a cancelled %s shift; others wait on",
    async (kind) => {
      const w = await leaveWorld();
      w.addSchedule("draft", "draft");
      w.addSchedule("old", "archived");
      for (const id of ["alice", "bea"]) w.person(id);
      const scheduleId = kind === "posted" ? "ms" : "draft";
      const hers = w.work("alice", day(4), scheduleId);
      const kept = w.work("alice", day(4), "old");
      const beas = w.work("bea", day(5), scheduleId);
      w.ask("gives", [hers, "alice"], [beas, "bea"]);
      w.ask("asked", [beas, "bea"], [hers, "alice"]);
      w.ask("untouched", [kept, "alice"]);

      w.leave("alice", day(4));
      expect((await w.approve()).status).toBe(200);

      for (const id of ["gives", "asked"]) {
        expect(w.swapRow(id).status).toBe("denied");
        expect(w.swapRow(id).denialReason).toMatch(/leave/i);
        expect(w.auditOf(id)).toEqual([
          expect.objectContaining({
            entityType: "swap_request",
            action: "swap_denied",
          }),
        ]);
      }
      expect(w.swapRow("untouched").status).toBe("pending");
    },
  );
});
