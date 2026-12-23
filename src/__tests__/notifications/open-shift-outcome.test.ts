/**
 * How an open shift ended reaches the nurses who knew about it: the real
 * routes on a scratch database. Approving leave (or an open swap) posts the
 * shift; the manager's decision on it tells the nurse assigned and those who
 * raised a hand, and for every nurse the "Open shift you could pick up" notice
 * leaves her list and her unread count.
 */
import { describe, it, expect, vi } from "vitest";
import {
  trackHandle,
  useScratchDatabase,
} from "@/__tests__/integration/sample-harness";

vi.setConfig({ testTimeout: 60_000 });
useScratchDatabase();

const DATE = "2027-02-20";
const SHIFT = "Night Shift on Sat, Feb 20 (Med-Surg)";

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
  /** What a nurse's phone shows: the titles in her list, and the bell number. */
  const phone = async (staffId: string) => {
    const route = await import("@/app/api/my/notifications/route");
    const res = await route.GET(
      new Request("http://localhost/api/my/notifications", {
        headers: { "x-user-role": "nurse", "x-staff-id": staffId },
      }),
    );
    const data = (await res.json()) as {
      notifications: Array<{ title: string }>;
      unreadCount: number;
    };
    return {
      titles: data.notifications.map((n) => n.title),
      unread: data.unreadCount,
    };
  };
  return { db, schema, postings, raiseHand, decided, titles, put, phone };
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

const POSTED = "Open shift you could pick up";
const PICKED = "You were picked for an open shift";
const FILLED = "Open shift filled";
const NOT_NEEDED = "Open shift no longer needs cover";

const shows = (...titles: string[]) => ({ titles, unread: titles.length });

