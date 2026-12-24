/**
 * Only the real schedule counts (founder, 2026-12-23): a first January draft
 * was archived and a second one made. A shift she has only in the first one
 * no longer refuses her, anywhere; the same shift in the real schedule does,
 * and the reason names that schedule. Real routes, scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

/** Med-Surg "ms" is the second draft; "ms-first" was made before it for the same dates. */
async function twoDrafts(first: "archived" | "draft") {
  const w = await fillWorld();
  w.db
    .update(w.schema.schedule)
    .set({ status: "draft", createdAt: "2026-02-10 08:00:00" })
    .where(w.eq(w.schema.schedule.id, "ms"))
    .run();
  w.db
    .insert(w.schema.schedule)
    .values({
      id: "ms-first",
      name: "March, first try",
      unit: "Med-Surg",
      startDate: "2026-03-02",
      endDate: "2026-03-29",
      status: first,
      createdAt: "2026-02-01 08:00:00",
    })
    .run();
  w.person("out");
  w.person("ann");
  // Somebody works in the second draft also once "out" has left her place: an
  // empty draft gives way to the older one with somebody in it, and then nobody
  // is put on it (1.37.3). Without an older one it would stay the real one.
  w.person("cyd");
  w.put("cyd", day(20));
  return w;
}
const inFirst = { scheduleId: "ms-first" };

describe.each(["archived", "draft"] as const)(
  "a first draft, now %s, and a second one for the same dates",
  (status) => {
    it.each(WRITE_PATHS)(
      "Monday night only in the first: offered for Monday night and saved (%s)",
      async (path) => {
        const w = await twoDrafts(status);
        w.put("ann", day(9), "ms-night", inFirst);
        const place = w.put("out", day(9), "ms-night");
        const { shiftId } = w.assignmentRow(place);
        expect(await w.openShiftList(shiftId, "out")).toContain("ann");
        const listed = (await w.calloutList(shiftId, "out")).find(
          (c) => c.staffId === "ann",
        );
        expect(listed).toMatchObject({ isEligible: true, isAvailable: true });
        expect(listed!.consecutiveDaysBeforeShift).toBe(0);
        const res = await w.fillBy(path, w.vacate(path, place), "ann");
        expect(res.status).toBe(200);
        expect(w.onShift(shiftId)).toContain("ann");
      },
    );

    it("a later schedule reads her last week once, from the second draft", async () => {
      const w = await twoDrafts(status);
      w.db
        .insert(w.schema.schedule)
        .values({
          id: "april",
          name: "April",
          unit: "Med-Surg",
          startDate: "2026-03-30",
          endDate: "2026-04-26",
          status: "draft",
        })
        .run();
      for (const d of [25, 26, 27]) w.put("ann", day(d), "ms-night", inFirst);
      w.put("ann", day(28), "ms-day");
      const { buildContext } = await import("@/lib/engine/rule-engine");
      const rows = buildContext("april").priorAssignments ?? [];
      expect(rows.map((r) => [r.date, r.scheduleName])).toEqual([
        [day(28), "ms"],
      ]);
      const { overtimeHoursInWeek } =
        await import("@/lib/staffing/overtime-flag");
      expect(overtimeHoursInWeek("ann", day(28), "ms")).toBe(0);
    });
  },
);

