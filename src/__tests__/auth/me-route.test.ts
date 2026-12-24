/** Who is signed in: nobody is an answer, a dead account is still refused (1.37.0). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
beforeEach(() => {
  vi.doMock("next/headers", () => ({
    cookies: async () => ({ get: () => undefined }),
  }));
});

const me = async (headers = {}) => {
  const route = await import("@/app/api/auth/me/route");
  const res = await route.GET(
    request("GET", "/api/auth/me", undefined, headers),
  );
  return { status: res.status, body: await res.json(), res };
};

describe("GET /api/auth/me", () => {
  it("answers null, without an error, when nobody is signed in", async () => {
    await swapWorld();
    expect(await me()).toMatchObject({ status: 200, body: null });
  });

  it("still refuses an account that is gone and clears its cookie", async () => {
    await swapWorld();
    const { status, res } = await me({
      "x-user-id": "gone",
      "x-user-role": "nurse",
    });
    expect(status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("ssai_session=;");
  });
});
