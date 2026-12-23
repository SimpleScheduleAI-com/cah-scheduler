/**
 * Saving a per-diem nurse's dates (POST, PUT and DELETE /api/prn-availability),
 * through the real route handlers on a scratch database. The swap tests' small
 * hospital has no "PRN Import Template" schedule record, as a seeded or
 * hand-built database had none.
 */
import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { fillWorld } from "../helpers/fill-world";

useSwapDatabase();

const URL_ = "/api/prn-availability";
const MANAGER = { "x-user-role": "manager" };
const SIGN_IN_OFF = {};
const TUE = "2026-03-03";
const SAT = "2026-03-07";
const SUN = "2026-03-15";

type Status = typeof import("@/db/schema").assignment.$inferInsert.status;

async function world() {
  const w = await fillWorld();
  const { db, schema, eq } = w;
  w.person("pam", { employmentType: "per_diem" });
  w.person("pat", { employmentType: "per_diem" });
  const collection = await import("@/app/api/prn-availability/route");
  const one = await import("@/app/api/prn-availability/[id]/route");
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });
  return {
    ...w,
    collection,
    /** Puts a nurse on the day shift (`put` below is the route). */
    work: (staffId: string, date: string, status: Status = "assigned") =>
      w.put(staffId, date, "ms-day", { status }),
    post: async (body: unknown, headers: Record<string, string> = MANAGER) =>
      answer(await collection.POST(request("POST", URL_, body, headers))),
    put: async (
      id: string,
      body: unknown,
      headers: Record<string, string> = MANAGER,
    ) =>
      answer(
        await one.PUT(request("PUT", `${URL_}/${id}`, body, headers), ctx(id)),
      ),
    del: async (id: string, headers: Record<string, string> = MANAGER) =>
      answer(
        await one.DELETE(
          request("DELETE", `${URL_}/${id}`, undefined, headers),
          ctx(id),
        ),
      ),
    getOne: async (id: string, headers: Record<string, string> = MANAGER) =>
      answer(
        await one.GET(
          request("GET", `${URL_}/${id}`, undefined, headers),
          ctx(id),
        ),
      ),
    /** A row tied to another schedule than `offers` uses. */
    offersIn: (scheduleId: string, staffId: string, availableDates: string[]) =>
      db
        .insert(schema.prnAvailability)
        .values({ staffId, scheduleId, availableDates })
        .run(),
    rows: (staffId = "pam") =>
      db
        .select()
        .from(schema.prnAvailability)
        .where(eq(schema.prnAvailability.staffId, staffId))
        .all(),
    templates: () =>
      db
        .select()
        .from(schema.schedule)
        .where(eq(schema.schedule.id, PRN_TEMPLATE_SCHEDULE_ID))
        .all(),
    audits: () =>
      db
        .select()
        .from(schema.exceptionLog)
        .all()
        .filter((a) => a.entityType === "prn_availability"),
  };
}

describe("the first save on a database with no template record", () => {
  it.each([
    ["the nurse page", NURSE("pam")],
    ["the manager's dialog", MANAGER],
    ["the manager's dialog, sign-in off", SIGN_IN_OFF],
  ])("works from %s, and a second save reuses the record", async (_n, who) => {
    const w = await world();
    expect(w.templates()).toHaveLength(0);

    const first = await w.post(
      { staffId: "pam", availableDates: [SAT, TUE] },
      who,
    );
    expect(first.status).toBe(201);
    expect(w.templates()).toHaveLength(1);
    expect(w.templates()[0].status).toBe("archived");
    expect(w.rows()).toMatchObject([
      { scheduleId: PRN_TEMPLATE_SCHEDULE_ID, availableDates: [TUE, SAT] },
    ]);

    const second = await w.post({ staffId: "pam", availableDates: [SAT] }, who);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(w.templates()).toHaveLength(1);
    expect(w.rows()).toMatchObject([{ availableDates: [SAT] }]);
    expect(w.audits().map((a) => a.action)).toEqual(["created", "updated"]);
  });

  it("names who saved in the audit row", async () => {
    const w = await world();
    await w.post({ staffId: "pam", availableDates: [SAT] }, NURSE("pam"));
    await w.post({ staffId: "pam", availableDates: [TUE] });
    expect(w.audits().map((a) => a.performedBy)).toEqual([
      "pam Test",
      "nurse_manager",
    ]);
    expect(w.audits()[1].previousState).toMatchObject({
      availableDates: [SAT],
    });
    expect(w.audits()[1].newState).toMatchObject({ availableDates: [TUE] });
  });

  it("creates the template on a database with no unit yet", async () => {
    const { ensurePrnTemplateSchedule } =
      await import("@/lib/staffing/prn-template");
    const w = await world();
    w.db.delete(w.schema.schedule).run();
    w.db.delete(w.schema.unit).run();
    expect(ensurePrnTemplateSchedule(w.db)).toBe(PRN_TEMPLATE_SCHEDULE_ID);
    expect(ensurePrnTemplateSchedule(w.db)).toBe(PRN_TEMPLATE_SCHEDULE_ID);
    expect(w.templates()).toHaveLength(1);
  });
});

