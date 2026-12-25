/**
 * Tests for POST /api/staff-leave — what a request may say.
 *
 * - A nurse's own request is always stored "pending" (no self-approval).
 * - End date on or after start date; dates well-formed (everyone).
 * - A nurse cannot ask for time off that has already passed. The server's date
 *   may be a day ahead of the hospital's (UTC server, Texas hospital), so
 *   "yesterday" is still accepted. Managers may record past leave.
 * - A second pending/approved request over the same dates is refused (409);
 *   a denied one does not block.
 *
 * Same mock strategy as withdraw-guard.test.ts: no real SQLite touched.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockExistingAll = vi.hoisted(() => vi.fn());
const mockStaffGet = vi.hoisted(() => vi.fn());
const capturedInserts = vi.hoisted(() => [] as Record<string, unknown>[]);
const capturedWhere = vi.hoisted(() => [] as unknown[]);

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
  or: vi.fn((...args: unknown[]) => ({ _or: args })),
  gte: vi.fn((a: unknown, b: unknown) => ({ _gte: [a, b] })),
  lte: vi.fn((a: unknown, b: unknown) => ({ _lte: [a, b] })),
}));

vi.mock("@/db/schema", () => ({
  staffLeave: {
    id: "sl$id",
    staffId: "sl$staffId",
    status: "sl$status",
    startDate: "sl$startDate",
    endDate: "sl$endDate",
  },
  staff: {
    id: "staff$id",
    firstName: "staff$firstName",
    lastName: "staff$lastName",
  },
}));

vi.mock("@/lib/audit/logger", () => ({ logAuditEvent: vi.fn() }));

// What approving does to her shifts is covered on a real database in
// approve-reconciles-shifts.test.ts; here only what is stored matters.
vi.mock("@/lib/leave/approve-leave", () => ({
  approveLeave: async (p: { save: () => unknown }) => p.save(),
  staffNameFor: () => "Jane Doe",
}));

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (cond: unknown) => {
          capturedWhere.push(cond);
          return { all: mockExistingAll, get: mockStaffGet };
        },
        leftJoin: () => ({ where: () => ({ all: mockExistingAll }) }),
      }),
    }),
    transaction: (fn: () => unknown) => fn(),
    insert: () => ({
      values: (vals: Record<string, unknown>) => {
        capturedInserts.push(vals);
        return {
          returning: () => ({ get: () => ({ id: "leave-new", ...vals }) }),
        };
      },
    }),
  },
}));

import { POST } from "@/app/api/staff-leave/route";
import { logAuditEvent } from "@/lib/audit/logger";

// Server clock: Mon 2026-06-15, noon local.
const SERVER_TODAY = "2026-06-15";

function post(
  body: Record<string, unknown>,
  headers: Record<string, string> = {
    "x-user-role": "nurse",
    "x-staff-id": "staff-001",
  },
) {
  return POST(
    new Request("http://localhost/api/staff-leave", {
      method: "POST",
      headers,
      body: JSON.stringify({
        staffId: "staff-001",
        leaveType: "vacation",
        startDate: "2026-06-20",
        endDate: "2026-06-21",
        ...body,
      }),
    }),
  );
}

const MANAGER = { "x-user-role": "manager" };

describe("POST /api/staff-leave — request guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedInserts.length = 0;
    capturedWhere.length = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    mockExistingAll.mockReturnValue([]);
    mockStaffGet.mockReturnValue({ firstName: "Jane", lastName: "Doe" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("the audit trail names who sent the request: the nurse, or the manager (1.40.2)", async () => {
    const by = () => vi.mocked(logAuditEvent).mock.lastCall![0].performedBy;
    await post({});
    expect(by()).toBe("Jane Doe");
    await post({}, MANAGER);
    // Left out, the logger writes the nurse manager.
    expect(by()).toBeUndefined();
  });

  describe("status (N2)", () => {
    it("stores a nurse's request as pending even when the body says approved", async () => {
      const res = await post({ status: "approved" });
      expect(res.status).toBe(201);
      expect(capturedInserts[0].status).toBe("pending");
    });

    it("lets a manager record leave as approved", async () => {
      const res = await post({ status: "approved" }, MANAGER);
      expect(res.status).toBe(201);
      expect(capturedInserts[0].status).toBe("approved");
    });

    it("defaults a manager's request to pending when no status is sent", async () => {
      await post({}, MANAGER);
      expect(capturedInserts[0].status).toBe("pending");
    });
  });

  describe("whose request it is", () => {
    it("files and checks overlap for the caller's own id when the body names another nurse", async () => {
      const res = await post(
        { staffId: "staff-B" },
        { "x-user-role": "nurse", "x-staff-id": "staff-A" },
      );
      expect(res.status).toBe(201);
      expect(capturedInserts[0].staffId).toBe("staff-A");
      // The first lookup is the overlap check: it filters on staff A, not B.
      expect(capturedWhere[0]).toEqual({ _eq: ["sl$staffId", "staff-A"] });
    });
  });

  describe("dates (N3)", () => {
    it("rejects an end date before the start date", async () => {
      const res = await post({
        startDate: "2026-06-22",
        endDate: "2026-06-21",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "End date must be on or after start date.",
      });
      expect(capturedInserts).toHaveLength(0);
    });

    it("rejects missing or malformed dates", async () => {
      const res = await post({ startDate: "June 20" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Start and end dates are required.",
      });
      const res2 = await post({ endDate: undefined });
      expect(res2.status).toBe(400);
      expect(capturedInserts).toHaveLength(0);
    });

    it("rejects a nurse's request that started 3 days ago", async () => {
      const res = await post({
        startDate: "2026-06-12",
        endDate: "2026-06-20",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "Time off cannot be requested for a date that has already passed.",
      });
      expect(capturedInserts).toHaveLength(0);
    });

    it("accepts a nurse's request starting on the server's today", async () => {
      const res = await post({
        startDate: SERVER_TODAY,
        endDate: SERVER_TODAY,
      });
      expect(res.status).toBe(201);
    });

    it("accepts a nurse's request starting on the server's yesterday (time-zone allowance)", async () => {
      const res = await post({
        startDate: "2026-06-14",
        endDate: "2026-06-14",
      });
      expect(res.status).toBe(201);
    });

    it("lets a manager record leave that started 3 days ago", async () => {
      const res = await post(
        { startDate: "2026-06-12", endDate: "2026-06-14" },
        MANAGER,
      );
      expect(res.status).toBe(201);
    });
  });

  describe("overlap (N4)", () => {
    const existing = (status: string, startDate: string, endDate: string) => ({
      id: "leave-old",
      staffId: "staff-001",
      status,
      startDate,
      endDate,
    });

    it("refuses a request that overlaps a pending one", async () => {
      mockExistingAll.mockReturnValue([
        existing("pending", "2026-06-19", "2026-06-20"),
      ]);
      const res = await post({});
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error:
          "There is already a time-off request for these dates (Fri, Jun 19 – Sat, Jun 20, pending).",
      });
      expect(capturedInserts).toHaveLength(0);
    });

    it("refuses a request that overlaps an approved one", async () => {
      mockExistingAll.mockReturnValue([
        existing("approved", "2026-06-21", "2026-06-25"),
      ]);
      const res = await post({});
      expect(res.status).toBe(409);
      expect(capturedInserts).toHaveLength(0);
    });

    it("does not count a denied request", async () => {
      mockExistingAll.mockReturnValue([
        existing("denied", "2026-06-20", "2026-06-21"),
      ]);
      const res = await post({});
      expect(res.status).toBe(201);
    });

    it("allows a request that starts the day after an existing one ends", async () => {
      mockExistingAll.mockReturnValue([
        existing("approved", "2026-06-18", "2026-06-19"),
      ]);
      const res = await post({
        startDate: "2026-06-20",
        endDate: "2026-06-22",
      });
      expect(res.status).toBe(201);
    });

    it("also applies to a manager's entry", async () => {
      mockExistingAll.mockReturnValue([
        existing("pending", "2026-06-20", "2026-06-21"),
      ]);
      const res = await post({}, MANAGER);
      expect(res.status).toBe(409);
    });
  });
});