describe("the manager decides an open shift", () => {
  it.each([
    ["approve", { action: "approve", selectedStaffId: "ann" }],
    ["fill", { action: "fill", filledByStaffId: "ann" }],
  ])(
    "%s: the assigned nurse is picked, a volunteer hears it is filled, a nurse only told hears nothing; the notice is gone for all three",
    async (_name, body) => {
      const w = await postedByLeave();
      w.raiseHand("bea", w.id);
      for (const id of ["ann", "bea", "cat"]) {
        expect(await w.phone(id)).toEqual(shows(POSTED));
      }

      expect((await w.put(w.id, body)).status).toBe(200);
      expect(w.titles()).toEqual([`ann: ${PICKED}`, `bea: ${FILLED}`]);
      expect(await w.phone("ann")).toEqual(shows(PICKED));
      expect(await w.phone("bea")).toEqual(shows(FILLED));
      expect(await w.phone("cat")).toEqual(shows());
      const text = (id: string) =>
        w.decided().find((n) => n.staffId === id)!.body;
      expect(text("ann")).toBe(
        `${SHIFT}. Your manager assigned you to this shift.`,
      );
      expect(text("bea")).toBe(
        `${SHIFT} has been covered. Thank you for being available.`,
      );
    },
  );

  it("a hand withdrawn before the decision gets nothing", async () => {
    const w = await postedByLeave();
    w.raiseHand("bea", w.id);
    const { DELETE } =
      await import("@/app/api/my/open-shifts/[id]/interest/route");
    const res = await DELETE(
      new Request("http://localhost/api/x", {
        method: "DELETE",
        headers: { "x-user-role": "nurse", "x-staff-id": "bea" },
      }),
      ctx(w.id),
    );
    expect(res.status).toBe(200);
    await w.put(w.id, { action: "approve", selectedStaffId: "ann" });
    expect(w.titles()).toEqual([`ann: ${PICKED}`]);
    expect(await w.phone("bea")).toEqual(shows());
  });

  it("cancel: a volunteer is told once; the notice is gone for everyone", async () => {
    const w = await postedByLeave();
    w.raiseHand("bea", w.id);
    await w.put(w.id, { action: "cancel" });
    await w.put(w.id, { action: "cancel" });
    expect(w.titles()).toEqual([`bea: ${NOT_NEEDED}`]);
    expect(await w.phone("bea")).toEqual(shows(NOT_NEEDED));
    expect(await w.phone("cat")).toEqual(shows());
  });

  // Nobody is assigned when an agency is asked, so nothing is covered yet
  // (review of 1.32.10): the volunteers were told "Open shift filled" then.
  describe("an agency was asked", () => {
    async function agencyAsked() {
      const w = await postedByLeave();
      w.raiseHand("bea", w.id, "2020-01-01 00:00:00");
      await w.put(w.id, { action: "approve", selectedStaffId: "agency" });
      await w.put(w.id, { action: "approve", selectedStaffId: "agency" });
      return w;
    }

    it("nobody is told, and the notice stays: the shift is still open", async () => {
      const w = await agencyAsked();
      expect(w.titles()).toEqual([]);
      expect(await w.phone("ann")).toEqual(shows(POSTED));
      expect(await w.phone("bea")).toEqual(shows(POSTED));
    });

    it("then a nurse is found: every volunteer is told once", async () => {
      const w = await agencyAsked();
      w.raiseHand("cat", w.id, "2099-01-01 00:00:00");
      const body = { action: "approve", selectedStaffId: "ann" };
      await w.put(w.id, body);
      await w.put(w.id, body);
      expect(w.titles()).toEqual([
        `ann: ${PICKED}`,
        `bea: ${FILLED}`,
        `cat: ${FILLED}`,
      ]);
      expect(await w.phone("bea")).toEqual(shows(FILLED));
    });

    it("then the agency's nurse is assigned: a volunteer hears it is filled", async () => {
      const w = await agencyAsked();
      w.db
        .insert(w.schema.staff)
        .values({
          id: "temp",
          firstName: "temp",
          lastName: "Test",
          role: "RN",
          employmentType: "agency",
          hireDate: "2027-01-01",
          icuCompetencyLevel: 3,
        })
        .run();
      const res = await w.put(w.id, {
        action: "approve",
        selectedStaffId: "temp",
      });
      expect(res.status).toBe(200);
      expect(w.titles()).toEqual([`bea: ${FILLED}`, `temp: ${PICKED}`]);
    });

    it("then the request is cancelled: a volunteer hears it is not needed", async () => {
      const w = await agencyAsked();
      await w.put(w.id, { action: "cancel" });
      await w.put(w.id, { action: "cancel" });
      expect(w.titles()).toEqual([`bea: ${NOT_NEEDED}`]);
      expect(await w.phone("cat")).toEqual(shows());
    });
  });

  it("the same fill sent twice adds no message", async () => {
    const w = await postedByLeave();
    w.raiseHand("bea", w.id);
    const body = { action: "approve", selectedStaffId: "ann" };
    await w.put(w.id, body);
    const after = w.titles();
    await w.put(w.id, body);
    expect(w.titles()).toEqual(after);
  });

  it("a volunteer who has since left is not notified", async () => {
    const w = await postedByLeave();
    w.raiseHand("bea", w.id);
    w.raiseHand("cat", w.id);
    const { eq } = await import("drizzle-orm");
    w.db
      .update(w.schema.staff)
      .set({ isActive: false })
      .where(eq(w.schema.staff.id, "cat"))
      .run();
    await w.put(w.id, { action: "cancel" });
    expect(w.titles()).toEqual([`bea: ${NOT_NEEDED}`]);
  });

  it("the notice of another posting that is still open stays, even for the same shift", async () => {
    const w = await postedByLeave();
    const { composeOpenShiftPosted, insertNotification } =
      await import("@/lib/notifications/notify");
    const second = w.db
      .insert(w.schema.openShift)
      .values({
        shiftId: "sh",
        originalStaffId: "away",
        reason: "leave_approved",
        status: "pending_approval",
      })
      .returning()
      .get();
    insertNotification(
      w.db,
      w.schema.notification,
      composeOpenShiftPosted({
        staffId: "cat",
        openShiftId: second.id,
        date: DATE,
        shiftLabel: "Night Shift",
        unit: "Med-Surg",
      }),
    );
    expect(await w.phone("cat")).toEqual(shows(POSTED, POSTED));
    await w.put(w.id, { action: "cancel" });
    expect(await w.phone("cat")).toEqual(shows(POSTED));
    await w.put(second.id, { action: "cancel" });
    expect(await w.phone("cat")).toEqual(shows());
  });

  it("a notice from before 1.31.0 (plain link) goes away too, and does not come back when the shift is posted again", async () => {
    const w = await postedByLeave();
    // Its text held the date as it is stored.
    const body = `Night Shift on ${DATE} (Med-Surg) needs coverage. Interested? Raise your hand from your schedule page.`;
    w.db.update(w.schema.notification).set({ href: "/my", body }).run();
    expect(await w.phone("cat")).toEqual(shows(POSTED));
    await w.put(w.id, { action: "cancel" });
    expect(await w.phone("cat")).toEqual(shows());

    w.db
      .insert(w.schema.openShift)
      .values({
        shiftId: "sh",
        originalStaffId: "away",
        reason: "leave_approved",
        status: "pending_approval",
        createdAt: "2099-01-01 00:00:00",
      })
      .run();
    expect(await w.phone("cat")).toEqual(shows());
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
    w.raiseHand("bea", posting.id);
    expect(await w.phone("cat")).toEqual(shows(POSTED));
    await w.put(posting.id, { action: "approve", selectedStaffId: "ann" });
    expect(w.titles()).toEqual([`ann: ${PICKED}`, `bea: ${FILLED}`]);
    expect(await w.phone("cat")).toEqual(shows());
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