describe("the manager's note", () => {
  const NOTE = "Days only";
  async function noted() {
    const w = await world();
    const first = await w.post({
      staffId: "pam",
      availableDates: [SAT],
      notes: NOTE,
    });
    return { ...w, id: first.body.id as string };
  }

  it("stays when the nurse saves, whatever she sends", async () => {
    const w = await noted();
    for (const extra of [{}, { notes: "" }, { notes: null }, { notes: "x" }]) {
      const body = { staffId: "pam", availableDates: [TUE], ...extra };
      await w.post(body, NURSE("pam"));
      expect(w.rows()).toMatchObject([{ availableDates: [TUE], notes: NOTE }]);
      await w.put(w.id, body, NURSE("pam"));
      expect(w.rows()[0].notes).toBe(NOTE);
    }
  });

  it("stays when a manager's request has no note, by POST or PUT", async () => {
    const w = await noted();
    await w.post({ staffId: "pam", availableDates: [TUE] });
    expect(w.rows()[0].notes).toBe(NOTE);
    await w.put(w.id, { availableDates: [SAT] });
    expect(w.rows()[0].notes).toBe(NOTE);
  });

  it.each([[""], ["  "], [null]])(
    "a manager clears it with %j, and changes it with text",
    async (notes) => {
      const w = await noted();
      const save = (n: string | null) =>
        w.post({ staffId: "pam", availableDates: [SAT], notes: n });
      await save(" Nights only ");
      expect(w.rows()[0].notes).toBe("Nights only");
      await save(notes);
      expect(w.rows()[0].notes).toBeNull();
    },
  );

  it("is not lost when two rows become one", async () => {
    const w = await world();
    w.offers("pam", [TUE]);
    w.offersIn("icu", "pam", [SAT]);
    w.db
      .update(w.schema.prnAvailability)
      .set({ notes: NOTE })
      .where(w.eq(w.schema.prnAvailability.scheduleId, "icu"))
      .run();
    await w.post({ staffId: "pam", availableDates: [SAT] }, NURSE("pam"));
    expect(w.rows()).toMatchObject([{ availableDates: [SAT], notes: NOTE }]);
  });
});

describe("a row tied to a real schedule (databases seeded before)", () => {
  it("is replaced by the save, so a removed date does not come back", async () => {
    const w = await world();
    w.offers("pam", [TUE, SAT]);
    const { loadPrnDatesByStaff } = await import("@/lib/staffing/prn-dates");
    expect(loadPrnDatesByStaff().get("pam")).toEqual(new Set([TUE, SAT]));

    const res = await w.post({ staffId: "pam", availableDates: [SAT] });
    expect(res.status).toBe(200);
    expect(w.rows()).toMatchObject([
      { scheduleId: PRN_TEMPLATE_SCHEDULE_ID, availableDates: [SAT] },
    ]);
    expect(loadPrnDatesByStaff().get("pam")).toEqual(new Set([SAT]));
  });

  it("leaves one row when she had two, and touches nobody else's", async () => {
    const w = await world();
    w.offers("pam", [TUE]);
    w.offersIn("icu", "pam", [SAT]);
    w.offers("pat", [SUN]);
    await w.post({ staffId: "pam", availableDates: [SUN] });
    expect(w.rows()).toHaveLength(1);
    expect(w.rows()[0].availableDates).toEqual([SUN]);
    expect(w.rows("pat")).toMatchObject([{ availableDates: [SUN] }]);
  });

  it("a second row still counts when a scheduled date is dropped", async () => {
    const w = await world();
    w.offers("pam", [TUE]);
    w.offersIn("icu", "pam", [SAT]);
    w.work("pam", SAT);
    const res = await w.post({ staffId: "pam", availableDates: [TUE] });
    expect(res.status).toBe(409);
    expect(w.rows()).toHaveLength(2);
  });
});

/** Pam offered three dates in a row tied to a schedule. */
async function scheduled() {
  const w = await world();
  w.offers("pam", [TUE, SAT, SUN]);
  return { ...w, rowId: w.rows()[0].id };
}

