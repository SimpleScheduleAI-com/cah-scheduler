/** A denied request on the nurse's Time off page says why. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  LeaveRequestCard,
  type LeaveRequest,
} from "@/components/nurse/leave-request-card";

const render = (over: Partial<LeaveRequest>) =>
  renderToStaticMarkup(
    createElement(LeaveRequestCard, {
      request: {
        id: "l1",
        leaveType: "vacation",
        startDate: "2026-03-20",
        endDate: "2026-03-21",
        status: "denied",
        reason: "Family trip",
        denialReason: "Too many off that week",
        submittedAt: null,
        createdAt: null,
        ...over,
      },
      withdrawing: false,
      onWithdraw: () => {},
    }),
  );

describe("LeaveRequestCard", () => {
  it("shows the manager's reason on a denied request", () => {
    const html = render({});
    expect(html).toContain("Why it was denied: Too many off that week");
    expect(html).toContain("Family trip");
    expect(html).not.toContain("Withdraw");
  });

  it("shows no reason line when there is none, or when it was not denied", () => {
    expect(render({ denialReason: null })).not.toContain("Why it was denied");
    for (const status of ["pending", "approved"] as const)
      expect(render({ status })).not.toContain("Why it was denied");
  });

  it("reads Cancelled, with the reason, for leave that was approved first", () => {
    const html = render({
      approvedAt: "2026-03-01T10:00:00.000Z",
      denialReason: "Trip called off",
    });
    expect(html).toContain("Cancelled");
    expect(html).toContain("Why it was cancelled: Trip called off");
    expect(html).not.toContain("denied");
  });

  it("offers Withdraw on a waiting request only", () => {
    expect(render({ status: "pending" })).toContain("Withdraw");
    expect(render({ status: "approved" })).not.toContain("Withdraw");
  });
});
