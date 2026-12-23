/**
 * A vacancy is filled once and a callout is logged once, and each happens
 * completely or not at all. Before 1.32.2 a filled callout or open shift took a
 * second nurse (both stayed on the shift), the same shift could be called out
 * twice, and a failed insert was swallowed so a callout read "filled" with
 * nobody added.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function world() {
  const w = await fillWorld();
  for (const id of ["out", "out2", "ann", "bea"]) w.person(id);
  return w;
}

describe.each(WRITE_PATHS)("one replacement per vacancy: %s", (path) => {
  it("a second fill is refused with who filled it, and changes nothing", async () => {
    const w = await world();
    const place = w.put("out", day(4));
    const { shiftId } = w.assignmentRow(place);
    const id = w.vacate(path, place);
    expect((await w.fillBy(path, id, "ann")).status).toBe(200);
    expect(w.onShift(shiftId)).toEqual(["ann"]);
    const before = w.snapshot();
    const second = await w.fillBy(
      path === "raised hand" ? "approve" : path,
      id,
      "bea",
    );
    expect(second.status).toBe(409);
    expect(second.body.error).toBe(
      `This ${path === "callout" ? "callout" : "open shift"} was already filled by ann Test.`,
    );
    expect(w.snapshot()).toEqual(before);
    // The record and the shift name the same nurse, with one audit row.
    const filledBy =
      path === "callout"
        ? before.callouts[0].replacementStaffId
        : before.openShifts[0].filledByStaffId;
    expect(filledBy).toBe("ann");
    expect(before.audit.filter((a) => /_filled$/.test(a.action))).toHaveLength(
      1,
    );
  });

  it("two requests at the same moment leave one replacement", async () => {
    const w = await world();
    const place = w.put("out", day(4));
    const id = w.vacate(path, place);
    const p = path === "raised hand" ? "approve" : path;
    const answers = await Promise.all([
      w.fillBy(p, id, "ann"),
      w.fillBy(p, id, "bea"),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(w.onShift(w.assignmentRow(place).shiftId)).toHaveLength(1);
  });

  it("when the replacement cannot be written, nothing is", async () => {
    const w = await world();
    const place = w.put("out", day(4));
    const id = w.vacate(path, place);
    w.db.run(
      "CREATE TRIGGER no_insert BEFORE INSERT ON assignment BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const before = w.snapshot();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.fillBy(
      path === "raised hand" ? "approve" : path,
      id,
      "ann",
    );
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/nothing was changed/i);
    expect(w.snapshot()).toEqual(before);
  });

  it("the overtime marks follow in every schedule she works that week", async () => {
    const w = await world();
    w.person("cat", { crossTrainedUnits: ["ICU"] });
    // 36 hours, the last shift in the ICU's schedule: the Monday fill makes
    // that ICU shift the one that crosses 40.
    w.put("cat", day(3));
    w.put("cat", day(5));
    const icu = w.put("cat", day(7), "icu-day");
    // The nurse who left was at 48 hours, marked on her ICU shift.
    w.db
      .update(w.schema.staff)
      .set({ crossTrainedUnits: ["ICU"] })
      .where(w.eq(w.schema.staff.id, "out"))
      .run();
    const place = w.put("out", day(2));
    w.put("out", day(4));
    w.put("out", day(5));
    const outIcu = w.put("out", day(8), "icu-day", { isOvertime: true });
    const id = w.vacate(path, place);
    expect((await w.fillBy(path, id, "cat")).status).toBe(200);
    expect(w.assignmentRow(icu).isOvertime).toBe(true);
    expect(w.assignmentRow(outIcu).isOvertime).toBe(false);
  });
});

describe("the nurse who left", () => {
  // Browser test 2026-12-22: his shift was cancelled by approved leave; filling
  // the open shift turned it into "called out" on his page.
  it.each(
    WRITE_PATHS.flatMap((path) =>
      (["cancelled", "swapped", "called_out"] as const).map(
        (status) => [path, status] as const,
      ),
    ),
  )("%s: her row stays %s", async (path, status) => {
    const w = await world();
    const place = w.put("out", day(4));
    const id = w.vacate(path, place);
    w.db
      .update(w.schema.assignment)
      .set({ status })
      .where(w.eq(w.schema.assignment.id, place))
      .run();
    expect((await w.fillBy(path, id, "ann")).status).toBe(200);
    expect(w.assignmentRow(place).status).toBe(status);
  });
});

describe("closed vacancies", () => {
  it("a callout approved to run short, and a cancelled open shift, take nobody", async () => {
    const w = await world();
    const c = w.calloutRow(w.put("out", day(4)));
    expect(
      (
        await w.putCallout(c, {
          status: "unfilled_approved",
          closeReason: "Ran short",
        })
      ).status,
    ).toBe(200);
    expect((await w.fillBy("callout", c, "ann")).status).toBe(409);
    const o = w.openShiftRow(w.put("out2", day(5)));
    expect((await w.putOpenShift(o, { action: "cancel" })).status).toBe(200);
    expect((await w.fillBy("approve", o, "ann")).status).toBe(409);
    expect(w.snapshot().assignments.some((a) => a.staffId === "ann")).toBe(
      false,
    );
  });

  it("a callout is never marked filled without a replacement", async () => {
    const w = await world();
    const c = w.calloutRow(w.put("out", day(4)));
    for (const body of [{}, { status: "filled" }]) {
      const before = w.snapshot();
      expect((await w.putCallout(c, body)).status).toBe(400);
      expect(w.snapshot()).toEqual(before);
    }
  });

  it("a filled open shift cannot be cancelled or reopened", async () => {
    const w = await world();
    const o = w.openShiftRow(w.put("out", day(4)));
    expect((await w.fillBy("approve", o, "ann")).status).toBe(200);
    const before = w.snapshot();
    expect((await w.putOpenShift(o, { action: "cancel" })).status).toBe(409);
    expect(
      (await w.putOpenShift(o, { status: "pending_approval" })).status,
    ).toBe(409);
    expect(w.snapshot()).toEqual(before);
  });
});

describe("logging a callout", () => {
  it("the same shift cannot be called out twice", async () => {
    const w = await world();
    const a = w.put("out", day(4));
    expect((await w.logCallout(a)).status).toBe(201);
    const before = w.snapshot();
    const again = await w.logCallout(a);
    expect(again.status).toBe(409);
    expect(again.body.error).toContain("out Test");
    expect(w.snapshot()).toEqual(before);
  });

  it.each(["called_out", "cancelled", "swapped"] as const)(
    "a %s shift cannot be called out",
    async (status) => {
      const w = await world();
      const a = w.put("out", day(4), "ms-day", { status });
      const before = w.snapshot();
      expect((await w.logCallout(a)).status).toBe(409);
      expect(w.snapshot()).toEqual(before);
    },
  );

  it("two nurses calling out of one shift are two callouts, filled separately", async () => {
    const w = await world();
    const a = w.put("out", day(4));
    const b = w.put("out2", day(4));
    const first = await w.logCallout(a);
    const second = await w.logCallout(b);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(
      (await w.fillBy("callout", first.body.callout.id, "ann")).status,
    ).toBe(200);
    expect(
      (await w.fillBy("callout", second.body.callout.id, "bea")).status,
    ).toBe(200);
    expect(w.onShift(w.assignmentRow(a).shiftId)).toEqual(["ann", "bea"]);
  });

  it("re-marks her week in her other unit's schedule", async () => {
    const w = await world();
    w.person("cat", { crossTrainedUnits: ["ICU"] });
    const mon = w.put("cat", day(2));
    w.put("cat", day(3));
    w.put("cat", day(5));
    const icu = w.put("cat", day(7), "icu-day", { isOvertime: true });
    expect((await w.logCallout(mon)).status).toBe(201);
    expect(w.assignmentRow(icu).isOvertime).toBe(false);
  });

  it("if the callout cannot be saved the nurse stays on the shift", async () => {
    const w = await world();
    const a = w.put("out", day(4));
    w.db.run(
      "CREATE TRIGGER no_callout BEFORE INSERT ON callout BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const before = w.snapshot();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await w.logCallout(a)).status).toBe(500);
    spy.mockRestore();
    expect(w.snapshot()).toEqual(before);
  });
});

describe("creating an open shift by request", () => {
  const body = (assignmentId: string, shiftId: string) => ({
    shiftId,
    originalStaffId: "out",
    originalAssignmentId: assignmentId,
    reason: "other",
  });

  it("is refused while the nurse is still working the shift, and when the vacancy is already open", async () => {
    const w = await world();
    const a = w.put("out", day(4));
    const { shiftId } = w.assignmentRow(a);
    const before = w.snapshot();
    expect((await w.createOpenShift(body(a, shiftId))).status).toBe(409);
    expect(w.snapshot()).toEqual(before);
    w.openShiftRow(a);
    expect((await w.createOpenShift(body(a, shiftId))).status).toBe(409);
  });

  it("works for a place she has already left", async () => {
    const w = await world();
    const a = w.put("out", day(4), "ms-day", { status: "cancelled" });
    const { shiftId } = w.assignmentRow(a);
    expect((await w.createOpenShift(body(a, shiftId))).status).toBe(201);
  });
});

describe("adding and removing by hand", () => {
  it("re-marks her week in her other unit's schedule", async () => {
    const w = await world();
    w.person("cat", { crossTrainedUnits: ["ICU"] });
    w.put("cat", day(3));
    w.put("cat", day(5));
    const icu = w.put("cat", day(7), "icu-day");
    const shiftId = w.addShift(day(2));
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const added = await route.POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ shiftId, staffId: "cat", reason: "test" }),
      }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    expect(added.status).toBe(201);
    expect(w.assignmentRow(icu).isOvertime).toBe(true);
    const { id } = await added.json();
    const removed = await route.DELETE(
      new Request(`http://localhost/x?assignmentId=${id}&reason=test`, {
        method: "DELETE",
      }),
    );
    expect(removed.status).toBe(200);
    expect(w.assignmentRow(icu).isOvertime).toBe(false);
  });
});

describe("the change log says where she came from and whether it is overtime", () => {
  const lines = (w: Awaited<ReturnType<typeof world>>) =>
    w
      .snapshot()
      .audit.filter((a) => /_filled$/.test(a.action))
      .map((a) => a.description);

  it.each([
    [2, "no overtime"],
    [3, "8 hours of overtime that week"],
  ] as const)(
    "a regular nurse with %i shifts that week takes a 12-hour extra shift: %s",
    async (shifts, words) => {
      const w = await world();
      const dates = [2, 3, 4].slice(0, shifts);
      for (const d of dates) w.put("ann", day(d));
      const c = w.calloutRow(w.put("out", day(7)));
      expect((await w.fillBy("callout", c, "ann")).status).toBe(200);
      expect(lines(w)).toEqual([
        `Callout filled: ann Test assigned as an extra shift (${words})`,
      ]);

      for (const d of dates) w.put("bea", day(d));
      const o = w.openShiftRow(w.put("out2", day(7)));
      const res = await w.putOpenShift(o, {
        action: "approve",
        selectedStaffId: "bea",
        source: "overtime",
      });
      expect(res.status).toBe(200);
      expect(lines(w)[1]).toBe(
        `Coverage approved: bea Test assigned as an extra shift (${words})`,
      );
    },
  );

  // Browser test 2026-12-22: 36 hours that week, the last shift on Sunday. The
  // fill on Friday made it 48, but the overtime MARK went to her Sunday, and the
  // log said "no overtime".
  it("counts the hours the fill adds to her week, also when the mark is on a later shift", async () => {
    const w = await world();
    for (const who of ["ann", "bea"])
      for (const d of [2, 3, 8]) w.put(who, day(d));
    const c = w.calloutRow(w.put("out", day(6)));
    expect((await w.fillBy("callout", c, "ann")).status).toBe(200);
    const o = w.openShiftRow(w.put("out2", day(6)));
    expect((await w.fillBy("legacy fill", o, "bea")).status).toBe(200);
    expect(w.assignmentRow(`ann|ms-day|${day(8)}`).isOvertime).toBe(true);
    for (const line of lines(w))
      expect(line).toContain("(8 hours of overtime that week)");
  });

  it("says only what the fill adds when she was in overtime already", async () => {
    const w = await world();
    for (const d of [2, 3, 4, 5]) w.put("ann", day(d));
    const c = w.calloutRow(w.put("out", day(7)));
    expect((await w.fillBy("callout", c, "ann")).status).toBe(200);
    expect(lines(w)[0]).toContain("(12 hours of overtime that week)");
  });

  it("names each group in plain words and says nothing about an unknown one", async () => {
    const { assignedText } = await import("@/lib/coverage/fill-text");
    expect(assignedText("A B", "float", 0)).toBe(
      "A B assigned from the float pool (no overtime)",
    );
    expect(assignedText("A B", "per_diem", 0)).toBe(
      "A B assigned as a PRN nurse (no overtime)",
    );
    expect(assignedText("A B", "agency", 1)).toBe(
      "A B assigned as an agency nurse (1 hour of overtime that week)",
    );
    for (const unknown of ["manual", undefined])
      expect(assignedText("A B", unknown, 0)).toBe(
        "A B assigned (no overtime)",
      );
  });
});