describe("a date she is scheduled to work cannot be removed", () => {
  it.each(["POST", "PUT"])("%s: all or nothing, dates named", async (how) => {
    const w = await scheduled();
    w.work("pam", SAT);
    w.work("pam", SUN, "confirmed");
    const save = (availableDates: string[], who: Record<string, string>) =>
      how === "POST"
        ? w.post({ staffId: "pam", availableDates }, who)
        : w.put(w.rowId, { availableDates }, who);
    const before = w.rows();

    const own = await save([TUE, "2026-03-20"], NURSE("pam"));
    expect(own.status).toBe(409);
    expect(own.body).toEqual({
      error:
        "You are scheduled to work on Sat Mar 7 and Sun Mar 15. Ask your manager to take you off those shifts first.",
      scheduledDates: [SAT, SUN],
    });

    const byManager = await save([TUE, SAT], MANAGER);
    expect(byManager.status).toBe(409);
    expect(byManager.body.error).toBe(
      "pam Test is scheduled to work on Sun Mar 15. Take pam off that shift first.",
    );

    expect(w.rows()).toEqual(before);
    expect(w.templates()).toHaveLength(0);
    expect(w.audits()).toHaveLength(0);

    const fine = await save([SAT, SUN, "2026-03-20"], NURSE("pam"));
    expect(fine.status).toBe(200);
    expect(w.rows()[0].availableDates).toEqual([SAT, SUN, "2026-03-20"]);
    expect(w.audits()).toHaveLength(1);
  });

  it("counts a draft", async () => {
    const w = await scheduled();
    w.db.update(w.schema.schedule).set({ status: "draft" }).run();
    w.work("pam", SAT);
    expect(
      (await w.post({ staffId: "pam", availableDates: [TUE, SUN] })).status,
    ).toBe(409);
  });

  it("does not count an archived schedule", async () => {
    const w = await scheduled();
    w.db.update(w.schema.schedule).set({ status: "archived" }).run();
    w.work("pam", SAT);
    expect(
      (await w.post({ staffId: "pam", availableDates: [TUE] })).status,
    ).toBe(200);
  });

  it.each(["cancelled", "called_out", "swapped"] as const)(
    "does not count a %s shift, on save or delete",
    async (status) => {
      const w = await scheduled();
      w.work("pam", SAT, status);
      const res = await w.post({ staffId: "pam", availableDates: [TUE, SUN] });
      expect(res.status).toBe(200);
      await w.post({ staffId: "pam", availableDates: [SAT] });
      expect((await w.del(w.rowId)).status).toBe(200);
      expect(w.rows()).toHaveLength(0);
    },
  );

  it("does not count a colleague's shift, or a date she never offered", async () => {
    const w = await scheduled();
    w.work("pat", SAT);
    w.work("pam", "2026-03-10");
    expect(
      (await w.post({ staffId: "pam", availableDates: [TUE] })).status,
    ).toBe(200);
  });

  it("DELETE is refused with a working shift, and nothing is logged", async () => {
    const w = await scheduled();
    w.work("pam", SAT);
    const res = await w.del(w.rowId);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      "pam Test is scheduled to work on Sat Mar 7. Take pam off that shift first.",
    );
    expect(w.rows()).toHaveLength(1);
    expect(w.audits()).toHaveLength(0);
  });
});

describe("who may change what", () => {
  it("a nurse reaches only her own row", async () => {
    const w = await scheduled();
    const body = { availableDates: [TUE] };
    expect((await w.put(w.rowId, body, NURSE("pat"))).status).toBe(403);
    expect((await w.del(w.rowId, NURSE("pat"))).status).toBe(403);
    expect((await w.getOne(w.rowId, NURSE("pat"))).status).toBe(403);
    expect((await w.put(w.rowId, body, NURSE())).status).toBe(403);
    expect((await w.del(w.rowId, NURSE())).status).toBe(403);
    expect((await w.getOne(w.rowId, NURSE())).status).toBe(403);
    expect(w.rows()[0].availableDates).toEqual([TUE, SAT, SUN]);
    expect(w.audits()).toHaveLength(0);

    expect((await w.getOne(w.rowId, NURSE("pam"))).status).toBe(200);
    expect((await w.put(w.rowId, body, NURSE("pam"))).status).toBe(200);
    expect((await w.put(w.rowId, body, MANAGER)).status).toBe(200);
    expect((await w.put(w.rowId, body, SIGN_IN_OFF)).status).toBe(200);
  });

  it("a nurse who names a colleague in the body saves her own dates", async () => {
    const w = await world();
    await w.post({ staffId: "pat", availableDates: [SAT] }, NURSE("pam"));
    expect(w.rows("pat")).toHaveLength(0);
    expect(w.rows("pam")).toHaveLength(1);
  });

  it("unknown ids are 404", async () => {
    const w = await world();
    const body = { availableDates: [SAT] };
    expect((await w.post({ staffId: "nobody", ...body })).status).toBe(404);
    expect((await w.put("nothing", body)).status).toBe(404);
    expect((await w.del("nothing")).status).toBe(404);
    expect((await w.getOne("nothing")).status).toBe(404);
  });

  it("only an active per-diem nurse has availability", async () => {
    const w = await world();
    w.person("full");
    w.person("gone", { employmentType: "per_diem", isActive: false });
    w.offers("full", [SAT]);
    const body = { availableDates: [TUE] };
    for (const staffId of ["full", "gone"]) {
      const res = await w.post({ staffId, ...body });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain(`${staffId} Test`);
    }
    expect((await w.put(w.rows("full")[0].id, body)).status).toBe(400);
    expect(w.rows("full")[0].availableDates).toEqual([SAT]);
    expect(w.rows("gone")).toHaveLength(0);
    expect(w.templates()).toHaveLength(0);
  });
});

