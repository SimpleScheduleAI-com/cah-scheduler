"use client";

import { useEffect, useState, useCallback } from "react";
import { countOf } from "@/lib/text/count";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { isPracticeSwap, SwapTable } from "@/components/swaps/swap-table";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import { ConfirmRealActionDialog } from "@/components/ui/confirm-real-action-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { ApprovalPreview } from "@/components/swaps/approval-preview";
import { DenySwapDialog } from "@/components/swaps/deny-swap-dialog";
import { approvalWindow } from "@/lib/swap/approval-window";
import {
  denialNotes,
  swapStanding,
  type NotAgreed,
} from "@/lib/swap/swap-agreement";

interface SwapRequest {
  id: string;
  requestingStaffId: string;
  targetStaffId: string | null;
  requestingAssignmentId: string;
  targetAssignmentId: string | null;
  status: "pending" | "approved" | "denied" | "cancelled";
  notes: string | null;
  validationNotes: string | null;
  denialReason: string | null;
  requestor: { firstName: string; lastName: string } | null;
  target: { firstName: string; lastName: string } | null;
  /** Which of the two the app cannot tell anything. */
  noSignIn?: string[];
  requestorShiftDate: string | null;
  targetShiftDate: string | null;
  /** Its schedule still counts. */
  counted: boolean;
  createdAt: string;
}

interface SwapViolation {
  staffId: string;
  staffName: string;
  ruleId: string;
  severity: "hard";
  description: string;
}

const fullName = (p: { firstName: string; lastName: string } | null) =>
  p ? `${p.firstName} ${p.lastName}` : null;

