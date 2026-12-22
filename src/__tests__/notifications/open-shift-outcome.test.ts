/**
 * How an open shift ended reaches the nurses who knew about it: the real
 * routes on a scratch database. Approving leave (or an open swap) posts the
 * shift; the manager's decision on it then notifies, by the stored "open shift
 * posted" notifications and the raised hands, not by recomputed eligibility.
 */
import { describe, it, expect, vi } from "vitest";
import {
  trackHandle,
  useScratchDatabase,
} from "@/__tests__/integration/sample-harness";

vi.setConfig({ testTimeout: 60_000 });
useScratchDatabase();

const DATE = "2027-02-20";
const SHIFT = `Night Shift on ${DATE} (Med-Surg)`;

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/x", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Three nurses who can cover "away"'s night shift. */
async function world() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  trackHandle(dbMod.sqlite);
  const { db } = dbMod;
  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 1, minStaffNight: 1 })
    .run();
  db.insert(schema.shiftDefinition)
    .values({
      id: "night",
      name: "Night Shift",
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 1,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "s",
      name: "s",
      startDate: "2027-02-15",
      endDate: "2027-02-28",
      unit: "Med-Surg",
      status: "published",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "sh",
      scheduleId: "s",
      shiftDefinitionId: "night",
      date: DATE,
    })
    .run();
  for (const id of ["away", "ann", "bea", "cat"]) {
    db.insert(schema.staff)
      .values({
        id,
        firstName: id,
        lastName: "Test",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        homeUnit: "Med-Surg",
        icuCompetencyLevel: 3,
      })
      .run();
  }
  db.insert(schema.assignment)
    .values({ id: "as", scheduleId: "s", shiftId: "sh", staffId: "away" })
    .run();

  const postings = () => db.select().from(schema.openShift).all();
  const raiseHand = (staffId: string, openShiftId: string, at?: string) =>
    db
      .insert(schema.openShiftInterest)
      .values({ openShiftId, staffId, ...(at ? { createdAt: at } : {}) })
      .run();
  /** Every message about how a posting ended. */
  const decided = () =>
    db
      .select()
      .from(schema.notification)
      .all()
      .filter((n) => n.type === "open_shift_decided");
  const titles = () =>
    decided()
      .map((n) => `${n.staffId}: ${n.title}`)
      .sort();
  const put = async (id: string, body: unknown) => {
    const route = await import("@/app/api/open-shifts/[id]/route");
    return route.PUT(json("PUT", body), ctx(id));
  };
  return { db, schema, postings, raiseHand, decided, titles, put };
}

/** The shift is posted by approving leave, as the manager does it. */
async function postedByLeave() {
  const w = await world();
  w.db
    .insert(w.schema.staffLeave)
    .values({
      id: "lv",
      staffId: "away",
      leaveType: "vacation",
      startDate: DATE,
      endDate: DATE,
      status: "pending",
    })
    .run();
  const route = await import("@/app/api/staff-leave/[id]/route");
  const res = await route.PUT(
    json("PUT", { status: "approved", approvedBy: "m" }),
    ctx("lv"),
  );
  expect(res.status).toBe(200);
  const [posting] = w.postings();
  const told = w.db
    .select()
    .from(w.schema.notification)
    .all()
    .filter((n) => n.type === "open_shift_posted");
  expect(told.map((n) => n.staffId).sort()).toEqual(["ann", "bea", "cat"]);
  expect(told[0].href).toBe(`/my?openShift=${posting.id}`);
  return { ...w, id: posting.id };
}

const PICKED = "You were picked for an open shift";
const FILLED = "Open shift filled";
const NOT_NEEDED = "Open shift no longer needs cover";

