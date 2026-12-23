/**
 * A record kept as "cancelled" is not always a leave: Remove keeps one too. What
 * the nurse reads on My Shifts and what the schedule grid shows name the real
 * cause. Real route handlers on a scratch database.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import { ScheduleGrid } from "@/components/schedule/schedule-grid";
import {
  cancelledShiftText,
  type NurseShift,
} from "@/lib/nurse/schedule-helpers";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function world() {
  const w = await fillWorld();
  w.person("ann");
  const ann = w.put("ann", day(3));
  const { shiftId } = w.assignmentRow(ann);
  // A decided swap names the shift, so its record is kept.
  w.ask("old", [ann, "ann"], undefined, "denied");
  const hand = () => import("@/app/api/schedules/[id]/assignments/route");
  const remove = async (reason: string) => {
    const url = `/api/schedules/ms/assignments?assignmentId=${encodeURIComponent(ann)}&reason=${encodeURIComponent(reason)}`;
    expect((await (await hand()).DELETE(request("DELETE", url))).status).toBe(
      200,
    );
  };
  const addBack = async () => {
    const res = await (
      await hand()
    ).POST(
      request("POST", "/api/schedules/ms/assignments", {
        staffId: "ann",
        shiftId,
        reason: "Covering",
      }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    expect(res.status).toBe(201);
  };
  const cancel = () =>
    w.db
      .update(w.schema.assignment)
      .set({ status: "cancelled" })
      .where(w.eq(w.schema.assignment.id, ann))
      .run();
  const leave = () =>
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "ann",
        leaveType: "vacation",
        startDate: day(3),
        endDate: day(3),
        status: "approved",
      })
      .run();
  const setStatus = (status: "draft" | "published") =>
    w.db
      .update(w.schema.schedule)
      .set({ status })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
  /** Her shift of the 3rd as My Shifts gets it. */
  const hers = async (): Promise<NurseShift> => {
    const { GET } = await import("@/app/api/staff/[id]/schedule/route");
    const res = await GET(
      request(
        "GET",
        `/api/staff/ann/schedule?startDate=${day(3)}&endDate=${day(3)}`,
        undefined,
        NURSE("ann"),
      ),
      { params: Promise.resolve({ id: "ann" }) },
    );
    return (await res.json()).days[0].shifts[0];
  };
  /** The schedule grid, drawn from what its route sends. */
  const grid = async () => {
    const { GET } = await import("@/app/api/schedules/[id]/route");
    const res = await GET(request("GET", "/api/schedules/ms"), {
      params: Promise.resolve({ id: "ms" }),
    });
    const { shifts } = await res.json();
    return renderToStaticMarkup(
      createElement(ScheduleGrid, {
        shifts,
        onShiftClick: () => {},
        violations: new Map(),
      }),
    );
  };
  return { ...w, remove, addBack, cancel, leave, setStatus, hers, grid };
}

const FOR_LEAVE =
  "You're released from this shift. Your approved time off covers this date, and your manager is arranging coverage.";

describe("a cancelled shift says why", () => {
  it("removed by the manager: the nurse reads the reason her notification gave", async () => {
    const w = await world();
    await w.remove("Low census");
    const shift = await w.hers();
    expect(cancelledShiftText(shift)).toBe(
      "Your manager took you off this shift. Reason: Low census",
    );
    expect(w.everything().notifications.at(-1)!.body).toContain(
      "Reason: Low census",
    );
    const drawn = await w.grid();
    expect(drawn).not.toContain("Leave");
    expect(drawn).not.toContain("Taken off");
  });

  it("a leave approved after the manager removed her does not change the cause", async () => {
    const w = await world();
    await w.remove("Low census");
    w.leave();
    expect((await w.hers()).cancelled?.by).toBe("manager");
  });

  it("removed twice: the reason of the last removal, none when that was in a draft", async () => {
    const w = await world();
    await w.remove("Low census");
    await w.addBack();
    await w.remove("Moved to Friday");
    expect((await w.hers()).cancelled?.reason).toBe("Moved to Friday");
    await w.addBack();
    w.setStatus("draft");
    await w.remove("");
    w.setStatus("published");
    expect(cancelledShiftText(await w.hers())).toBe(
      "Your manager took you off this shift.",
    );
  });

  it("an approved leave: the nurse and the grid say so", async () => {
    const w = await world();
    w.leave();
    w.cancel();
    expect(cancelledShiftText(await w.hers())).toBe(FOR_LEAVE);
    expect(await w.grid()).toContain("Leave");
  });

  it("neither (the leave is gone since): nothing is claimed", async () => {
    const w = await world();
    w.cancel();
    expect(cancelledShiftText(await w.hers())).toBe(
      "You're no longer on this shift. Ask your manager if you have a question about it.",
    );
    const drawn = await w.grid();
    expect(drawn).toContain("Taken off");
    expect(drawn).not.toContain("Leave");
  });

  it("a shift she works has no cause", async () => {
    const w = await world();
    expect((await w.hers()).cancelled).toBeNull();
  });
});

describe("a schedule with only cancelled records has nobody on it", () => {
  it("cannot be published", async () => {
    const w = await world();
    w.cancel();
    w.setStatus("draft");
    const { PUT } = await import("@/app/api/schedules/[id]/route");
    const res = await PUT(
      request("PUT", "/api/schedules/ms", { status: "published" }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("no staff assignments yet");
  });
});
