/**
 * Tests for POST /api/swap-requests — a request must name real, assigned shifts
 * that belong to the people it says they belong to. A nurse may not ask to
 * swap another nurse's shift; the same checks apply to a manager's entry.
 *
 * Same mock strategy as approve-stale-assignment.test.ts: no real SQLite.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const assignments = vi.hoisted(
  () => ({}) as Record<string, Record<string, unknown>>,
);
const capturedInserts = vi.hoisted(
  () => [] as { table: string; vals: Record<string, unknown> }[],
);

// Which schedule is real is read from a database (real-schedule-only.test.ts).
vi.mock("@/lib/schedules/current-db", () => ({
  comingRealWork: () => () => true,
  loadAllSchedules: () => [],
}));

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
  shiftSwapRequest: { _name: "swap", id: "sr$id" },
  assignment: { _name: "assignment", id: "a$id", shiftId: "a$shiftId" },
  shift: { _name: "shift", id: "sh$id", date: "sh$date" },
  staff: { _name: "staff", id: "st$id", firstName: "st$f", lastName: "st$l" },
  shiftDefinition: { _name: "definition", id: "d$id" },
  exceptionLog: { _name: "log" },
  notification: { _name: "notification" },
}));

vi.mock("@/lib/notifications/notify", () => ({
  insertNotification: vi.fn(),
  composeSwapRequested: vi.fn(() => ({})),
  composeSwapProposed: vi.fn(() => ({})),
}));

// The rules have their own tests (only-possible-swaps.test.ts).
vi.mock("@/lib/swap/swap-check", () => ({ swapRefusal: () => null }));

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: (table: { _name: string }) => {
        const query = {
          innerJoin: () => query,
          where: (cond: { _eq: [unknown, string] }) => ({
            // No other request is waiting here (that rule: swap-ownership.test.ts).
            all: () => [],
            get: () => {
              const id = cond._eq[1];
              if (table._name === "assignment") return assignments[id];
              if (table._name === "staff")
                return { firstName: "Jane", lastName: "Doe" };
              if (table._name === "shift") return { date: "2026-07-01" };
              return undefined;
            },
          }),
        };
        return query;
      },
    }),
    insert: (table: { _name: string }) => ({
      values: (vals: Record<string, unknown>) => {
        capturedInserts.push({ table: table._name, vals });
        return {
          returning: () => ({ get: () => ({ id: "sr-new", ...vals }) }),
          run: vi.fn(),
        };
      },
    }),
  },
}));

import { POST } from "@/app/api/swap-requests/route";

const NURSE = { "x-user-role": "nurse", "x-staff-id": "staff-A" };
const MANAGER = { "x-user-role": "manager" };

function post(
  body: Record<string, unknown>,
  headers: Record<string, string> = NURSE,
) {
  return POST(
    new Request("http://localhost/api/swap-requests", {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestingStaffId: "staff-A",
        requestingAssignmentId: "asg-A",
        ...body,
      }),
    }),
  );
}

const swapInserts = () => capturedInserts.filter((i) => i.table === "swap");

describe("POST /api/swap-requests — ownership and state of the shifts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedInserts.length = 0;
    for (const k of Object.keys(assignments)) delete assignments[k];
    assignments["asg-A"] = {
      id: "asg-A",
      staffId: "staff-A",
      status: "assigned",
      shiftId: "sh-1",
    };
    assignments["asg-B"] = {
      id: "asg-B",
      staffId: "staff-B",
      status: "assigned",
      shiftId: "sh-2",
    };
    assignments["asg-C"] = {
      id: "asg-C",
      staffId: "staff-C",
      status: "cancelled",
      shiftId: "sh-3",
    };
  });

  it("refuses a nurse naming another nurse's assignment as hers (403), no insert", async () => {
    const res = await post({ requestingAssignmentId: "asg-B" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "You can only ask to swap your own shift.",
    });
    expect(swapInserts()).toHaveLength(0);
  });

  it("refuses a nurse who names another nurse as the requester and her shift (403), no insert", async () => {
    // Header says nurse A; the body says requester B with B's own assignment.
    // Comparing against the body's id would let this through.
    const res = await post({
      requestingStaffId: "staff-B",
      requestingAssignmentId: "asg-B",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "You can only ask to swap your own shift.",
    });
    expect(swapInserts()).toHaveLength(0);
  });

  it("accepts a nurse's own assigned shift (201)", async () => {
    const res = await post({});
    expect(res.status).toBe(201);
    expect(swapInserts()).toHaveLength(1);
  });

  it("requires the shift to swap (400)", async () => {
    const res = await post({ requestingAssignmentId: undefined });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Choose the shift to swap." });
    expect(swapInserts()).toHaveLength(0);
  });

  it("404s when the shift does not exist", async () => {
    const res = await post({ requestingAssignmentId: "asg-nope" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "That shift was not found." });
  });

  it("refuses a cancelled shift (409)", async () => {
    assignments["asg-A"].status = "cancelled";
    const res = await post({});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "That shift can no longer be swapped.",
    });
    expect(swapInserts()).toHaveLength(0);
  });

  it("accepts a directed swap where the target shift is the colleague's (201)", async () => {
    const res = await post({
      targetAssignmentId: "asg-B",
      targetStaffId: "staff-B",
    });
    expect(res.status).toBe(201);
  });

  it("refuses a target shift that is not the named colleague's (400)", async () => {
    const res = await post({
      targetAssignmentId: "asg-B",
      targetStaffId: "staff-C",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "The other shift does not belong to that colleague.",
    });
    expect(swapInserts()).toHaveLength(0);
  });

  it("refuses a target shift with no colleague named (400)", async () => {
    const res = await post({ targetAssignmentId: "asg-B" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "The other shift does not belong to that colleague.",
    });
  });

  it("404s when the target shift does not exist", async () => {
    const res = await post({
      targetAssignmentId: "asg-nope",
      targetStaffId: "staff-B",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "That shift was not found." });
  });

  it("refuses a target shift that is cancelled (409)", async () => {
    const res = await post({
      targetAssignmentId: "asg-C",
      targetStaffId: "staff-C",
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "That shift can no longer be swapped.",
    });
  });

  it("refuses a swap with herself (400)", async () => {
    assignments["asg-A2"] = {
      id: "asg-A2",
      staffId: "staff-A",
      status: "assigned",
      shiftId: "sh-4",
    };
    const res = await post({
      targetAssignmentId: "asg-A2",
      targetStaffId: "staff-A",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Choose a colleague other than yourself.",
    });
  });

  it("still lets a manager create a swap with a correct pair (201)", async () => {
    const res = await post(
      { targetAssignmentId: "asg-B", targetStaffId: "staff-B" },
      MANAGER,
    );
    expect(res.status).toBe(201);
    expect(swapInserts()[0].vals).toMatchObject({
      requestingStaffId: "staff-A",
      requestingAssignmentId: "asg-A",
      targetAssignmentId: "asg-B",
      targetStaffId: "staff-B",
    });
  });

  it("refuses a manager's mismatched pair too (403)", async () => {
    const res = await post({ requestingAssignmentId: "asg-B" }, MANAGER);
    expect(res.status).toBe(403);
  });
});
