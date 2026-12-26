/**
 * The mark of a shift worked outside the nurse's home unit belongs to the nurse who
 * holds the shift, whichever way they came to it (1.41.5). Until then an open shift
 * filled and a nurse added in the shift window stored no mark, a swap left the mark
 * of the nurse who gave the shift away, and a callout read the home unit as typed.
 * Real routes, scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { OPTION_APPLIED } from "@/lib/schedules/replace-reasons";
import { everyRule } from "../helpers/every-rule";
import { day, fillWorld, WRITE_PATHS } from "../helpers/fill-world";
import { useSwapClock } from "../helpers/swap-flow";
import { request, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const AWAY = { isFloat: true, floatFromUnit: "ICU" };
const AT_HOME = { isFloat: false, floatFromUnit: null };

/** Everybody here may work in Med-Surg; the marks are for a Med-Surg shift. */
const NURSES = [
  ["an ICU nurse trained for Med-Surg", { homeUnit: "ICU" }, AWAY],
  ["the same, the unit typed in other case", { homeUnit: "icu " }, AWAY],
  ["a Med-Surg nurse", { homeUnit: "Med-Surg" }, AT_HOME],
  ["the same, typed in other case", { homeUnit: "med-surg" }, AT_HOME],
  ["a home unit that names no unit", { homeUnit: "Med Surg" }, AT_HOME],
  ["no home unit", { homeUnit: null, employmentType: "float" }, AT_HOME],
  ["agency", { homeUnit: null, employmentType: "agency" }, AT_HOME],
] as const;