describe("the manager decides an open shift", () => {
  it.each([
    ["approve", { action: "approve", selectedStaffId: "ann" }],
    ["fill", { action: "fill", filledByStaffId: "ann" }],
  ])(
    "%s: the assigned nurse is picked, a volunteer is thanked, the others hear it is covered",
    async (_name, body) => {
      const w = await postedByLeave();
      w.raiseHand("bea", w.id);
      expect((await w.put(w.id, body)).status).toBe(200);

      expect(w.titles()).toEqual([
        `ann: ${PICKED}`,
        `bea: ${FILLED}`,
        `cat: ${FILLED}`,
      ]);
      const text = (id: string) =>
        w.decided().find((n) => n.staffId === id)!.body;
      expect(text("ann")).toBe(
        `${SHIFT}. Your manager assigned you to this shift.`,
      );
      expect(text("bea")).toBe(
        `${SHIFT} has been covered. Thank you for being available.`,
      );
      expect(text("cat")).toBe(`${SHIFT} has been covered.`);
    },
  );

  it("cancel: everyone told hears it no longer needs cover, once", async () => {
    const w = await postedByLeave();
    await w.put(w.id, { action: "cancel" });
    await w.put(w.id, { action: "cancel" });
    expect(w.titles()).toEqual([
      `ann: ${NOT_NEEDED}`,
      `bea: ${NOT_NEEDED}`,
      `cat: ${NOT_NEEDED}`,
    ]);
  });

  it("agency, then a nurse is found: covered once, then only the nurse assigned and a hand raised since", async () => {
    const w = await postedByLeave();
    w.raiseHand("bea", w.id, "2020-01-01 00:00:00");
    await w.put(w.id, { action: "approve", selectedStaffId: "agency" });
    await w.put(w.id, { action: "approve", selectedStaffId: "agency" });
    expect(w.titles()).toEqual([
      `ann: ${FILLED}`,
      `bea: ${FILLED}`,
      `cat: ${FILLED}`,
    ]);

    w.raiseHand("cat", w.id, "2099-01-01 00:00:00");
    await w.put(w.id, { action: "approve", selectedStaffId: "ann" });
    expect(w.titles()).toEqual([
      `ann: ${FILLED}`,
      `ann: ${PICKED}`,
      `bea: ${FILLED}`,
      `cat: ${FILLED}`,
      `cat: ${FILLED}`,
    ]);
  });

  it("the same fill sent twice adds no message", async () => {
    const w = await postedByLeave();
    const body = { action: "approve", selectedStaffId: "ann" };
    await w.put(w.id, body);
    const after = w.titles();
    await w.put(w.id, body);
    expect(w.titles()).toEqual(after);
  });

  it("a nurse who has since left is not notified", async () => {
    const w = await postedByLeave();
    const { eq } = await import("drizzle-orm");
    w.db
      .update(w.schema.staff)
      .set({ isActive: false })
      .where(eq(w.schema.staff.id, "cat"))
      .run();
    await w.put(w.id, { action: "cancel" });
    expect(w.titles()).toEqual([`ann: ${NOT_NEEDED}`, `bea: ${NOT_NEEDED}`]);
  });

  it("a posting made before 1.31.0 (plain link) is matched on its text; another posting's nurses are not told", async () => {
    const w = await postedByLeave();
    const { eq } = await import("drizzle-orm");
    const { notification } = w.schema;
    w.db
      .update(notification)
      .set({ href: "/my" })
      .where(eq(notification.staffId, "ann"))
      .run();
    w.db
      .update(notification)
      .set({ href: "/my", body: "Day Shift on 2027-02-21 (Med-Surg) needs" })
      .where(eq(notification.staffId, "bea"))
      .run();
    w.db
      .update(notification)
      .set({ href: "/my?openShift=another" })
      .where(eq(notification.staffId, "cat"))
      .run();
    await w.put(w.id, { action: "cancel" });
    expect(w.titles()).toEqual([`ann: ${NOT_NEEDED}`]);
  });

  it("a posting made by an approved open swap works the same way", async () => {
    const w = await world();
    w.db
      .insert(w.schema.shiftSwapRequest)
      .values({
        id: "sw",
        requestingAssignmentId: "as",
        requestingStaffId: "away",
        status: "pending",
      })
      .run();
    const route = await import("@/app/api/swap-requests/[id]/route");
    const res = await route.PUT(json("PUT", { status: "approved" }), ctx("sw"));
    expect(res.status).toBe(200);
    const [posting] = w.postings();
    await w.put(posting.id, { action: "approve", selectedStaffId: "ann" });
    expect(w.titles()).toEqual([
      `ann: ${PICKED}`,
      `bea: ${FILLED}`,
      `cat: ${FILLED}`,
    ]);
  });

  it("a failed notification does not fail the fill", async () => {
    const w = await postedByLeave();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sql } = await import("drizzle-orm");
    w.db.run(sql`DROP TABLE notification`);
    const res = await w.put(w.id, {
      action: "approve",
      selectedStaffId: "ann",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "filled",
      filledByStaffId: "ann",
    });
    expect(
      w.db
        .select()
        .from(w.schema.assignment)
        .all()
        .some((a) => a.staffId === "ann" && a.status === "assigned"),
    ).toBe(true);
    expect(errors).toHaveBeenCalledWith(
      "[notify] open_shift_decided failed",
      expect.anything(),
    );
    errors.mockRestore();
  });
});
