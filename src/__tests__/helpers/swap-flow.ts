/**
 * The way of a swap through the app, for the tests that change something under a
 * waiting request: the two lists, the request, the colleague's yes, the
 * manager's window and the approval. James works Mar 3, Olivia Mar 5, both day
 * shifts in Med-Surg's posted schedule "ms" (Mar 2 to 29). Real route handlers,
 * scratch database; it is noon on Mar 1 at the hospital until a test moves it.
 */
import { afterEach, beforeEach, expect, vi } from "vitest";
import { day, fillWorld } from "./fill-world";
import { NURSE, request } from "./swap-world";

/** Call once, after useSwapDatabase(). */
export function useSwapClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-01T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

export type SwapFlow = Awaited<ReturnType<typeof swapFlow>>;

export async function swapFlow(
  /** The shifts to swap; James's and Olivia's day shifts unless told otherwise. */
  shifts?: (w: Awaited<ReturnType<typeof fillWorld>>) => [string, string],
) {
  const w = await fillWorld();
  const { REPLACED_NOTE } = await import("@/lib/schedules/replaced-record");
  for (const id of ["ms", "icu"])
    w.db
      .update(w.schema.schedule)
      .set({ publishedAt: "2026-02-01T00:00:00.000Z" })
      .where(w.eq(w.schema.schedule.id, id))
      .run();
  w.person("james", { crossTrainedUnits: ["ICU"] });
  w.person("olivia", { crossTrainedUnits: ["ICU"] });
  w.person("extra", { crossTrainedUnits: ["ICU"] });
  const [mine, theirs] = shifts
    ? shifts(w)
    : [w.put("james", day(3)), w.put("olivia", day(5))];

  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });

  /** Everything the app offers for this swap: each list says whether it has it. */
  const offers = async () => {
    const q = `assignmentId=${encodeURIComponent(mine)}`;
    const phone = await answer(
      await (
        await import("@/app/api/my/swap-options/route")
      ).GET(
        request("GET", `/api/my/swap-options?${q}`, undefined, NURSE("james")),
      ),
    );
    const desk = await answer(
      await (
        await import("@/app/api/swap-colleagues/route")
      ).GET(request("GET", `/api/swap-colleagues?${q}`)),
    );
    const managerPicks = async (staffId: string, id: string) =>
      (
        (
          await answer(
            await (
              await import("@/app/api/assignments/route")
            ).GET(request("GET", `/api/assignments?staffId=${staffId}`)),
          )
        ).body as { id: string }[]
      ).some((a) => a.id === id);
    const nursePicks = async () => {
      const route = await import("@/app/api/staff/[id]/schedule/route");
      const { body } = await answer(
        await route.GET(
          request(
            "GET",
            "/api/staff/james/schedule?startDate=2026-03-01&endDate=2026-03-31",
            undefined,
            NURSE("james"),
          ),
          { params: Promise.resolve({ id: "james" }) },
        ),
      );
      return (
        body.days as {
          shifts: { assignmentId: string; canSwap: boolean }[];
        }[]
      ).some((d) =>
        d.shifts.some((s) => s.assignmentId === mine && s.canSwap !== false),
      );
    };
    return {
      /** His own shift, in the form on his phone and in the manager's window. */
      hisOnPhone: await nursePicks(),
      hisInWindow: await managerPicks("james", mine),
      /** Hers, among the possible swaps for it. */
      hersOnPhone: (Array.isArray(phone.body) ? phone.body : []).some(
        (c: { staffId: string; assignments: { assignmentId: string }[] }) =>
          c.staffId === "olivia" &&
          c.assignments.some((a) => a.assignmentId === theirs),
      ),
      hersInWindow: (desk.body.colleagues ?? []).some(
        (c: { staffId: string; assignmentIds: string[] }) =>
          c.staffId === "olivia" && c.assignmentIds.includes(theirs),
      ),
      /** What the manager's window says when nothing is possible. */
      nobody: desk.body.nobody as string | null | undefined,
    };
  };

  const askAs = (headers: Record<string, string>, over = {}) =>
    w.create(
      {
        requestingStaffId: "james",
        requestingAssignmentId: mine,
        targetStaffId: "olivia",
        targetAssignmentId: theirs,
        ...over,
      },
      headers,
    );
  /** James asks on his own page. */
  const asked = async () => {
    const res = await askAs(NURSE("james"));
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const accept = (id: string) => w.answer(id, "olivia", "accept");
  /** Both nurses have said yes on their own pages. */
  const agreed = async () => {
    const id = await asked();
    expect((await accept(id)).status).toBe(200);
    return id;
  };

  /** What a refused step must leave alone, whoever is told of it. */
  const kept = () => ({
    assignments: w.everything().assignments,
    requests: w.everything().requests,
    openShifts: w.everything().openShifts,
    holidays: w.everything().holidays,
  });
  /** Messages that say that something worked. */
  const goodNews = () =>
    w
      .everything()
      .notifications.filter(
        (n) => /accepted|approved/i.test(n.title) && !/could not/.test(n.title),
      );

  /**
   * The colleague's yes, the manager's record of it, the window and the approval
   * are each refused for this reason; no shift, hour, mark or yes changes.
   */
  const expectStopped = async (id: string, why: RegExp) => {
    const before = kept();
    const good = goodNews();
    const checked = await w.validate(id);
    expect(checked.body.valid).toBe(false);
    expect(checked.body.violations[0]).toMatchObject({
      ruleId: "request-out-of-date",
      description: expect.stringMatching(why),
    });
    expect(checked.body.effects).toBeUndefined();
    const steps = [
      await accept(id),
      await w.decide(id, { action: "record-agreement", staffId: "olivia" }),
      await w.approve(id),
    ];
    for (const step of steps) {
      expect(step.status).toBe(409);
      expect(step.body.error).toMatch(why);
    }
    expect(kept()).toEqual(before);
    expect(goodNews()).toEqual(good);
  };

  /**
   * Med-Surg's (or the ICU's) schedule goes back to draft and another one with
   * somebody in it is posted for these dates.
   */
  const supersede = (
    unit: "ms" | "icu" = "ms",
    from = day(2),
    to = day(29),
  ) => {
    w.db
      .update(w.schema.schedule)
      .set({ status: "draft", publishedAt: null })
      .where(w.eq(w.schema.schedule.id, unit))
      .run();
    w.db
      .insert(w.schema.schedule)
      .values({
        id: `${unit}-new`,
        name: "The new one",
        unit: unit === "ms" ? "Med-Surg" : "ICU",
        startDate: from,
        endDate: to,
        status: "published",
        publishedAt: "2026-02-20T00:00:00.000Z",
      })
      .run();
    w.put("extra", from, `${unit}-day`, { scheduleId: `${unit}-new` });
  };
  const archive = (id = "ms") =>
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, id))
      .run();

  return {
    ...w,
    REPLACED_NOTE,
    mine,
    theirs,
    offers,
    /** Dates a per-diem nurse offers. */
    offersDates: w.offers,
    askAs,
    asked,
    accept,
    agreed,
    kept,
    expectStopped,
    supersede,
    archive,
    holders: () => [
      w.assignmentRow(mine).staffId,
      w.assignmentRow(theirs).staffId,
    ],
  };
}
