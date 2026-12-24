/**
 * Nothing is offered, asked for or accepted that the approval would refuse
 * (1.37.0). The final walk through the app found nurses offered colleagues of
 * another unit, one not hired yet, and a day inside their own leave with a
 * partner who could not take the charge place; both said yes, and the manager
 * got "Swap Cannot Be Approved". Every list, the request and the answer now ask
 * the approval's own check. Real route handlers on a scratch database.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T18:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof world>>;

async function world() {
  const w = await fillWorld();
  w.db
    .update(w.schema.schedule)
    .set({ startDate: day(2), endDate: day(29), status: "published" })
    .run();
  w.person("james");
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });
  /** The shifts of `staffId` offered for `mine`, on the phone and in the manager's window. */
  const offered = async (mine: string, staffId: string) => {
    const phone = await import("@/app/api/my/swap-options/route");
    const list = await answer(
      await phone.GET(
        request(
          "GET",
          `/api/my/swap-options?assignmentId=${encodeURIComponent(mine)}`,
          undefined,
          NURSE("james"),
        ),
      ),
    );
    const desk = await import("@/app/api/swap-colleagues/route");
    const window = await answer(
      await desk.GET(
        request(
          "GET",
          `/api/swap-colleagues?assignmentId=${encodeURIComponent(mine)}`,
        ),
      ),
    );
    type Phone = {
      staffId: string;
      assignments: { assignmentId: string }[];
    };
    type Desk = { staffId: string; assignmentIds: string[] };
    return {
      phone:
        (list.body as Phone[])
          .find((c) => c.staffId === staffId)
          ?.assignments.map((a) => a.assignmentId) ?? null,
      window:
        (window.body.colleagues as Desk[]).find((c) => c.staffId === staffId)
          ?.assignmentIds ?? null,
    };
  };
  const ask = async (
    mine: string,
    staffId: string,
    theirs: string,
    as?: Record<string, string>,
  ) => {
    const route = await import("@/app/api/swap-requests/route");
    return answer(
      await route.POST(
        request(
          "POST",
          "/api/swap-requests",
          {
            requestingStaffId: "james",
            requestingAssignmentId: mine,
            targetStaffId: staffId,
            targetAssignmentId: theirs,
          },
          as,
        ),
      ),
    );
  };
  const put = async (
    id: string,
    body: Record<string, unknown>,
    as?: Record<string, string>,
  ) => {
    const route = await import("@/app/api/swap-requests/[id]/route");
    return answer(
      await route.PUT(
        request("PUT", `/api/swap-requests/${id}`, body, as),
        ctx(id),
      ),
    );
  };
  const requests = () => w.db.select().from(w.schema.shiftSwapRequest).all();
  const messages = (staffId: string) =>
    w
      .everything()
      .notifications.filter((n) => n.staffId === staffId)
      .map((n) => `${n.title} | ${n.body}`);
  return { ...w, offered, ask, putRequest: put, requests, messages };
}

/** What the tester met: his shift, the colleague's, and what the check says. */
const CASES: [string, RegExp, (w: World) => [string, string, string]][] = [
  [
    "a colleague trained for another unit only",
    /olivia Test is not trained for Med-Surg/,
    (w) => {
      w.person("olivia", { homeUnit: "ICU" });
      return [
        w.put("james", day(3)),
        "olivia",
        w.put("olivia", day(5), "icu-day"),
      ];
    },
  ],
  [
    "a colleague who has not started yet",
    /olivia Test .*(start|hired)/i,
    (w) => {
      w.person("olivia", { hireDate: day(10) });
      return [w.put("james", day(3)), "olivia", w.put("olivia", day(12))];
    },
  ],
  [
    "a day in his own approved leave, against a charge place she cannot take",
    /james Test has approved leave on Thu, Mar 5/,
    (w) => {
      w.person("olivia", { isChargeNurseQualified: false });
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId: "james",
          leaveType: "vacation",
          startDate: day(5),
          endDate: day(6),
          status: "approved",
        })
        .run();
      return [
        w.put("james", day(3), "ms-day", { isChargeNurse: true }),
        "olivia",
        w.put("olivia", day(5)),
      ];
    },
  ],
  [
    "a shift that leaves less than 10 hours of rest",
    /rest/,
    (w) => {
      w.person("olivia");
      w.put("james", day(9), "ms-night");
      return [w.put("james", day(3)), "olivia", w.put("olivia", day(10))];
    },
  ],
];

