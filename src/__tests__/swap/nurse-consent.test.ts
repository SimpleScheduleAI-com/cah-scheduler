/**
 * A nurse answers for herself only. Each call here goes through the real
 * middleware with a signed session cookie, as in the app with sign-in on, and
 * then to the route. The manager's own window (Log Swap Request, "Record that ...
 * agreed") is kept for the demo (founder, 2026-12-24) and is not what is tested.
 */
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { swapFlow, useSwapClock, type SwapFlow } from "../helpers/swap-flow";
import { useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

/** The app with sign-in on: `as` is who is signed in, null for nobody. */
async function signedIn() {
  process.env.AUTH_ENABLED = "true";
  process.env.AUTH_SECRET = "test-secret-key";
  delete process.env.AUTH_SCOPE;
  const w = await swapFlow();
  const { middleware } = await import("@/middleware");
  const { signSession, SESSION_COOKIE_NAME } =
    await import("@/lib/auth/session");
  const collection = await import("@/app/api/swap-requests/route");
  const single = await import("@/app/api/swap-requests/[id]/route");

  const call = async (
    as: string | null,
    method: "POST" | "PUT",
    body: Record<string, unknown>,
    id?: string,
    /** Headers a caller might add to pass for somebody else. */
    forged: Record<string, string> = {},
  ) => {
    const url = `http://localhost/api/swap-requests${id ? `/${id}` : ""}`;
    const headers = new Headers({
      "content-type": "application/json",
      ...forged,
    });
    if (as) {
      const token = await signSession({
        uid: `user-${as}`,
        role: as === "manager" ? "manager" : "nurse",
        staffId: as === "manager" ? null : as,
        exp: Date.now() + 3_600_000,
      });
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${token}`);
    }
    const through = await middleware(new NextRequest(url, { method, headers }));
    if (through.headers.get("x-middleware-next") !== "1")
      return { status: through.status, body: await through.json() };
    // What Next.js hands to the route: only the headers the middleware lets by.
    const passed = new Headers();
    for (const name of (
      through.headers.get("x-middleware-override-headers") ?? ""
    ).split(",")) {
      const value = through.headers.get(`x-middleware-request-${name}`);
      if (value !== null) passed.set(name, value);
    }
    const request = new Request(url, {
      method,
      headers: passed,
      body: JSON.stringify(body),
    });
    const res = id
      ? await single.PUT(request, { params: Promise.resolve({ id }) })
      : await collection.POST(request);
    return { status: res.status, body: await res.json() };
  };
  const pair = {
    requestingStaffId: "james",
    requestingAssignmentId: w.mine,
    targetStaffId: "olivia",
    targetAssignmentId: w.theirs,
  };
  const ask = async () => {
    const res = await call("james", "POST", pair);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  return { ...w, call, pair, ask };
}

/** Runs a refused call and checks that nothing at all was written. */
async function refused(
  w: Pick<SwapFlow, "everything">,
  run: () => Promise<{ status: number }>,
  status: number,
) {
  const before = w.everything();
  expect((await run()).status).toBe(status);
  expect(w.everything()).toEqual(before);
}

describe("a nurse cannot pass for another nurse", () => {
  it("asking in a colleague's name, or for a colleague's shift, is refused", async () => {
    const w = await signedIn();
    // Extra names James as the one who asks: her session says who she is.
    await refused(w, () => w.call("extra", "POST", w.pair), 403);
    await refused(
      w,
      () =>
        w.call("extra", "POST", w.pair, undefined, {
          "x-staff-id": "james",
          "x-user-role": "manager",
        }),
      403,
    );
    await refused(w, () => w.call(null, "POST", w.pair), 401);
  });

  it("answering with forged headers or somebody's staff id is refused", async () => {
    const w = await signedIn();
    const id = await w.ask();
    await refused(
      w,
      () =>
        w.call("extra", "PUT", { action: "accept", staffId: "olivia" }, id, {
          "x-staff-id": "olivia",
        }),
      403,
    );
    await refused(w, () => w.call(null, "PUT", { action: "accept" }, id), 401);
  });
});

describe("a nurse cannot answer for her colleague", () => {
  it("bothAgreed in her request counts for nothing", async () => {
    const w = await signedIn();
    const { status, body } = await w.call("james", "POST", {
      ...w.pair,
      bothAgreed: true,
      validationNotes: "Accepted by target nurse olivia Test on 2026-03-01",
    });
    expect(status).toBe(201);
    expect(w.swapRow(body.id).validationNotes).toBeNull();
    await refused(
      w,
      () => w.call("manager", "PUT", { status: "approved" }, body.id),
      409,
    );
  });

  it.each([
    ["accept", { action: "accept" }],
    ["accept, naming her", { action: "accept", staffId: "olivia" }],
    ["record-agreement", { action: "record-agreement", staffId: "olivia" }],
    ["approve", { status: "approved" }],
    [
      "write the note",
      {
        status: "pending",
        validationNotes: "Accepted by target nurse olivia Test on 2026-03-01",
      },
    ],
  ])("the nurse who asked cannot %s", async (_, body) => {
    const w = await signedIn();
    const id = await w.ask();
    await refused(w, () => w.call("james", "PUT", body, id), 403);
  });

  it.each(["accept", "decline", "withdraw", "record-agreement"])(
    "a nurse who is not in the swap cannot %s",
    async (action) => {
      const w = await signedIn();
      const id = await w.ask();
      await refused(
        w,
        () => w.call("extra", "PUT", { action, staffId: "olivia" }, id),
        403,
      );
    },
  );

  it("nor can the colleague record it: she accepts, in her own name", async () => {
    const w = await signedIn();
    const id = await w.ask();
    await refused(
      w,
      () =>
        w.call(
          "olivia",
          "PUT",
          { action: "record-agreement", staffId: "olivia" },
          id,
        ),
      403,
    );
  });
});

describe("the approval", () => {
  it("is refused before she agrees, and goes through once she has", async () => {
    const w = await signedIn();
    const id = await w.ask();
    await refused(
      w,
      () => w.call("manager", "PUT", { status: "approved" }, id),
      409,
    );
    expect(
      (await w.call("olivia", "PUT", { action: "accept" }, id)).status,
    ).toBe(200);
    expect(
      (await w.call("manager", "PUT", { status: "approved" }, id)).status,
    ).toBe(200);
    expect(w.holders()).toEqual(["olivia", "james"]);
  });

  it.each([
    ["she declined", "olivia", "decline"],
    ["he withdrew", "james", "withdraw"],
  ])("is refused after %s, even after a yes", async (_, who, action) => {
    const w = await signedIn();
    const id = await w.ask();
    await w.call("olivia", "PUT", { action: "accept" }, id);
    expect((await w.call(who, "PUT", { action }, id)).status).toBe(200);
    await refused(
      w,
      () => w.call("manager", "PUT", { status: "approved" }, id),
      409,
    );
    expect(w.holders()).toEqual(["james", "olivia"]);
  });

  it("sent twice moves the shifts once", async () => {
    const w = await signedIn();
    const id = await w.ask();
    await w.call("olivia", "PUT", { action: "accept" }, id);
    await w.call("manager", "PUT", { status: "approved" }, id);
    await refused(
      w,
      () => w.call("manager", "PUT", { status: "approved" }, id),
      409,
    );
    expect(w.holders()).toEqual(["olivia", "james"]);
  });
});
