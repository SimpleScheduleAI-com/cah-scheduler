/**
 * The swap tests' small hospital (fill-world.ts) with leave on top: requests,
 * the real leave routes, and one more schedule of the unit in any status. The
 * clock is Monday 2026-03-02, noon local.
 */
import { afterEach, beforeEach, vi } from "vitest";
import { useSwapDatabase, request } from "./swap-world";
import { fillWorld } from "./fill-world";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Call once at the top of a test file. */
export function setUpLeaveDatabase(): void {
  useSwapDatabase();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 2, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

export async function leaveWorld() {
  const w = await fillWorld();
  const { db, schema, eq } = w;

  const addSchedule = (
    id: string,
    status: "draft" | "published" | "archived",
  ) =>
    db
      .insert(schema.schedule)
      .values({
        id,
        name: id,
        startDate: "2026-03-02",
        endDate: "2026-03-29",
        unit: "Med-Surg",
        status,
      })
      .run();

  /** Puts a nurse on a Med-Surg day shift of `scheduleId`. */
  const work = (
    staffId: string,
    date: string,
    scheduleId = "ms",
    over: Partial<typeof schema.assignment.$inferInsert> = {},
  ) => {
    const id = `${staffId}@${scheduleId}@${date}`;
    db.insert(schema.assignment)
      .values({
        id,
        shiftId: w.addShift(date, "ms-day", scheduleId),
        staffId,
        scheduleId,
        ...over,
      })
      .run();
    return id;
  };

  const leave = (
    staffId: string,
    startDate: string,
    endDate = startDate,
    over: Partial<typeof schema.staffLeave.$inferInsert> = {},
  ) =>
    db
      .insert(schema.staffLeave)
      .values({
        id: "leave",
        staffId,
        leaveType: "vacation",
        startDate,
        endDate,
        ...over,
      })
      .returning()
      .get().id;

  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });
  const decide = async (id: string, body: Record<string, unknown>) => {
    const route = await import("@/app/api/staff-leave/[id]/route");
    return answer(
      await route.PUT(request("PUT", `/api/staff-leave/${id}`, body), ctx(id)),
    );
  };
  const withdraw = async (id: string, headers: Record<string, string>) => {
    const route = await import("@/app/api/staff-leave/[id]/route");
    return answer(
      await route.DELETE(
        request("DELETE", `/api/staff-leave/${id}`, undefined, headers),
        ctx(id),
      ),
    );
  };
  const create = async (
    body: Record<string, unknown>,
    headers: Record<string, string> = { "x-user-role": "manager" },
  ) => {
    const route = await import("@/app/api/staff-leave/route");
    return answer(
      await route.POST(request("POST", "/api/staff-leave", body, headers)),
    );
  };
  const list = async (headers: Record<string, string>) => {
    const route = await import("@/app/api/staff-leave/route");
    return answer(
      await route.GET(request("GET", "/api/staff-leave", undefined, headers)),
    );
  };

  const leaves = () => db.select().from(schema.staffLeave).all();
  const snapshot = () => ({ ...w.snapshot(), leaves: leaves() });
  const audits = (action: string) =>
    db
      .select()
      .from(schema.exceptionLog)
      .all()
      .filter((a) => a.action === action);
  const notes = (type: string) =>
    db
      .select()
      .from(schema.notification)
      .all()
      .filter((n) => n.type === type);
  const statusOf = (id: string) => w.assignmentRow(id).status;
  const leaveRow = (id = "leave") =>
    db
      .select()
      .from(schema.staffLeave)
      .where(eq(schema.staffLeave.id, id))
      .get()!;

  return {
    ...w,
    addSchedule,
    work,
    leave,
    decide,
    approve: (id = "leave") => decide(id, { status: "approved" }),
    deny: (id = "leave", denialReason = "Too many off that week") =>
      decide(id, { status: "denied", denialReason }),
    withdraw,
    create,
    list,
    leaves,
    snapshot,
    audits,
    notes,
    statusOf,
    leaveRow,
  };
}
