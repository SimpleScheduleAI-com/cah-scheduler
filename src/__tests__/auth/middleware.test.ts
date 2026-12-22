/**
 * Unit tests for src/middleware.ts — the Edge route guard.
 *
 * AUTH_ENABLED / AUTH_SCOPE are read at module scope, so each test that needs
 * a specific combination sets process.env, calls vi.resetModules(), and
 * dynamically imports the module fresh (mirrors how this repo isolates other
 * module-scope env reads under vitest).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  signSession,
  SESSION_COOKIE_NAME,
  SESSION_DURATION_MS,
} from "@/lib/auth/session";

const SECRET = "test-secret-key";
const ORIGIN = "http://localhost:3000";

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

async function loadMiddleware(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.resetModules();
  return import("@/middleware");
}

function makeRequest(
  path: string,
  opts: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const headers = new Headers(opts.headers ?? {});
  if (opts.cookie)
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${opts.cookie}`);
  return new NextRequest(new URL(path, ORIGIN), {
    method: opts.method ?? "GET",
    headers,
  });
}

async function nurseToken(): Promise<string> {
  return signSession(
    {
      uid: "user-nurse-1",
      role: "nurse",
      staffId: "staff-9",
      exp: Date.now() + SESSION_DURATION_MS,
    },
    SECRET,
  );
}

describe("middleware — AUTH_SCOPE=nurse_only", () => {
  it("no cookie + GET /dashboard passes through AND strips spoofed identity headers", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: "nurse_only",
    });

    const request = makeRequest("/dashboard", {
      headers: {
        "x-user-id": "spoofed-uid",
        "x-user-role": "manager",
        "x-staff-id": "spoofed-staff",
      },
    });
    const response = await middleware(request);

    // Passed through (not a redirect / not a 401 JSON).
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();

    // The forwarded request must not carry the spoofed identity headers.
    expect(response.headers.get("x-middleware-request-x-user-id")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-user-role")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-staff-id")).toBeNull();
  });

  it("no cookie + GET /my redirects to /login?next=/my", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: "nurse_only",
    });

    const response = await middleware(makeRequest("/my"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/my");
  });

  it("no cookie + GET /api/my/notifications returns 401 JSON", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: "nurse_only",
    });

    const response = await middleware(makeRequest("/api/my/notifications"));
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({ error: "unauthorized" });
  });

  it("valid nurse session + GET /my is allowed with identity headers set", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: "nurse_only",
    });

    const token = await nurseToken();
    const response = await middleware(makeRequest("/my", { cookie: token }));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-request-x-user-id")).toBe(
      "user-nurse-1",
    );
    expect(response.headers.get("x-middleware-request-x-user-role")).toBe(
      "nurse",
    );
    expect(response.headers.get("x-middleware-request-x-staff-id")).toBe(
      "staff-9",
    );
  });
});

/** The identity the middleware forwards to the handler. */
function forwarded(response: Response) {
  const get = (name: string) =>
    response.headers.get(`x-middleware-request-${name}`);
  return {
    uid: get("x-user-id"),
    role: get("x-user-role"),
    staffId: get("x-staff-id"),
  };
}

const ANONYMOUS = { uid: null, role: null, staffId: null };
const NURSE = { uid: "user-nurse-1", role: "nurse", staffId: "staff-9" };

/** Sends one request with the nurse's cookie in the given scope. */
async function asNurse(
  scope: string | undefined,
  path: string,
  opts: { method?: string; headers?: Record<string, string> } = {},
) {
  const { middleware } = await loadMiddleware({
    AUTH_ENABLED: "true",
    AUTH_SCOPE: scope,
  });
  return middleware(makeRequest(path, { ...opts, cookie: await nurseToken() }));
}

