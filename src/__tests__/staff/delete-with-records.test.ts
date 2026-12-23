/**
 * Deleting a staff member the app still has records of (founder's list, item
 * 129f) is refused in plain words; before, only the database stopped it.
 */
import { describe, it, expect, vi } from "vitest";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function world() {
  const w = await swapWorld();
  w.person("ann");
  const remove = async (id: string) => {
    const route = await import("@/app/api/staff/[id]/route");
    const res = await route.DELETE(request("DELETE", `/api/staff/${id}`), {
      params: Promise.resolve({ id }),
    });
    return { status: res.status, body: await res.json() };
  };
  const all = () => ({
    ...w.everything(),
    staff: w.db.select().from(w.schema.staff).all(),
    leave: w.db.select().from(w.schema.staffLeave).all(),
  });
  return { ...w, remove, all };
}

const HOW =
  "Mark ann Test inactive instead: choose Edit on the Staff page and untick Active.";

describe("DELETE /api/staff/[id]", () => {
  it("names what the person still has, and changes nothing", async () => {
    const w = await world();
    const a = w.give("ann", "2026-03-02");
    w.give("ann", "2026-03-03", { status: "cancelled" });
    w.ask("s", [a, "ann"]);
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "ann",
        leaveType: "vacation",
        startDate: "2026-04-01",
        endDate: "2026-04-02",
      })
      .run();
    const before = w.all();
    const res = await w.remove("ann");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      `ann Test cannot be deleted: the app still has 2 shifts, 1 leave request and 1 swap request for this person. ${HOW}`,
    );
    expect(w.all()).toEqual(before);
  });

  it("one record is enough, also one the database would delete with the person", async () => {
    const w = await world();
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "ann",
        leaveType: "sick",
        startDate: "2026-04-01",
        endDate: "2026-04-01",
      })
      .run();
    expect((await w.remove("ann")).body.error).toContain(
      "still has 1 leave request for",
    );
    w.person("bea");
    w.db
      .insert(w.schema.staffHolidayAssignment)
      .values({ staffId: "bea", holidayName: "Christmas", year: 2025 })
      .run();
    w.db
      .insert(w.schema.prnAvailability)
      .values({ staffId: "bea", scheduleId: "ms", availableDates: [] })
      .run();
    expect((await w.remove("bea")).body.error).toContain(
      "still has 1 holiday worked and 1 PRN availability list for",
    );
  });

  it("deletes a person with no records", async () => {
    const w = await world();
    expect((await w.remove("ann")).status).toBe(200);
    expect(w.all().staff).toEqual([]);
  });
});