describe("the same shift in a schedule that is real", () => {
  it("a float nurse's other unit counts in full: rest, hours and days in a row, each naming that schedule", async () => {
    const w = await twoDrafts("archived");
    for (const id of ["night", "five"])
      w.person(id, { crossTrainedUnits: ["ICU"] });
    w.put("night", day(8), "icu-day");
    w.put("night", day(10), "icu-day");
    for (const d of [4, 5, 6, 7, 8]) w.put("five", day(d), "icu-day");
    const place = w.put("out", day(9), "ms-night");
    const refused = async (id: string) =>
      (
        await w.putCallout(w.calloutRow(place), {
          replacementStaffId: id,
          replacementSource: "float",
          status: "filled",
        })
      ).body.error as string;
    expect(await refused("night")).toContain(
      'rest after this shift (10 needed), before ICU Day Shift on Tue, Mar 10, in "icu"',
    );
    const five = await refused("five");
    expect(five).toContain(
      "more than 5 days in a row, counting ICU Day Shift on Wed, Mar 4",
    );
    expect(five).toContain('Sun, Mar 8, in "icu"');
  });

  it("the manager's staff view shows only real work", async () => {
    const w = await twoDrafts("archived");
    w.put("ann", day(9), "ms-night", inFirst);
    w.put("ann", day(12), "ms-day");
    const route = await import("@/app/api/staff/[id]/schedule/route");
    const res = await route.GET(
      new Request(
        "http://localhost/api/staff/ann/schedule?startDate=2026-03-02&endDate=2026-03-29",
      ),
      { params: Promise.resolve({ id: "ann" }) },
    );
    const { days } = (await res.json()) as {
      days: { date: string; shifts: unknown[] }[];
    };
    expect(days.filter((d) => d.shifts.length > 0).map((d) => d.date)).toEqual([
      day(12),
    ]);
  });

  it("the schedule list says which draft is not counted, and why", async () => {
    const w = await twoDrafts("draft");
    w.put("ann", day(9), "ms-night", inFirst);
    w.put("ann", day(12), "ms-day");
    const route = await import("@/app/api/schedules/route");
    const list = (await (await route.GET()).json()) as {
      id: string;
      notCounted: string | null;
    }[];
    const line = (id: string) => list.find((s) => s.id === id)!.notCounted;
    expect(line("ms-first")).toBe(
      "Not counted for cover or history: a newer draft covers these dates.",
    );
    expect(line("ms")).toBeNull();
    expect(line("icu")).toBeNull(); // posted, though nobody works in it
  });

  it("Analytics counts her weekends in real schedules only (1.34.2)", async () => {
    const w = await twoDrafts("archived");
    w.put("ann", day(7), "ms-day");
    w.put("ann", day(28), "icu-day"); // the other unit's posted schedule: real
    for (const d of [14, 21, 28]) w.put("ann", day(d), "ms-night", inFirst);
    const route = await import("@/app/api/analytics/route");
    const res = await route.GET(
      new Request("http://localhost/api/analytics?scheduleId=ms"),
    );
    const { weekendDistribution } = (await res.json()) as {
      weekendDistribution: { label: string; value: number }[];
    };
    expect(weekendDistribution.map((r) => [r.label, r.value])).toEqual([
      ["a. Test", 2],
    ]);
  });

  it("the manager's swap form lists only her real shifts (1.34.2)", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-03-01T18:00:00Z"),
    });
    try {
      const w = await twoDrafts("archived");
      w.put("ann", day(9), "ms-night", inFirst);
      w.put("ann", day(12), "ms-day");
      const route = await import("@/app/api/assignments/route");
      const res = await route.GET(
        new Request("http://localhost/api/assignments?staffId=ann"),
      );
      const rows = (await res.json()) as { date: string }[];
      expect(rows.map((r) => r.date)).toEqual([day(12)]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a per-diem nurse can take back a date she works only in a replaced draft (1.34.2)", async () => {
    const w = await twoDrafts("draft");
    w.person("pam", { employmentType: "per_diem" });
    w.offers("pam", [day(9), day(12)]);
    w.put("pam", day(9), "ms-night", inFirst);
    w.put("pam", day(12), "ms-day");
    const { deleteAvailability } = await import("@/lib/staffing/prn-save");
    const { id } = w.db.select().from(w.schema.prnAvailability).get()!;
    expect(() => deleteAvailability(id, null)).toThrow(
      "pam Test is scheduled to work on Thu Mar 12. ",
    );
  });
});

describe("adding a nurse by hand (1.34.2)", () => {
  const add = async (shiftId: string, staffId: string) => {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.POST(
      new Request("http://localhost/api/schedules/ms/assignments", {
        method: "POST",
        body: JSON.stringify({ shiftId, staffId }),
      }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    return { status: res.status, body: await res.json() };
  };
  const unavailable = async (shiftId: string, staffId: string) => {
    const route = await import("@/app/api/shifts/[id]/eligible-staff/route");
    const res = await route.GET(
      new Request(
        `http://localhost/api/shifts/${shiftId}/eligible-staff?scheduleId=ms`,
      ),
      { params: Promise.resolve({ id: shiftId }) },
    );
    const list = (await res.json()) as {
      id: string;
      eligible: boolean;
      ineligibleReasons: string[];
    }[];
    return list.find((s) => s.id === staffId)!;
  };

  it("a nurse at work in another unit's real schedule at that time is refused, with the window's reason, and nothing is saved", async () => {
    const w = await twoDrafts("archived");
    w.person("flo", { crossTrainedUnits: ["ICU"] });
    w.put("flo", day(9), "icu-day");
    const shiftId = w.addShift(day(9), "ms-day");
    const shown = await unavailable(shiftId, "flo");
    expect(shown.eligible).toBe(false);
    const before = w.snapshot();
    const res = await add(shiftId, "flo");
    expect(res.status).toBe(422);
    expect(res.body.error).toBe(
      `flo Test cannot be added to this shift: ${shown.ineligibleReasons.join("; ")}.`,
    );
    expect(res.body.error).toContain(
      'already working ICU Day Shift on Mon, Mar 9, in "icu"',
    );
    expect(w.snapshot()).toEqual(before);
  });

  it("a shift she has only in an archived draft does not stop it", async () => {
    const w = await twoDrafts("archived");
    w.put("ann", day(9), "ms-day", inFirst);
    const shiftId = w.addShift(day(9), "ms-day");
    expect((await unavailable(shiftId, "ann")).eligible).toBe(true);
    expect((await add(shiftId, "ann")).status).toBe(201);
    expect(w.onShift(shiftId)).toEqual(["ann"]);
  });
});
