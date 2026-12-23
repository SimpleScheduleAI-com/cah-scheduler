/**
 * The swap tests' small hospital (swap-world.ts) with the ways a nurse is put
 * on a shift after posting: a callout filled, an open shift approved, a raised
 * hand approved, an open shift filled by hand. Real route handlers, scratch
 * database. The week of Monday 2026-03-02 is week 1.
 */
import { request, swapWorld } from "./swap-world";

export const day = (d: number) => `2026-03-${String(d).padStart(2, "0")}`;

/** Every path that puts a nurse on a vacated shift. */
export const WRITE_PATHS = [
  "callout",
  "approve",
  "raised hand",
  "legacy fill",
] as const;
export type WritePath = (typeof WRITE_PATHS)[number];

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

export async function fillWorld() {
  const w = await swapWorld();
  const { db, schema, eq } = w;
  const definition = (
    id: string,
    over: Partial<typeof schema.shiftDefinition.$inferInsert>,
  ) =>
    db
      .insert(schema.shiftDefinition)
      .values({
        id,
        name: id,
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 1,
        ...over,
      })
      .run();
  definition("ms-night", {
    shiftType: "night",
    startTime: "19:00",
    endTime: "07:00",
  });
  definition("ms-short", { endTime: "15:00", durationHours: 8 });
  definition("ms-oncall", { shiftType: "on_call" });

  const addShift = (date: string, def = "ms-day", scheduleId?: string) => {
    const sched = scheduleId ?? def.split("-")[0];
    const id = `${sched}|${def}|${date}`;
    db.insert(schema.shift)
      .values({ id, scheduleId: sched, shiftDefinitionId: def, date })
      .onConflictDoNothing()
      .run();
    return id;
  };

  /** Puts a nurse on a shift; returns the assignment id. */
  const put = (
    staffId: string,
    date: string,
    def = "ms-day",
    over: Partial<typeof schema.assignment.$inferInsert> = {},
  ) => {
    const scheduleId = over.scheduleId ?? def.split("-")[0];
    const shiftId = addShift(date, def, scheduleId);
    const id = `${staffId}|${def}|${date}`;
    db.insert(schema.assignment)
      .values({ id, shiftId, staffId, scheduleId, ...over })
      .run();
    return id;
  };

  const offers = (staffId: string, dates: string[]) =>
    db
      .insert(schema.prnAvailability)
      .values({ staffId, scheduleId: "ms", availableDates: dates })
      .run();

  /** An open callout for an assignment, as POST /api/callouts leaves it. */
  const calloutRow = (assignmentId: string) => {
    const a = w.assignmentRow(assignmentId);
    db.update(schema.assignment)
      .set({ status: "called_out" })
      .where(eq(schema.assignment.id, assignmentId))
      .run();
    return db
      .insert(schema.callout)
      .values({
        assignmentId,
        staffId: a.staffId,
        shiftId: a.shiftId,
        reason: "sick",
      })
      .returning()
      .get().id;
  };

  /** An open shift for an assignment, as a leave approval leaves it. */
  const openShiftRow = (assignmentId: string) => {
    const a = w.assignmentRow(assignmentId);
    db.update(schema.assignment)
      .set({ status: "cancelled" })
      .where(eq(schema.assignment.id, assignmentId))
      .run();
    return db
      .insert(schema.openShift)
      .values({
        shiftId: a.shiftId,
        originalStaffId: a.staffId,
        originalAssignmentId: assignmentId,
        reason: "leave_approved",
        status: "pending_approval",
      })
      .returning()
      .get().id;
  };

  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });

  const putCallout = async (id: string, body: Record<string, unknown>) => {
    const route = await import("@/app/api/callouts/[id]/route");
    return answer(
      await route.PUT(request("PUT", `/api/callouts/${id}`, body), ctx(id)),
    );
  };
  const putOpenShift = async (id: string, body: Record<string, unknown>) => {
    const route = await import("@/app/api/open-shifts/[id]/route");
    return answer(
      await route.PUT(request("PUT", `/api/open-shifts/${id}`, body), ctx(id)),
    );
  };
  const logCallout = async (assignmentId: string) => {
    const a = w.assignmentRow(assignmentId);
    const route = await import("@/app/api/callouts/route");
    return answer(
      await route.POST(
        request("POST", "/api/callouts", {
          assignmentId,
          staffId: a.staffId,
          shiftId: a.shiftId,
          reason: "sick",
        }),
      ),
    );
  };
  const createOpenShift = async (body: Record<string, unknown>) => {
    const route = await import("@/app/api/open-shifts/route");
    return answer(await route.POST(request("POST", "/api/open-shifts", body)));
  };

  /** Opens the place `assignmentId` leaves, the way `path` needs it. */
  const vacate = (path: WritePath, assignmentId: string) =>
    path === "callout" ? calloutRow(assignmentId) : openShiftRow(assignmentId);

  /** Puts `staffId` on the vacancy `id` by `path`. */
  const fillBy = async (path: WritePath, id: string, staffId: string) => {
    if (path === "callout")
      return putCallout(id, {
        replacementStaffId: staffId,
        replacementSource: "overtime",
        status: "filled",
      });
    if (path === "legacy fill")
      return putOpenShift(id, { action: "fill", filledByStaffId: staffId });
    if (path === "raised hand")
      db.insert(schema.openShiftInterest)
        .values({ openShiftId: id, staffId })
        .run();
    return putOpenShift(id, { action: "approve", selectedStaffId: staffId });
  };

  /** Everybody working `shiftId`. */
  const onShift = (shiftId: string) =>
    db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.shiftId, shiftId))
      .all()
      .filter((a) => a.status === "assigned" || a.status === "confirmed")
      .map((a) => a.staffId)
      .sort();

  const snapshot = () => ({
    ...w.everything(),
    callouts: db.select().from(schema.callout).all(),
  });

  const calloutList = async (shiftId: string, outId: string) => {
    const { getEscalationOptions } = await import("@/lib/callout/escalation");
    return getEscalationOptions(shiftId, outId);
  };
  const openShiftList = async (shiftId: string, outId: string) => {
    const { findCandidatesForShift } =
      await import("@/lib/coverage/find-candidates");
    return (
      await findCandidatesForShift(shiftId, outId, Infinity)
    ).candidates.map((c) => c.staffId);
  };

  return {
    ...w,
    addShift,
    put,
    offers,
    calloutRow,
    openShiftRow,
    putCallout,
    putOpenShift,
    logCallout,
    createOpenShift,
    vacate,
    fillBy,
    onShift,
    snapshot,
    calloutList,
    openShiftList,
  };
}
