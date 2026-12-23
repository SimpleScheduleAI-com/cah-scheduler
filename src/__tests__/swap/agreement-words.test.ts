/**
 * Where a swap request stands, in the words both pages show, and what the
 * manager's window offers.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgreementPanel } from "@/components/swaps/agreement-panel";
import {
  NOBODY_AGREED_NOTE,
  askedToAgree,
  denialText,
  swapStanding,
} from "@/lib/swap/swap-agreement";
import { approvalWindow } from "@/lib/swap/approval-window";

const ACCEPTED = "Accepted by target nurse Bea Hill on 2026-03-01";
const swap = (over: Record<string, unknown> = {}) => ({
  status: "pending" as const,
  requestingStaffId: "ann",
  targetStaffId: "bea" as string | null,
  targetAssignmentId: "b1" as string | null,
  validationNotes: null as string | null,
  denialReason: null as string | null,
  requestor: { firstName: "Ann", lastName: "Lee" },
  target: { firstName: "Bea", lastName: "Hill" },
  ...over,
});
const open = swap({
  targetStaffId: null,
  targetAssignmentId: null,
  target: null,
});

describe("where a request stands", () => {
  it.each([
    ["not answered", swap(), "waiting", "Waiting for Bea Hill to agree"],
    [
      "entered by the manager, nobody answered",
      swap({ validationNotes: NOBODY_AGREED_NOTE }),
      "waiting",
      "Waiting for Ann Lee and Bea Hill to agree",
    ],
    [
      "both agreed",
      swap({ validationNotes: ACCEPTED }),
      "ready",
      "Both agreed: ready for your decision",
    ],
    ["open", open, "ready", "Ready for your decision"],
    [
      "declined",
      swap({ status: "denied", denialReason: "Bea Hill declined the swap" }),
      "decided",
      "Bea Hill declined",
    ],
    [
      "declined before this version",
      swap({ status: "denied", denialReason: "Declined by Bea Hill" }),
      "decided",
      "Bea Hill declined",
    ],
    [
      "denied by the manager",
      swap({ status: "denied", denialReason: "Too short" }),
      "decided",
      "Denied",
    ],
    ["approved", swap({ status: "approved" }), "decided", "Approved"],
  ])("%s", (_name, request, standing, text) => {
    expect(swapStanding(request, "manager")).toEqual({ standing, text });
  });

  it("tells a nurse whose turn it is, never that the decision is hers", () => {
    expect(swapStanding(swap(), "nurse").text).toBe(
      "Waiting for Bea Hill to agree",
    );
    expect(
      swapStanding(swap({ validationNotes: ACCEPTED }), "nurse").text,
    ).toBe("Both agreed: waiting for your manager");
    expect(swapStanding(open, "nurse").text).toBe("Waiting for your manager");
  });

  it("asks the colleague, and the other nurse only when the manager entered it", () => {
    expect(askedToAgree(swap(), "bea")).toEqual({
      side: "colleague",
      agreed: false,
    });
    expect(askedToAgree(swap({ validationNotes: ACCEPTED }), "bea")).toEqual({
      side: "colleague",
      agreed: true,
    });
    expect(askedToAgree(swap(), "ann")).toBeNull();
    expect(
      askedToAgree(swap({ validationNotes: NOBODY_AGREED_NOTE }), "ann"),
    ).toEqual({ side: "requester", agreed: false });
    expect(askedToAgree(swap(), "cat")).toBeNull();
  });

  it("never gives the record of an agreement as the reason for a denial", () => {
    const denied = { status: "denied" as const };
    expect(denialText(swap({ ...denied, validationNotes: ACCEPTED }))).toBe(
      null,
    );
    expect(
      denialText(swap({ ...denied, validationNotes: "No rest between" })),
    ).toBe("No rest between");
    expect(denialText(swap({ ...denied, denialReason: "Too short" }))).toBe(
      "Too short",
    );
  });
});

describe("the manager's window", () => {
  const notAgreed = {
    message:
      "Bea Hill has not agreed to this swap yet. It can be approved once Bea accepts.",
    waitingFor: [{ staffId: "bea", name: "Bea Hill" }],
  };
  const state = {
    validating: false,
    error: null as string | null,
    violations: 0,
    valid: true,
    openRequest: false,
    waiting: false,
  };

  it("offers Approve only when both agreed and no rule is broken", () => {
    expect(approvalWindow(state).canApprove).toBe(true);
    expect(approvalWindow({ ...state, openRequest: true }).canApprove).toBe(
      true,
    );
    for (const over of [
      { waiting: true, valid: false },
      { waiting: true },
      { violations: 1, valid: false },
      { error: "Try again", valid: false },
      { validating: true },
    ])
      expect(approvalWindow({ ...state, ...over }).canApprove).toBe(false);
  });

  it("while a nurse has not agreed it says so, and still shows the preview", () => {
    const shown = approvalWindow({ ...state, waiting: true, valid: false });
    expect(shown.title).toBe("Not Agreed Yet");
    expect(shown.showPreview).toBe(true);
    expect(shown.description).not.toContain("may take");
  });

  const html = (confirming: string | null) =>
    renderToStaticMarkup(
      createElement(AgreementPanel, {
        notAgreed,
        confirming,
        saving: false,
        onAsk: () => {},
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );

  it("lets the manager record her agreement, after a confirmation", () => {
    expect(html(null)).toContain(notAgreed.message);
    expect(html(null)).toContain("Record that Bea Hill agreed");
    expect(html(null)).not.toContain("told you so");
    expect(html("bea")).toContain("Only do this if Bea Hill told you so.");
    expect(html("bea")).toContain("Yes, Bea Hill agreed");
  });
});