describe("bad input", () => {
  it.each([
    ["no list", undefined],
    ["not a list", "2026-03-07"],
    ["not a date", ["soon"]],
    ["another format", ["3/7/2026"]],
    ["a day that does not exist", ["2026-02-30"]],
    ["not text", [20260307]],
    ["the same date twice", [SAT, SAT]],
  ])("%s is 400 and saves nothing", async (_n, availableDates) => {
    const w = await scheduled();
    const before = w.rows();
    for (const res of [
      await w.post({ staffId: "pam", availableDates }),
      await w.put(w.rowId, { availableDates }),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/^["A-Z].*\.$/);
    }
    expect(w.rows()).toEqual(before);
    expect(w.audits()).toHaveLength(0);
  });

  it("a body that is not JSON, or no staff member, is 400", async () => {
    const w = await world();
    const broken = new Request(`http://localhost${URL_}`, {
      method: "POST",
      body: "{",
    });
    expect((await w.collection.POST(broken)).status).toBe(400);
    expect((await w.post(null)).status).toBe(400);
    expect((await w.post({ availableDates: [SAT] })).status).toBe(400);
  });
});

describe("the import and the template record", () => {
  it("creates one record, again after a second import, and a save reuses it", async () => {
    const w = await world();
    const workbook = XLSX.utils.book_new();
    for (const [name, rows] of [
      [
        "Units",
        [
          ["Name", "Min Staff Day", "Min Staff Night"],
          ["Med-Surg", 3, 2],
        ],
      ],
      [
        "Staff",
        [
          [
            "First Name",
            "Last Name",
            "Role",
            "Employment Type",
            "Home Unit",
            "PRN Available Days",
          ],
          ["Ana", "Reyes", "RN", "per_diem", "Med-Surg", "Saturday"],
          ["Bo", "Lane", "RN", "per_diem", "Med-Surg", ""],
        ],
      ],
    ] as const) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet(rows as unknown as unknown[][]),
        name,
      );
    }
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
    const { POST: importPOST } = await import("@/app/api/import/route");
    for (let i = 0; i < 2; i++) {
      const form = new FormData();
      form.append("file", new File([bytes], "data.xlsx"));
      const res = await importPOST(
        new Request("http://localhost/api/import", {
          method: "POST",
          body: form,
        }),
      );
      expect(res.status).toBe(200);
      expect(w.templates()).toMatchObject([{ unit: "Med-Surg" }]);
    }
    const people = w.db.select().from(w.schema.staff).all();
    const ana = people.find((p) => p.firstName === "Ana")!.id;
    const bo = people.find((p) => p.firstName === "Bo")!.id;
    expect(w.rows(ana)).toHaveLength(1);
    expect(w.rows(bo)).toHaveLength(0);

    await w.post({ staffId: bo, availableDates: [SAT] });
    expect(w.templates()).toHaveLength(1);
    expect(w.rows(bo)[0].scheduleId).toBe(PRN_TEMPLATE_SCHEDULE_ID);
  });
});

describe("the seed", () => {
  it("ties every availability row to the template record", async () => {
    const w = await world();
    const { seedDatabase } = await import("@/db/seed-core");
    const { sqlite } = await import("@/db");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await seedDatabase(sqlite, w.db);
    log.mockRestore();
    const rows = w.db.select().from(w.schema.prnAvailability).all();
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.scheduleId))).toEqual(
      new Set([PRN_TEMPLATE_SCHEDULE_ID]),
    );
    expect(w.templates()).toMatchObject([{ status: "archived", unit: "ICU" }]);

    const { loadPrnDatesByStaff } = await import("@/lib/staffing/prn-dates");
    const offered = loadPrnDatesByStaff();
    for (const r of rows)
      expect(offered.get(r.staffId)).toEqual(new Set(r.availableDates));
  });
});
