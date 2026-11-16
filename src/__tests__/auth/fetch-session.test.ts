/**
 * The session reader the provider uses on mount and after a login. This repo's
 * Vitest runs in node with no component rendering, so the provider itself is not
 * rendered here; its logic (read /api/auth/me, any failure is "no session") is.
 */
import { describe, it, expect, vi } from "vitest";
import { fetchSession } from "@/lib/auth/fetch-session";

const nurse = {
  id: "u1",
  email: "ana@cah.local",
  role: "nurse" as const,
  staffId: "s1",
  name: "Ana Tester",
  employmentType: "full_time",
};

const respond = (status: number, body: unknown) =>
  vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  ) as unknown as typeof fetch;

describe("fetchSession", () => {
  it("returns the signed-in user, reading /api/auth/me", async () => {
    const f = respond(200, nurse);
    expect(await fetchSession(f)).toEqual(nurse);
    expect(f).toHaveBeenCalledWith("/api/auth/me");
  });

  it("returns null with no session (401, as when AUTH_ENABLED is off)", async () => {
    expect(
      await fetchSession(respond(401, { error: "Unauthorized" })),
    ).toBeNull();
  });

  it("returns null when the request fails, and does not throw", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    expect(await fetchSession(failing)).toBeNull();
  });

  it("returns null for an empty answer", async () => {
    expect(await fetchSession(respond(200, null))).toBeNull();
  });

  it("a second read after a login sees the new user (the refresh the login form awaits)", async () => {
    let signedIn = false;
    const f = vi.fn(async () =>
      signedIn
        ? new Response(JSON.stringify(nurse), { status: 200 })
        : new Response("{}", { status: 401 }),
    ) as unknown as typeof fetch;
    expect(await fetchSession(f)).toBeNull();
    signedIn = true;
    expect(await fetchSession(f)).toEqual(nurse);
  });
});