describe.each(CASES)("%s", (_, why, shape) => {
  it("is offered to nobody", async () => {
    const w = await world();
    const [mine, colleague, theirs] = shape(w);
    const lists = await w.offered(mine, colleague);
    expect(lists.phone ?? []).not.toContain(theirs);
    expect(lists.window ?? []).not.toContain(theirs);
  });

  it("is refused when it is asked for all the same, with the reason", async () => {
    const w = await world();
    const [mine, colleague, theirs] = shape(w);
    for (const as of [NURSE("james"), undefined]) {
      const res = await w.ask(mine, colleague, theirs, as);
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(why);
    }
    expect(w.requests()).toEqual([]);
  });

  it("is refused when the colleague says yes to an older request, and both hear why", async () => {
    const w = await world();
    const [mine, colleague, theirs] = shape(w);
    const { id } = w.db
      .insert(w.schema.shiftSwapRequest)
      .values({
        requestingStaffId: "james",
        requestingAssignmentId: mine,
        targetStaffId: colleague,
        targetAssignmentId: theirs,
        status: "pending",
      })
      .returning()
      .get();
    const res = await w.putRequest(id, { action: "accept" }, NURSE(colleague));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(why);
    expect(w.requests()[0].validationNotes).toBeNull();
    for (const nurse of ["james", colleague]) {
      expect(w.messages(nurse)).toHaveLength(1);
      expect(w.messages(nurse)[0]).toMatch(why);
    }
    // Trying again does not send the same message twice.
    await w.putRequest(id, { action: "accept" }, NURSE(colleague));
    expect(w.messages("james")).toHaveLength(1);
    // The manager cannot put the yes on record either.
    const recorded = await w.putRequest(id, {
      action: "record-agreement",
      staffId: colleague,
    });
    expect(recorded.status).toBe(422);
    expect(recorded.body.error).toMatch(why);
  });
});

describe("a swap that keeps every rule", () => {
  it("is offered, asked for and accepted", async () => {
    const w = await world();
    w.person("olivia");
    const mine = w.put("james", day(3));
    const theirs = w.put("olivia", day(5));
    expect(await w.offered(mine, "olivia")).toEqual({
      phone: [theirs],
      window: [theirs],
    });
    const asked = await w.ask(mine, "olivia", theirs, NURSE("james"));
    expect(asked.status).toBe(201);
    const yes = await w.putRequest(
      asked.body.id,
      { action: "accept" },
      NURSE("olivia"),
    );
    expect(yes.status).toBe(200);
  });

  it("is refused on the way when the shift is not the colleague's any more", async () => {
    const w = await world();
    w.person("olivia");
    const mine = w.put("james", day(3));
    const theirs = w.put("olivia", day(5));
    const { body } = await w.ask(mine, "olivia", theirs, NURSE("james"));
    w.db
      .update(w.schema.assignment)
      .set({ status: "cancelled" })
      .where(w.eq(w.schema.assignment.id, theirs))
      .run();
    const res = await w.putRequest(
      body.id,
      { action: "accept" },
      NURSE("olivia"),
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no longer active for olivia Test/);
    // "Deny this request" is the manager's to do.
    expect(res.body.error).not.toMatch(/Deny/);
    expect(w.messages("james").at(-1)).toMatch(/no longer active/);
  });
});
