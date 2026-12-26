/**
 * The number on the Open Shifts page and what it leaves out (1.41.7). It counts
 * open shift requests, so a callout, and a place nobody was asked to fill, are
 * said beside it, and they are the ones the To do list has.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OpenShiftsPage from "@/app/open-shifts/page";
import type { NotListed } from "@/lib/coverage/not-listed";
import { mount, textOf } from "../helpers/page-harness";
import { swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 30_000 });
useSwapDatabase();
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-03-03T18:00:00Z"),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function world() {
  const w = await swapWorld();
  for (const id of ["ann", "bea"]) w.person(id);
  w.person("lead", { icuCompetencyLevel: 5, isChargeNurseQualified: true });
  const off = (date: string, status: "called_out" | "cancelled", over = {}) =>
    w.give("ann", date, { status, ...over });
  const callout = (id: string, date: string) =>
    w.db
      .insert(w.schema.callout)
      .values({
        id,
        assignmentId: `ann-${date}`,
        staffId: "ann",
        shiftId: `ms-${date}`,
        reason: "sick",
      })
      .run();
  const request = (id: string, shiftId: string, assignmentId: string) =>
    w.db
      .insert(w.schema.openShift)
      .values({
        id,
        shiftId,
        originalStaffId: "ann",
        originalAssignmentId: assignmentId,
        reason: "leave_approved",
      })
      .run();
  const load = async () =>
    (await import("@/app/api/open-shifts/not-listed/route"))
      .GET()
      .then((r) => r.json() as Promise<NotListed>);
  const queue = async () =>
    (await import("@/lib/queue/manager-queue")).loadManagerQueue();
  return { ...w, off, callout, request, load, queue };
}

describe("what the number leaves out", () => {
  it("nothing missing: nothing is said", async () => {
    const w = await world();
    w.give("lead", "2026-03-05", { isChargeNurse: true });
    expect(await w.load()).toEqual({ publishedShifts: 0, drafts: [] });
  });

  it("published: a callout and an open place, not the shift that has a request, nor one that is over", async () => {
    const w = await world();
    w.give("lead", "2026-03-05", { isChargeNurse: true });
    w.off("2026-03-06", "called_out");
    w.callout("c", "2026-03-06");
    w.off("2026-03-07", "cancelled"); // nobody was asked
    const left = w.off("2026-03-08", "cancelled");
    w.request("o", "ms-2026-03-08", left);
    w.off("2026-03-02", "cancelled"); // over
    expect(await w.load()).toEqual({ publishedShifts: 2, drafts: [] });

    // The same shifts, and the same requests, as on the To do page.
    const { toDo } = await w.queue();
    const places = toDo.filter(
      (l) =>
        l.kind === "callout" ||
        (l.kind === "gap" && l.gaps.some((g) => g.includes("open"))),
    );
    expect(new Set(places.map((l) => l.shiftId)).size).toBe(2);
    const { queueCounts } = await import("@/lib/queue/manager-queue");
    expect(queueCounts(await w.queue()).openShifts).toBe(1);
  });

  it("a callout on a shift that still has enough people is one too", async () => {
    const w = await world();
    w.give("lead", "2026-03-06", { isChargeNurse: true });
    w.off("2026-03-06", "called_out");
    w.callout("c", "2026-03-06");
    expect((await w.load()).publishedShifts).toBe(1);
  });

  it("a draft is named, also one of later dates; one that a published schedule replaces is not", async () => {
    const w = await world();
    const draft = (id: string, startDate: string, endDate: string) =>
      w.db
        .insert(w.schema.schedule)
        .values({
          id,
          name: id,
          unit: "ICU",
          status: "draft",
          startDate,
          endDate,
        })
        .run();
    draft("later", "2026-03-30", "2026-04-26");
    draft("beaten", "2026-03-02", "2026-03-29");
    const shiftOf = (scheduleId: string, id: string, date: string) =>
      w.db
        .insert(w.schema.shift)
        .values({ id, scheduleId, shiftDefinitionId: "icu-day", date })
        .run();
    shiftOf("later", "later-1", "2026-04-01");
    shiftOf("later", "later-2", "2026-04-02");
    shiftOf("beaten", "beaten-1", "2026-03-10");
    const draftsNow = async () => (await w.load()).drafts;
    expect(await draftsNow()).toEqual([
      { id: "later", name: "later", shifts: 2, requested: 0, empty: true },
    ]);
    w.db
      .insert(w.schema.assignment)
      .values({ scheduleId: "later", shiftId: "later-1", staffId: "lead" })
      .run();
    expect(await draftsNow()).toEqual([
      { id: "later", name: "later", shifts: 1, requested: 0, empty: false },
    ]);
  });

  it("a draft with a request on the page says how many other shifts are open (1.41.8)", async () => {
    const w = await world();
    w.db.update(w.schema.schedule).set({ status: "draft" }).run();
    w.request("o", "ms-2026-03-08", w.off("2026-03-08", "cancelled"));
    w.off("2026-03-07", "cancelled");
    w.give("lead", "2026-03-05", { isChargeNurse: true });
    const { drafts } = await w.load();
    const ms = drafts.find((d) => !d.empty)!;
    expect(ms).toMatchObject({ shifts: 1, requested: 1 });
    const { draftNotListedText } = await import("@/lib/coverage/not-listed");
    expect(draftNotListedText(ms)).toBe(
      "(draft) has 1 other shift with an open place, besides 1 shift with a request on this page",
    );
  });

  it("one shift reads as one", async () => {
    const { emptyListText, publishedNotListedText } =
      await import("@/lib/coverage/not-listed");
    expect(publishedNotListedText(1)).toBe(
      "1 shift in a published schedule still needs cover and is not on this page.",
    );
    expect(emptyListText(1)).toContain("1 shift still needs cover");
  });

  it("writes nothing", async () => {
    const w = await world();
    w.request("o", "ms-2026-03-08", w.off("2026-03-08", "cancelled"));
    const before = w.everything();
    await w.load();
    expect(w.everything()).toEqual(before);
  });
});

describe("the page", () => {
  async function page(notListed: NotListed | null, listAnswers = true) {
    vi.stubGlobal("window", {
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
    });
    vi.stubGlobal("document", {
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/not-listed")
        ? notListed
          ? Response.json(notListed)
          : Response.json({}, { status: 500 })
        : listAnswers
          ? Response.json([])
          : Response.json({}, { status: 500 }),
    );
    const mounted = mount(OpenShiftsPage);
    await mounted.settle();
    return mounted;
  }

  it("says what it counts, and what it does not", async () => {
    const p = await page({
      publishedShifts: 2,
      drafts: [
        {
          id: "d",
          name: "Med-Surg Jan25",
          shifts: 1,
          requested: 0,
          empty: false,
        },
        { id: "e", name: "ICU Jan25", shifts: 9, requested: 0, empty: true },
      ],
    });
    const text = p.text();
    expect(text).toContain("0 open shift requests still need a nurse");
    expect(text).toContain(
      "Counts only the requests on this page, not gaps in a draft schedule.",
    );
    expect(text).toContain(
      "2 shifts in published schedules still need cover and are not on this page.See To do",
    );
    expect(text).toContain(
      "Med-Surg Jan25 (draft) has 1 shift with an open place.",
    );
    expect(text).toContain("ICU Jan25 (draft) has nobody on it yet.");
    // The empty list does not read as "nothing to do" (1.41.8).
    expect(text).toContain("No pending coverage requests");
    expect(text).toContain(
      "Nothing is listed here, but 2 shifts still need cover: see the warning at the top of this page.",
    );
    expect(text).not.toContain("Coverage requests appear here");
    // The warning comes straight after the number.
    expect(text.indexOf("2 shifts in published")).toBeLessThan(
      text.indexOf("Counts only"),
    );
    const link = (href: string) =>
      p
        .all()
        .filter((e) => e.props.href === href)
        .map(textOf);
    expect(link("/queue")).toEqual(["See To do"]);
    expect(link("/schedule/d")).toEqual(["Med-Surg Jan25"]);
  });

  it("nothing left out, or not known: no extra line", async () => {
    for (const none of [{ publishedShifts: 0, drafts: [] }, null]) {
      const text = (await page(none)).text();
      expect(text).toContain("0 open shift requests still need a nurse");
      expect(text).not.toContain("not on this page.");
      expect(text).toContain("Coverage requests appear here");
    }
  });

  it("a list that could not be read is not a zero", async () => {
    expect((await page(null, false)).text()).not.toContain("0 open shift");
  });
});
