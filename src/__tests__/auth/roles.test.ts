/**
 * Unit tests for src/lib/auth/roles.ts — pure authorization matrix.
 */
import { describe, it, expect } from "vitest";
import { authorize, isNursePortalRequest } from "@/lib/auth/roles";

describe("authorize — nurse allow-list", () => {
  const allow: [string, string][] = [
    ["/api/staff/staff-1/schedule", "GET"],
    ["/api/staff-leave", "GET"],
    ["/api/staff-leave", "POST"],
    ["/api/callouts", "POST"],
    ["/api/swap-requests", "GET"],
    ["/api/swap-requests", "POST"],
    // A nurse may PUT a single swap (accept/decline one targeting them); the
    // handler enforces target-ownership + pending + action.
    ["/api/swap-requests/sr-1", "PUT"],
    ["/api/prn-availability", "GET"],
    ["/api/prn-availability", "POST"],
    // A nurse may withdraw her own pending request; the handler enforces
    // "her own" and "still pending".
    ["/api/staff-leave/leave-1", "DELETE"],
    ["/api/auth/me", "GET"],
    ["/api/auth/login", "POST"],
    // Nurse self-service surface (/api/my/*): each handler scopes to self.
    ["/api/my/swap-options", "GET"],
    ["/api/my/notifications", "GET"],
    ["/api/my/notifications", "PUT"],
  ];

  it.each(allow)("allows nurse %s %s", (path, method) => {
    expect(authorize(path, method, "nurse")).toBe("allow");
  });
});

describe("authorize — nurse denies", () => {
  const deny: [string, string][] = [
    // Mutating manager routes
    ["/api/scenarios/generate", "POST"],
    ["/api/scenarios", "POST"],
    ["/api/scenarios/scen-1", "PUT"],
    // A whole schedule shows coworkers' names and overtime flags; a nurse
    // reads only her own published shifts (/api/staff/[id]/schedule).
    ["/api/schedules", "GET"],
    ["/api/schedules/sched-1", "GET"],
    ["/api/schedules", "POST"],
    ["/api/schedules/sched-1", "PUT"],
    ["/api/schedules/sched-1", "POST"],
    ["/api/staff", "GET"],
    ["/api/staff", "POST"],
    ["/api/staff/staff-1", "GET"],
    ["/api/import", "POST"],
    ["/api/rules", "GET"],
    ["/api/rules/rule-1", "PUT"],
    ["/api/units", "GET"],
    ["/api/census", "POST"],
    ["/api/shift-definitions", "POST"],
    ["/api/holidays", "POST"],
    ["/api/evaluate", "POST"],
    ["/api/open-shifts", "POST"],
    ["/api/open-shifts/os-1", "PUT"],
    ["/api/audit", "GET"],
    ["/api/analytics", "GET"],
    ["/api/dashboard", "GET"],
    ["/api/notifications", "GET"],
    ["/api/assignments", "POST"],
    ["/api/practice-examples", "POST"],
    // Method mismatches on nurse-readable collections
    ["/api/staff-leave", "PUT"],
    ["/api/callouts", "GET"],
    ["/api/callouts/co-1", "PUT"],
    // A nurse may PUT the single swap (accept/decline) but not other methods on it.
    ["/api/swap-requests/sr-1", "GET"],
    ["/api/swap-requests/sr-1", "DELETE"],
    ["/api/swap-requests/sr-1/validate", "POST"],
    ["/api/prn-availability/prn-1", "PUT"],
    ["/api/staff-leave/leave-1", "PUT"],
    ["/api/staff/staff-1/schedule", "POST"],
    ["/api/schedules/sched-1/assignments", "GET"],
  ];

  it.each(deny)("denies nurse %s %s", (path, method) => {
    expect(authorize(path, method, "nurse")).toBe("deny");
  });
});

describe("authorize — nurse page rules", () => {
  it("allows /my and /login", () => {
    expect(authorize("/my", "GET", "nurse")).toBe("allow");
    expect(authorize("/my/schedule", "GET", "nurse")).toBe("allow");
    expect(authorize("/login", "GET", "nurse")).toBe("allow");
  });

  it("denies manager pages", () => {
    expect(authorize("/", "GET", "nurse")).toBe("deny");
    expect(authorize("/dashboard", "GET", "nurse")).toBe("deny");
    expect(authorize("/staff", "GET", "nurse")).toBe("deny");
    expect(authorize("/settings/units", "GET", "nurse")).toBe("deny");
  });
});

describe("authorize — manager allow-all", () => {
  const samples: [string, string][] = [
    ["/api/scenarios/generate", "POST"],
    ["/api/staff", "DELETE"],
    ["/api/import", "POST"],
    ["/api/audit", "GET"],
    ["/dashboard", "GET"],
    ["/", "GET"],
    ["/api/schedules/sched-1", "PUT"],
    // Managers also reach the nurse self-service surface.
    ["/api/my/swap-options", "GET"],
    ["/api/my/notifications", "GET"],
    ["/api/my/notifications", "PUT"],
  ];

  it.each(samples)("allows manager %s %s", (path, method) => {
    expect(authorize(path, method, "manager")).toBe("allow");
  });
});

describe("isNursePortalRequest", () => {
  const HOST = "demo.example.com";
  const ORIGIN = `https://${HOST}`;
  const cases: [string, string | null, boolean][] = [
    // The nurse surface itself, whatever the referer.
    ["/my", null, true],
    ["/my/leave", null, true],
    ["/api/my", null, true],
    ["/api/my/notifications", `${ORIGIN}/dashboard`, true],
    // Shared APIs: the page that called them decides.
    ["/api/staff-leave", `${ORIGIN}/my`, true],
    ["/api/staff-leave", `${ORIGIN}/my/leave`, true],
    ["/api/staff-leave", `${ORIGIN}/my/leave?tab=1`, true],
    ["/api/staff-leave", `${ORIGIN}/leave`, false],
    ["/api/staff-leave", `${ORIGIN}/mystery`, false],
    ["/api/staff-leave", "https://evil.example/my", false],
    // The host decides, port included; the scheme does not.
    ["/api/staff-leave", "http://demo.example.com/my", true],
    ["/api/staff-leave", "https://demo.example.com:8443/my", false],
    ["/api/staff-leave", null, false],
    ["/api/staff-leave", "", false],
    ["/api/staff-leave", "not a url", false],
    // Pages are decided by their own path only.
    ["/dashboard", `${ORIGIN}/my`, false],
    ["/mystery", null, false],
    ["/api/mystery", null, false],
  ];

  it.each(cases)("%s with referer %s → %s", (pathname, referer, expected) => {
    expect(isNursePortalRequest(pathname, referer, HOST)).toBe(expected);
  });
});