describe("middleware — nurse_only, signed in as a nurse", () => {
  it("GET /dashboard opens as for an anonymous visitor", async () => {
    const response = await asNurse("nurse_only", "/dashboard");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(forwarded(response)).toEqual(ANONYMOUS);
  });

  it.each(["/api/staff", "/api/staff-leave"])(
    "GET %s from a manager page passes through without her identity",
    async (path) => {
      const response = await asNurse("nurse_only", path, {
        headers: { referer: `${ORIGIN}/leave` },
      });
      expect(response.status).toBe(200);
      expect(forwarded(response)).toEqual(ANONYMOUS);
    },
  );

  it.each([
    ["GET", "/api/staff-leave", "/my/leave"],
    ["POST", "/api/staff-leave", "/my/leave"],
    ["GET", "/my", null],
    ["GET", "/api/my/notifications", null],
  ])("%s %s (referer %s) forwards her identity", async (method, path, from) => {
    const response = await asNurse("nurse_only", path, {
      method,
      headers: from ? { referer: `${ORIGIN}${from}` } : {},
    });
    expect(response.status).toBe(200);
    expect(forwarded(response)).toEqual(NURSE);
  });

  it("PUT /api/staff-leave/abc (approve) from the nurse portal is still 403", async () => {
    const response = await asNurse("nurse_only", "/api/staff-leave/abc", {
      method: "PUT",
      headers: { referer: `${ORIGIN}/my/leave` },
    });
    expect(response.status).toBe(403);
  });

  it("strips spoofed identity headers on a passed-through request", async () => {
    const response = await asNurse("nurse_only", "/api/staff", {
      headers: {
        referer: `${ORIGIN}/staff`,
        "x-user-id": "spoofed-uid",
        "x-user-role": "manager",
        "x-staff-id": "spoofed-staff",
      },
    });
    expect(response.status).toBe(200);
    expect(forwarded(response)).toEqual(ANONYMOUS);
  });

  // Behind a proxy nextUrl carries the container's own host, while the
  // browser's Referer carries the public one. No x-forwarded-proto is sent:
  // the check must not depend on the proxy adding it.
  describe.each([
    [
      "x-forwarded-host",
      { host: "10.0.0.5:8080", "x-forwarded-host": "demo.example" },
    ],
    ["host", { host: "demo.example" }],
  ])("behind a proxy that sends the public host in %s", (_, proxy) => {
    it.each([
      ["https://demo.example/my/leave", NURSE],
      ["http://demo.example/my/leave", NURSE],
      ["https://demo.example/leave", ANONYMOUS],
      ["https://evil.example/my/leave", ANONYMOUS],
      ["https://demo.example:8443/my/leave", ANONYMOUS],
    ])("GET /api/staff-leave with referer %s", async (referer, identity) => {
      const response = await asNurse(
        "nurse_only",
        "http://10.0.0.5:8080/api/staff-leave",
        { headers: { ...proxy, referer } as Record<string, string> },
      );
      expect(response.status).toBe(200);
      expect(forwarded(response)).toEqual(identity);
    });
  });
});

describe("middleware — nurse_only, signed in as the manager", () => {
  it("GET /dashboard forwards the manager's identity", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: "nurse_only",
    });
    const cookie = await signSession(
      {
        uid: "user-manager-1",
        role: "manager",
        staffId: null,
        exp: Date.now() + SESSION_DURATION_MS,
      },
      SECRET,
    );
    const response = await middleware(makeRequest("/dashboard", { cookie }));
    expect(response.status).toBe(200);
    expect(forwarded(response)).toEqual({
      uid: "user-manager-1",
      role: "manager",
      staffId: null,
    });
  });
});

describe("middleware — full scope, signed in as a nurse", () => {
  it.each([undefined, "all"])(
    "AUTH_SCOPE %s: manager pages redirect to /my, manager APIs are 403",
    async (scope) => {
      const page = await asNurse(scope, "/dashboard");
      expect(page.status).toBe(307);
      expect(new URL(page.headers.get("location")!).pathname).toBe("/my");

      const api = await asNurse(scope, "/api/staff", {
        headers: { referer: `${ORIGIN}/staff` },
      });
      expect(api.status).toBe(403);
    },
  );
});

describe("middleware — AUTH_SCOPE unset (mode off)", () => {
  it("no cookie + GET /dashboard redirects to /login (old fully-gated behavior)", async () => {
    const { middleware } = await loadMiddleware({
      AUTH_ENABLED: "true",
      AUTH_SCOPE: undefined,
    });

    const response = await middleware(makeRequest("/dashboard"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/dashboard");
  });
});