async function world(nurse: (typeof NURSES)[number][1]) {
  const w = await fillWorld();
  w.person("out");
  w.person("nurse", { crossTrainedUnits: ["Med-Surg"], ...nurse });
  const markOf = (shiftId: string, staffId = "nurse") => {
    const row = w.db
      .select()
      .from(w.schema.assignment)
      .all()
      .find(
        (a) =>
          a.shiftId === shiftId &&
          a.staffId === staffId &&
          a.status === "assigned",
      )!;
    return { isFloat: row.isFloat, floatFromUnit: row.floatFromUnit };
  };
  const route = () => import("@/app/api/schedules/[id]/assignments/route");
  const add = async (shiftId: string, over = {}) => {
    const res = await (
      await route()
    ).POST(
      request("POST", "/api/schedules/ms/assignments", {
        staffId: "nurse",
        shiftId,
        reason: "Covering",
        ...over,
      }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  return { ...w, markOf, add, route };
}

describe.each(NURSES)("%s, put on a Med-Surg shift", (_, nurse, mark) => {
  it.each(WRITE_PATHS)("by %s", async (path) => {
    const w = await world(nurse);
    const left = w.put("out", day(3));
    const res = await w.fillBy(path, w.vacate(path, left), "nurse");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(w.markOf(w.assignmentRow(left).shiftId)).toEqual(mark);
  });

  it("in the shift window, whatever the request says of the mark", async () => {
    const w = await world(nurse);
    const shiftId = w.addShift(day(3));
    await w.add(shiftId, { isFloat: !mark.isFloat, floatFromUnit: "ER" });
    expect(w.markOf(shiftId)).toEqual(mark);
  });

  it("in the shift window again, after Remove kept the record", async () => {
    const w = await world(nurse);
    const id = w.put("nurse", day(3), "ms-day", {
      isFloat: !mark.isFloat,
      floatFromUnit: "ER",
    });
    const theirs = w.put("out", day(5));
    w.ask("old", [id, "nurse"], [theirs, "out"], "denied");
    const url = `/api/schedules/ms/assignments?assignmentId=${encodeURIComponent(id)}&reason=Low`;
    await (await w.route()).DELETE(request("DELETE", url));
    expect(w.assignmentRow(id).status).toBe("cancelled");
    await w.add(w.assignmentRow(id).shiftId);
    expect(w.assignmentRow(id)).toMatchObject({ status: "assigned", ...mark });
  });

  it("by writing the whole schedule (Generate, Apply)", async () => {
    const w = await world(nurse);
    const shiftId = w.addShift(day(3));
    const { replaceAssignments } =
      await import("@/lib/schedules/replace-assignments");
    replaceAssignments("ms", [{ shiftId, staffId: "nurse" }], OPTION_APPLIED);
    expect(w.markOf(shiftId)).toEqual(mark);
  });

  it("by a swap with a nurse whose mark is the other one", async () => {
    const w = await world(nurse);
    // Two Med-Surg shifts; "out" is at home there exactly when "nurse" is not.
    const other = mark.isFloat ? AT_HOME : AWAY;
    w.db
      .update(w.schema.staff)
      .set({
        homeUnit: mark.isFloat ? "Med-Surg" : "ICU",
        crossTrainedUnits: ["Med-Surg"],
      })
      .where(w.eq(w.schema.staff.id, "out"))
      .run();
    const gives = w.put("nurse", day(3), "ms-day", mark);
    const takes = w.put("out", day(5), "ms-day", other);
    w.ask("swap", [gives, "nurse"], [takes, "out"]);
    const res = await w.approve("swap");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(w.assignmentRow(takes)).toMatchObject({ staffId: "nurse", ...mark });
    expect(w.assignmentRow(gives)).toMatchObject({ staffId: "out", ...other });
  });
});

it("the mark is one fairness flag: no dollar and no broken rule moves with it", async () => {
  const w = await world({ homeUnit: "ICU" });
  everyRule(w);
  w.db.update(w.schema.staff).set({ hourlyRate: 40 }).run();
  const left = w.put("out", day(3));
  await w.fillBy("approve", w.vacate("approve", left), "nurse");
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const cost = await import("@/app/api/schedules/[id]/cost/route");
  const seen = async () => {
    const { hardViolations, softViolations } = evaluateSchedule("ms");
    const res = await cost.GET(request("GET", "/api/schedules/ms/cost"), {
      params: Promise.resolve({ id: "ms" }),
    });
    return {
      dollars: await res.json(),
      hard: hardViolations,
      away: softViolations.filter((v) => v.ruleId === "float-penalty").length,
      other: softViolations.filter((v) => v.ruleId !== "float-penalty"),
    };
  };
  const marked = await seen();
  expect(marked.away).toBe(1);
  expect(marked.dollars.total).toBeGreaterThan(0);
  w.db.update(w.schema.assignment).set(AT_HOME).run();
  expect(await seen()).toEqual({ ...marked, away: 0 });
});

it("a swap that takes up the record a replaced schedule left", async () => {
  const w = await world({ homeUnit: "ICU" });
  const { handOver, retireRecord } =
    await import("@/lib/schedules/replaced-record");
  const old = w.put("nurse", day(3));
  retireRecord(old);
  handOver(w.put("out", day(3)), "nurse");
  expect(w.assignmentRow(old)).toMatchObject({ status: "assigned", ...AWAY });
});

it("a swap between units: each nurse is at home, or away, where they now work", async () => {
  const w = await world({ homeUnit: "ICU" });
  w.db
    .update(w.schema.staff)
    .set({ crossTrainedUnits: ["ICU"] })
    .where(w.eq(w.schema.staff.id, "out"))
    .run();
  // Both work away from home; after the swap both are at home.
  const msShift = w.put("nurse", day(3), "ms-day", AWAY);
  const icuShift = w.put("out", day(5), "icu-day", {
    isFloat: true,
    floatFromUnit: "Med-Surg",
  });
  w.ask("swap", [msShift, "nurse"], [icuShift, "out"]);
  const res = await w.approve("swap");
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(w.assignmentRow(msShift)).toMatchObject({
    staffId: "out",
    ...AT_HOME,
  });
  expect(w.assignmentRow(icuShift)).toMatchObject({
    staffId: "nurse",
    ...AT_HOME,
  });
});