export default function SwapsPage() {
  const { addToast } = useToast();
  const { practice } = useOnboarding();
  const practiceActive = !!practice?.active;
  const [swapRequests, setSwapRequests] = useState<SwapRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<
    "all" | "pending" | "approved" | "denied"
  >("all");

  // Guard: acting on a REAL swap while the tutorial is active asks first.
  const [confirmRealOpen, setConfirmRealOpen] = useState(false);
  const [pendingRealAction, setPendingRealAction] = useState<
    (() => void) | null
  >(null);

  // Two-step approve: pre-validation confirmation dialog
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmSwapId, setConfirmSwapId] = useState<string | null>(null);
  const [confirmValidating, setConfirmValidating] = useState(false);
  const [confirmViolations, setConfirmViolations] = useState<SwapViolation[]>(
    [],
  );
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmValid, setConfirmValid] = useState(false);
  const [confirmOpenRequest, setConfirmOpenRequest] = useState(false);
  const [confirmEffects, setConfirmEffects] = useState<string[]>([]);
  const [confirmNotes, setConfirmNotes] = useState<string[]>([]);
  // Whose agreement the swap still needs.
  const [confirmNotAgreed, setConfirmNotAgreed] = useState<NotAgreed | null>(
    null,
  );
  const [confirmApproving, setConfirmApproving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setSwapRequests(await fetchJson<SwapRequest[]>("/api/swap-requests"));
    } catch {
      setLoadError(
        "Couldn't load swap requests. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // True while a denial is being saved: the buttons are off.
  const [denying, setDenying] = useState(false);
  // The request about to be denied, and why the last try failed.
  const [denyTarget, setDenyTarget] = useState<SwapRequest | null>(null);
  const [denyError, setDenyError] = useState<string | null>(null);

  useAutoRefresh({
    load: () => fetchJson<SwapRequest[]>("/api/swap-requests"),
    apply: (rows) => {
      setSwapRequests(rows);
      setLoadError(null);
    },
    busy: loading || confirmApproving || denying,
  });

  // Step 1: Approve clicked — run pre-validation and open confirmation dialog
  async function handleApproveClick(id: string) {
    setConfirmSwapId(id);
    setConfirmViolations([]);
    setConfirmError(null);
    setConfirmValid(false);
    setConfirmOpenRequest(false);
    setConfirmEffects([]);
    setConfirmNotes([]);
    setConfirmNotAgreed(null);
    setConfirmValidating(true);
    setConfirmDialogOpen(true);

    try {
      const res = await fetch(`/api/swap-requests/${id}/validate`);
      const data = await res.json();
      setConfirmValidating(false);

      if (!res.ok) {
        setConfirmError(
          data.error ?? "An unexpected error occurred during validation.",
        );
        return;
      }

      setConfirmValid(data.valid);
      setConfirmViolations(data.violations ?? []);
      setConfirmOpenRequest(data.openRequest ?? false);
      setConfirmEffects(data.effects ?? []);
      setConfirmNotes(data.notes ?? []);
      setConfirmNotAgreed(data.notAgreed ?? null);
      if (!data.valid && data.error) {
        setConfirmError(data.error);
      }
    } catch {
      setConfirmValidating(false);
      setConfirmError(
        "Could not reach the validation service. Please try again.",
      );
    }
  }

  // Step 2: Manager confirmed — execute the actual approval
  async function handleConfirmApprove() {
    if (!confirmSwapId) return;
    setConfirmApproving(true);
    let res: Response | null = null;
    let data: { violations?: SwapViolation[] } = {};
    try {
      res = await fetch(`/api/swap-requests/${confirmSwapId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "approved" }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      // No answer: handled as a failure below.
    }
    setConfirmApproving(false);
    // Refused: say why in the window that is still open, and show the list as
    // it is now.
    if (!res?.ok) {
      setConfirmValid(false);
      if (data.violations?.length) setConfirmViolations(data.violations);
      else
        setConfirmError(
          errorTextFrom(
            data,
            "The swap could not be approved. Please try again.",
          ),
        );
      fetchData();
      return;
    }
    setConfirmDialogOpen(false);
    const req = swapRequests.find((r) => r.id === confirmSwapId);
    if (req) {
      const reqName = req.requestor
        ? `${req.requestor.firstName} ${req.requestor.lastName}`
        : "Staff";
      addToast({
        title: "Swap approved",
        description: `${reqName}'s swap request`,
        variant: "success",
      });
    }
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  async function handleDeny(reason: string) {
    if (denying || !denyTarget) return;
    setDenying(true);
    setDenyError(null);
    try {
      await deny(denyTarget.id, reason);
    } finally {
      setDenying(false);
    }
  }

  async function deny(id: string, reason: string) {
    let validationNotes: string | undefined;
    try {
      const vRes = await fetch(`/api/swap-requests/${id}/validate`);
      const vData = await vRes.json();
      if (Array.isArray(vData.violations) && vData.violations.length > 0) {
        validationNotes = denialNotes(vData.violations);
      }
    } catch {
      // validation failure does not block the denial
    }
    const req = swapRequests.find((r) => r.id === id);
    const res = await fetch(`/api/swap-requests/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "denied",
        validationNotes,
        denialReason: reason || undefined,
      }),
    }).catch(() => null);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      setDenyError(
        errorTextFrom(data, "The swap could not be denied. Try again."),
      );
      fetchData();
      return;
    }
    setDenyTarget(null);
    if (req) {
      const reqName = req.requestor
        ? `${req.requestor.firstName} ${req.requestor.lastName}`
        : "Staff";
      addToast({
        title: "Swap denied",
        description: `${reqName}'s swap request`,
        variant: "warning",
      });
    }
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  // While practice is active, acting on a NON-practice (real) swap confirms first.
  function guardRealAction(req: SwapRequest, act: () => void) {
    if (practiceActive && !isPracticeSwap(req)) {
      setPendingRealAction(() => act);
      setConfirmRealOpen(true);
      return;
    }
    act();
  }

  const filteredRequests =
    filter === "all"
      ? swapRequests
      : swapRequests.filter((r) => r.status === filter);

  const standingCount = (standing: "ready" | "waiting") =>
    swapRequests.filter(
      (r) => r.counted && swapStanding(r, "manager").standing === standing,
    ).length;
  const readyCount = standingCount("ready");
  const waitingCount = standingCount("waiting");
  const pendingCount = readyCount + waitingCount;
  const approval = approvalWindow({
    validating: confirmValidating,
    error: confirmError,
    violations: confirmViolations.length,
    valid: confirmValid,
    openRequest: confirmOpenRequest,
    waiting: confirmNotAgreed !== null,
  });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Shift Swap Requests</h1>
          <p className="mt-1 text-muted-foreground">
            {countOf(swapRequests.length, "request")} in total: {readyCount}{" "}
            ready for your decision, {waitingCount} waiting for a nurse to agree
          </p>
        </div>
        <p className="text-sm text-muted-foreground sm:max-w-xs">
          Nurses ask for and agree to swaps on their own pages. A swap comes
          here when both have agreed.
        </p>
      </div>

      <GuideNudge />

      <div className="mb-4 flex flex-wrap gap-2">
        {(["all", "pending", "approved", "denied"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
            {f === "pending" && pendingCount > 0 && (
              <Badge variant="secondary" className="ml-2">
                {pendingCount}
              </Badge>
            )}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Swap Requests</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={fetchData}>
                Try again
              </Button>
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="rounded-lg border-2 border-dashed border-muted p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-muted-foreground"
                >
                  <path d="M8 3 4 7l4 4" />
                  <path d="M4 7h16" />
                  <path d="m16 21 4-4-4-4" />
                  <path d="M20 17H4" />
                </svg>
              </div>
              <p className="font-medium">
                {filter === "all"
                  ? "No swap requests"
                  : `No ${filter} swap requests`}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {filter === "pending"
                  ? "No swaps awaiting review."
                  : filter === "all"
                    ? "When two nurses want to trade shifts, the request lands here — compliance rules are checked automatically."
                    : "Swap requests will appear here once submitted."}
              </p>
            </div>
          ) : (
            <SwapTable
              rows={filteredRequests}
              saving={denying}
              onReview={(req) =>
                guardRealAction(req, () => handleApproveClick(req.id))
              }
              onDeny={(req) =>
                guardRealAction(req, () => {
                  setDenyError(null);
                  setDenyTarget(req);
                })
              }
            />
          )}
        </CardContent>
      </Card>

      {denyTarget && (
        <DenySwapDialog
          key={denyTarget.id}
          requester={{
            name: fullName(denyTarget.requestor) ?? "The nurse",
            canSignIn: !denyTarget.noSignIn?.includes(
              denyTarget.requestingStaffId,
            ),
          }}
          colleague={
            denyTarget.targetStaffId
              ? {
                  name: fullName(denyTarget.target) ?? "the colleague",
                  canSignIn: !denyTarget.noSignIn?.includes(
                    denyTarget.targetStaffId,
                  ),
                }
              : null
          }
          saving={denying}
          error={denyError}
          onCancel={() => setDenyTarget(null)}
          onConfirm={handleDeny}
        />
      )}

      {/* Pre-validation Confirmation Dialog */}
      <Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{approval.title}</DialogTitle>
            <DialogDescription>{approval.description}</DialogDescription>
          </DialogHeader>

          {confirmValidating && (
            <p className="text-sm text-muted-foreground">Validating…</p>
          )}

          {!confirmValidating && !confirmError && confirmNotAgreed && (
            <Alert className="border-amber-500 bg-amber-50 dark:bg-amber-950/20">
              <AlertTitle className="line-clamp-none">
                {confirmNotAgreed.message}
              </AlertTitle>
            </Alert>
          )}

          {!confirmValidating && confirmViolations.length > 0 && (
            <div className="space-y-3">
              {confirmViolations.map((v, i) => (
                <Alert key={i} variant="destructive">
                  <AlertTitle className="capitalize">
                    {v.ruleId.replace(/-/g, " ")}
                  </AlertTitle>
                  <AlertDescription>{v.description}</AlertDescription>
                </Alert>
              ))}
            </div>
          )}

          {approval.showPreview && (
            <ApprovalPreview
              openRequest={confirmOpenRequest}
              effects={confirmEffects}
              notes={confirmNotes}
            />
          )}

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button
              variant="outline"
              onClick={() => setConfirmDialogOpen(false)}
            >
              {approval.canApprove || confirmValidating ? "Cancel" : "Close"}
            </Button>
            {approval.canApprove && (
              <Button
                onClick={handleConfirmApprove}
                disabled={confirmApproving}
              >
                {confirmApproving ? "Approving…" : "Confirm Approval"}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmRealActionDialog
        open={confirmRealOpen}
        onOpenChange={(open) => {
          setConfirmRealOpen(open);
          if (!open) setPendingRealAction(null);
        }}
        kind="swap"
        onConfirm={() => {
          pendingRealAction?.();
          setPendingRealAction(null);
        }}
      />
    </div>
  );
}
