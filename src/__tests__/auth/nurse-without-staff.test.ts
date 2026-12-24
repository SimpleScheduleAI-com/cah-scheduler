/**
 * A nurse session with no x-staff-id (a sign-in not linked to a staff record)
 * is refused by every nurse-reachable handler that used to fall back to the
 * staff id in the body or query. A manager (or sign-in off: no headers at all)
 * is unchanged.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { nurseWithoutStaff } from "@/lib/auth/nurse-scope";

const calls = vi.hoisted(() => ({ select: 0, insert: 0 }));

vi.mock("@/db", () => {
  // Every query is a chain that ends in an empty result.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = new Proxy(() => undefined, {
    get: (_t, prop) => {
      if (prop === "all") return () => [];
      if (prop === "get") return () => ({ id: "row-1", staffId: "staff-B" });
      if (prop === "run") return () => undefined;
      return () => q;
    },
  });
  return {
    db: {
      select: () => {
        calls.select++;
        return q;
      },
      selectDistinct: () => q,
      insert: () => {
        calls.insert++;
        return q;
      },
      update: () => {
        calls.insert++;
        return q;
      },
      transaction: (fn: () => unknown) => fn(),
    },
  };
});

import {
  GET as leaveGET,
  POST as leavePOST,
} from "@/app/api/staff-leave/route";
import {
  GET as swapGET,
  POST as swapPOST,
} from "@/app/api/swap-requests/route";
import { POST as prnPOST } from "@/app/api/prn-availability/route";

const NO_STAFF = { "x-user-role": "nurse" };
const MANAGER_NO_STAFF = { "x-user-role": "manager" };
const SIGN_IN_OFF = {};

function req(method: string, headers: Record<string, string>) {
  const body =
    method === "POST"
      ? JSON.stringify({
          staffId: "staff-B",
          requestingStaffId: "staff-B",
          requestingAssignmentId: "asg-B",
          leaveType: "vacation",
          startDate: "2030-01-01",
          endDate: "2030-01-02",
          availableDates: ["2030-01-01"],
        })
      : undefined;
  return new Request("http://localhost/api/x?staffId=staff-B", {
    method,
    headers,
    body,
  });
}

const handlers: [string, (r: Request) => Promise<Response>, string][] = [
  ["GET /api/staff-leave", leaveGET, "GET"],
  ["POST /api/staff-leave", leavePOST, "POST"],
  ["GET /api/swap-requests", swapGET, "GET"],
  ["POST /api/swap-requests", swapPOST, "POST"],
  ["POST /api/prn-availability", prnPOST, "POST"],
];

describe("nurseWithoutStaff", () => {
  it("is true only for a nurse with no x-staff-id", () => {
    expect(nurseWithoutStaff(req("GET", NO_STAFF))).toBe(true);
    expect(
      nurseWithoutStaff(
        req("GET", { "x-user-role": "nurse", "x-staff-id": "staff-A" }),
      ),
    ).toBe(false);
    expect(nurseWithoutStaff(req("GET", MANAGER_NO_STAFF))).toBe(false);
    expect(nurseWithoutStaff(req("GET", SIGN_IN_OFF))).toBe(false);
  });
});

describe.each(handlers)(
  "%s — nurse with no staff record",
  (_n, handler, method) => {
    beforeEach(() => {
      calls.select = 0;
      calls.insert = 0;
    });

    it("is refused with 403 and reads or writes nothing", async () => {
      const res = await handler(req(method, NO_STAFF));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: "Your sign-in is not linked to a staff record.",
      });
      expect(calls.select).toBe(0);
      expect(calls.insert).toBe(0);
    });

    it("is unchanged for a manager and for sign-in off", async () => {
      // Not refused for want of a staff record (the handler goes on to do its
      // own work; whatever it answers, it is not this refusal).
      for (const headers of [MANAGER_NO_STAFF, SIGN_IN_OFF]) {
        const res = await handler(req(method, headers));
        const body = (await res.json()) as { error?: string };
        expect(body.error).not.toBe(
          "Your sign-in is not linked to a staff record.",
        );
      }
    });
  },
);
