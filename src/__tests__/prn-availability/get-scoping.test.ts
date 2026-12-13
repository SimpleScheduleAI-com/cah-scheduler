/**
 * Tests for GET /api/prn-availability — who may read whose availability.
 * A nurse is scoped to her own row whatever the query says (same pattern as
 * GET /api/staff-leave); a nurse with no staff id gets nothing. Managers keep
 * the query-param behaviour.
 *
 * Same mock strategy as the other API tests: no real SQLite.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const capturedWhere = vi.hoisted(() => [] as unknown[]);
const mockAll = vi.hoisted(() => vi.fn());

vi.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      _data: data,
      status: init?.status ?? 200,
      json: async () => data,
    }),
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((a: unknown, b: unknown) => ({ _eq: [a, b] })),
  and: vi.fn((...args: unknown[]) => ({ _and: args })),
}));

vi.mock("@/db/schema", () => ({
  prnAvailability: {
    id: "prn$id",
    staffId: "prn$staffId",
    scheduleId: "prn$scheduleId",
    availableDates: "prn$dates",
    notes: "prn$notes",
    submittedAt: "prn$submittedAt",
    createdAt: "prn$createdAt",
  },
  staff: { id: "staff$id", firstName: "staff$f", lastName: "staff$l" },
}));

vi.mock("@/db", () => {
  const chain = {
    leftJoin: () => chain,
    where: (cond: unknown) => {
      capturedWhere.push(cond);
      return { all: mockAll };
    },
    all: mockAll,
  };
  return { db: { select: () => ({ from: () => chain }) } };
});

import { GET } from "@/app/api/prn-availability/route";

function get(query: string, headers: Record<string, string> = {}) {
  return GET(
    new Request(`http://localhost/api/prn-availability${query}`, { headers }),
  );
}

// The staffId equality the handler put in the WHERE clause, if any.
function staffIdFilter(): unknown {
  const cond = capturedWhere[0] as
    | { _and?: { _eq: [string, unknown] }[]; _eq?: [string, unknown] }
    | undefined;
  if (!cond) return undefined;
  const eqs =
    cond._and ?? (cond._eq ? [cond as { _eq: [string, unknown] }] : []);
  return eqs.find((e) => e._eq[0] === "prn$staffId")?._eq[1];
}

describe("GET /api/prn-availability — scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedWhere.length = 0;
    mockAll.mockReturnValue([{ id: "prn-1" }]);
  });

  it("scopes a nurse with no query to her own staff id", async () => {
    await get("", { "x-user-role": "nurse", "x-staff-id": "staff-A" });
    expect(staffIdFilter()).toBe("staff-A");
  });

  it("keeps a nurse scoped to herself when she asks for someone else", async () => {
    await get("?staffId=staff-B", {
      "x-user-role": "nurse",
      "x-staff-id": "staff-A",
    });
    expect(staffIdFilter()).toBe("staff-A");
  });

  it("returns nothing to a nurse with no staff id", async () => {
    const res = await get("?staffId=staff-B", { "x-user-role": "nurse" });
    expect(await res.json()).toEqual([]);
    expect(mockAll).not.toHaveBeenCalled();
  });

  it("lets a manager filter by the query staff id", async () => {
    await get("?staffId=staff-B", { "x-user-role": "manager" });
    expect(staffIdFilter()).toBe("staff-B");
  });

  it("lets a manager (or sign-in off) read everyone when there is no query", async () => {
    const res = await get("");
    expect(capturedWhere).toHaveLength(0);
    expect(await res.json()).toEqual([{ id: "prn-1" }]);
  });
});
