/**
 * /api/my/swap-options and /api/my/notifications serve the signed-in nurse
 * only. A nurse sign-in with no staff record is refused (it used to skip the
 * ownership check, or fall through to the `staffId` in the address), and the
 * `staffId` in the address never shows or changes another nurse's data.
 * Real route handlers on a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import {
  NURSE,
  request,
  swapWorld,
  useSwapDatabase,
} from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const MANAGER = { "x-user-role": "manager" };
const NOT_LINKED = { error: "Your sign-in is not linked to a staff record." };

async function world() {
  const w = await swapWorld();
  w.person("ann");
  w.person("bea");
  const ann = w.give("ann", "2026-03-02");
  const bea = w.give("bea", "2026-03-04");
  for (const staffId of ["ann", "bea"]) {
    w.db
      .insert(w.schema.notification)
      .values({
        staffId,
        type: "swap_decided",
        title: `for ${staffId}`,
        body: "text",
      })
      .run();
  }
  const notifications = await import("@/app/api/my/notifications/route");
  const options = await import("@/app/api/my/swap-options/route");
  const answer = async (res: Response) => ({
    status: res.status,
    body: await res.json(),
  });
  return {
    ...w,
    ann,
    bea,
    read: async (staffId: string, headers: Record<string, string>) =>
      answer(
        await notifications.GET(
          request(
            "GET",
            `/api/my/notifications?staffId=${staffId}`,
            undefined,
            headers,
          ),
        ),
      ),
    markRead: async (staffId: string, headers: Record<string, string>) =>
      answer(
        await notifications.PUT(
          request(
            "PUT",
            `/api/my/notifications?staffId=${staffId}`,
            { action: "mark-all-read" },
            headers,
          ),
        ),
      ),
    options: async (assignmentId: string, headers: Record<string, string>) =>
      answer(
        await options.GET(
          request(
            "GET",
            `/api/my/swap-options?assignmentId=${assignmentId}`,
            undefined,
            headers,
          ),
        ),
      ),
    unread: () =>
      w
        .everything()
        .notifications.filter((n) => n.readAt === null)
        .map((n) => n.staffId)
        .sort(),
  };
}

const titles = (r: { body: { notifications: { title: string }[] } }) =>
  r.body.notifications.map((n) => n.title);

describe("/api/my/notifications", () => {
  it("refuses a nurse with no staff record, and marks nothing read", async () => {
    const w = await world();
    expect(await w.read("bea", NURSE())).toEqual({
      status: 403,
      body: NOT_LINKED,
    });
    expect(await w.markRead("bea", NURSE())).toEqual({
      status: 403,
      body: NOT_LINKED,
    });
    expect(w.unread()).toEqual(["ann", "bea"]);
  });

  it("gives a nurse her own, whatever staffId the address names", async () => {
    const w = await world();
    expect(titles(await w.read("bea", NURSE("ann")))).toEqual(["for ann"]);
    expect((await w.markRead("bea", NURSE("ann"))).status).toBe(200);
    expect(w.unread()).toEqual(["bea"]);
  });

  it.each([
    ["a manager", MANAGER],
    ["sign-in off", {}],
  ])("%s still chooses by staffId", async (_who, headers) => {
    const w = await world();
    expect(titles(await w.read("bea", headers))).toEqual(["for bea"]);
    expect((await w.markRead("bea", headers)).status).toBe(200);
    expect(w.unread()).toEqual(["ann"]);
  });
});

describe("/api/my/swap-options", () => {
  it("refuses a nurse with no staff record", async () => {
    const w = await world();
    expect(await w.options(w.bea, NURSE())).toEqual({
      status: 403,
      body: NOT_LINKED,
    });
  });

  it("answers a nurse for her own shift only", async () => {
    const w = await world();
    expect((await w.options(w.bea, NURSE("ann"))).status).toBe(403);
    w.db
      .update(w.schema.schedule)
      .set({
        status: "published",
        startDate: "2026-03-02",
        endDate: "2026-03-29",
      })
      .run();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T18:00Z") });
    const own = await w
      .options(w.ann, NURSE("ann"))
      .finally(() => vi.useRealTimers());
    expect(own.status).toBe(200);
    expect(own.body.map((c: { staffId: string }) => c.staffId)).toEqual([
      "bea",
    ]);
  });

  it.each([
    ["a manager", MANAGER],
    ["sign-in off", {}],
  ])("%s is answered for any shift", async (_who, headers) => {
    const w = await world();
    expect((await w.options(w.bea, headers)).status).toBe(200);
  });
});
