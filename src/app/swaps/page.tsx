"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { countOf } from "@/lib/text/count";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableActionsCell,
  TableActionsHead,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EntityHistoryDialog } from "@/components/ui/entity-history-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { format, parseISO } from "date-fns";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { StaffPicker } from "@/components/staff/staff-picker";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import {
  isPracticeText,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { ConfirmRealActionDialog } from "@/components/ui/confirm-real-action-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { SHIFT_GONE } from "@/lib/swap/shift-gone";
import { ApprovalPreview } from "@/components/swaps/approval-preview";
import { AgreementPanel } from "@/components/swaps/agreement-panel";
import type { SwapColleagues } from "@/lib/swap/swap-colleagues";
import { approvalWindow } from "@/lib/swap/approval-window";
import {
  denialNotes,
  denialText,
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

interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  homeUnit: string | null;
}

/** Empty-state copy for the assignment picker: per-diem staff legitimately
 * hold no rotation shifts, so "no assignments" needs the why, not a dead end. */
function noAssignmentsCopy(staffList: StaffMember[], staffId: string): string {
  const member = staffList.find((s) => s.id === staffId);
  return member?.employmentType === "per_diem"
    ? "Per-diem staff have no scheduled shifts to swap — they pick up open shifts instead."
    : "No upcoming assignments found — check that a published schedule covers the coming weeks.";
}

interface AssignmentOption {
  id: string;
  shiftId: string;
  scheduleId: string;
  isChargeNurse: boolean;
  status: string;
  date: string;
  shiftName: string;
  shiftType: string;
  startTime: string;
  endTime: string;
  scheduleName: string;
}

const statusColors: Record<
  string,
  "default" | "secondary" | "destructive" | "outline" | "warning"
> = {
  pending: "warning",
  approved: "default",
  denied: "destructive",
  cancelled: "outline",
};

function formatAssignmentLabel(a: AssignmentOption): string {
  return `${format(parseISO(a.date), "EEE, MMM d")} — ${a.shiftName} (${a.startTime}–${a.endTime})`;
}

/** A practice-seeded swap carries the "[PRACTICE]" marker in its notes. */
function isPracticeSwap(req: SwapRequest): boolean {
  return isPracticeText(req.notes);
}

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
  // Whose agreement the swap still needs, and the nurse whose yes the manager
  // is about to record.
  const [confirmNotAgreed, setConfirmNotAgreed] = useState<NotAgreed | null>(
    null,
  );
  const [recordingFor, setRecordingFor] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [confirmApproving, setConfirmApproving] = useState(false);

  // Log swap dialog state
  const [logDialogOpen, setLogDialogOpen] = useState(false);
  const [allStaff, setAllStaff] = useState<StaffMember[]>([]);
  const [requestingStaffId, setRequestingStaffId] = useState("");
  const [requestingAssignments, setRequestingAssignments] = useState<
    AssignmentOption[]
  >([]);
  const [requestingAssignmentId, setRequestingAssignmentId] = useState("");
  // Who can be named for the chosen shift; null until it is chosen and read.
  const [swapWith, setSwapWith] = useState<SwapColleagues | null>(null);
  const [swapWithFailed, setSwapWithFailed] = useState(false);
  const swapWithFor = useRef("");
  const [targetStaffId, setTargetStaffId] = useState("");
  const [targetAssignments, setTargetAssignments] = useState<
    AssignmentOption[]
  >([]);
  const [targetAssignmentId, setTargetAssignmentId] = useState("");
  const [swapNotes, setSwapNotes] = useState("");
  const [bothAgreed, setBothAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Why the last submit was refused, shown while the window is still open.
  const [submitError, setSubmitError] = useState<string | null>(null);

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

  useAutoRefresh({
    load: () => fetchJson<SwapRequest[]>("/api/swap-requests"),
    apply: (rows) => {
      setSwapRequests(rows);
      setLoadError(null);
    },
    busy: loading || confirmApproving || submitting || denying || recording,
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
    setRecordingFor(null);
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

  // The nurse told the manager that she agrees: save it, then look again.
  async function handleRecordAgreement(staffId: string) {
    if (!confirmSwapId) return;
    setRecording(true);
    const res = await fetch(`/api/swap-requests/${confirmSwapId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "record-agreement", staffId }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setRecording(false);
    fetchData();
    if (!res?.ok) {
      setRecordingFor(null);
      setConfirmError(
        errorTextFrom(data, "The agreement could not be saved. Try again."),
      );
      return;
    }
    await handleApproveClick(confirmSwapId);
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

  async function handleDeny(id: string) {
    if (denying) return;
    setDenying(true);
    try {
      await deny(id);
    } finally {
      setDenying(false);
    }
  }

  async function deny(id: string) {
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
      body: JSON.stringify({ status: "denied", validationNotes }),
    }).catch(() => null);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      addToast({
        title: "Could not deny swap",
        description: errorTextFrom(data, "Please try again."),
        variant: "error",
      });
      fetchData();
      return;
    }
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

  async function openLogDialog() {
    if (allStaff.length === 0) {
      const res = await fetch("/api/staff");
      const data = await res.json();
      setAllStaff(data);
    }
    setRequestingStaffId("");
    setRequestingAssignments([]);
    onRequestingShiftChange("");
    setSwapNotes("");
    setBothAgreed(false);
    setSubmitError(null);
    setLogDialogOpen(true);
  }

  async function onRequestingStaffChange(staffId: string) {
    setRequestingStaffId(staffId);
    onRequestingShiftChange("");
    if (!staffId) {
      setRequestingAssignments([]);
      return;
    }
    const res = await fetch(`/api/assignments?staffId=${staffId}`);
    const data = await res.json();
    setRequestingAssignments(data);
  }

  /** Another shift: who can be named for it is asked again. */
  async function onRequestingShiftChange(assignmentId: string) {
    swapWithFor.current = assignmentId;
    setRequestingAssignmentId(assignmentId);
    setBothAgreed(false);
    setTargetStaffId("");
    setTargetAssignments([]);
    setTargetAssignmentId("");
    setSwapWith(null);
    setSwapWithFailed(false);
    if (!assignmentId) return;
    const answer = await fetchJson<SwapColleagues>(
      `/api/swap-colleagues?assignmentId=${encodeURIComponent(assignmentId)}`,
    ).catch(() => null);
    if (swapWithFor.current !== assignmentId) return;
    setSwapWith(answer);
    setSwapWithFailed(answer === null);
  }

  async function onTargetStaffChange(staffId: string) {
    setTargetStaffId(staffId);
    setBothAgreed(false);
    setTargetAssignmentId("");
    if (!staffId || staffId === "none") {
      setTargetAssignments([]);
      return;
    }
    const res = await fetch(`/api/assignments?staffId=${staffId}`);
    const data: AssignmentOption[] = await res.json();
    const offered = swapWith?.colleagues.find((c) => c.staffId === staffId);
    setTargetAssignments(
      data.filter((a) => offered?.assignmentIds.includes(a.id)),
    );
  }

  // A colleague was chosen: the shift they give in return is part of the swap.
  const hasColleague = !!targetStaffId && targetStaffId !== "none";
  const missingColleagueShift = hasColleague && !targetAssignmentId;
  const nameOf = (id: string) => {
    const person = allStaff.find((s) => s.id === id);
    return person ? `${person.firstName} ${person.lastName}` : "the nurse";
  };

  async function handleSubmitSwap() {
    if (!requestingStaffId || !requestingAssignmentId || missingColleagueShift)
      return;
    const failed = "The request could not be saved. Please try again.";
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/swap-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestingStaffId,
          requestingAssignmentId,
          targetStaffId: hasColleague ? targetStaffId : null,
          targetAssignmentId: hasColleague ? targetAssignmentId : null,
          bothAgreed: hasColleague && bothAgreed,
          notes: swapNotes || null,
        }),
      });
      if (!res.ok) {
        // Keep the window and what was entered.
        setSubmitError(
          errorTextFrom(await res.json().catch(() => null), failed),
        );
        fetchData();
        return;
      }
    } catch {
      setSubmitError(failed);
      return;
    } finally {
      setSubmitting(false);
    }
    setLogDialogOpen(false);
    const reqStaff = allStaff.find((s) => s.id === requestingStaffId);
    const name = reqStaff
      ? `${reqStaff.firstName} ${reqStaff.lastName}`
      : "Staff";
    addToast({
      title: "Swap request logged",
      description:
        hasColleague && !bothAgreed
          ? `${name}'s request waits until both nurses agree`
          : `${name}'s request is ready for your decision`,
      variant: "success",
    });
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
        <Button onClick={openLogDialog}>Log Swap Request</Button>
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
            <Table stacked>
              <TableHeader>
                <TableRow>
                  <TableHead>Requesting Staff</TableHead>
                  <TableHead>Their Shift</TableHead>
                  <TableHead>Target Staff</TableHead>
                  <TableHead>Target Shift</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableActionsHead>Actions</TableActionsHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((req) => {
                  const isPractice = isPracticeSwap(req);
                  const { standing, text } = swapStanding(req, "manager");
                  // Said by the badge when a nurse declined.
                  const reason = text.endsWith(" declined")
                    ? null
                    : denialText(req);
                  return (
                    <TableRow
                      key={req.id}
                      className={
                        isPractice
                          ? "bg-amber-50 dark:bg-amber-950/20"
                          : undefined
                      }
                    >
                      <TableCell
                        label="Requesting Staff"
                        className="font-medium"
                      >
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {req.requestor?.firstName} {req.requestor?.lastName}
                          {isPractice && (
                            <Badge variant="default" className="text-xs">
                              Practice
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell label="Their Shift">
                        {req.requestorShiftDate
                          ? format(
                              parseISO(req.requestorShiftDate),
                              "MMM d, yyyy",
                            )
                          : SHIFT_GONE}
                      </TableCell>
                      <TableCell label="Target Staff">
                        {req.target ? (
                          `${req.target.firstName} ${req.target.lastName}`
                        ) : (
                          <span className="text-muted-foreground italic">
                            Open request
                          </span>
                        )}
                      </TableCell>
                      <TableCell label="Target Shift">
                        {req.targetShiftDate
                          ? format(parseISO(req.targetShiftDate), "MMM d, yyyy")
                          : req.targetAssignmentId
                            ? SHIFT_GONE
                            : "—"}
                      </TableCell>
                      <TableCell label="Status">
                        <Badge
                          variant={
                            standing === "waiting"
                              ? "outline"
                              : statusColors[req.status]
                          }
                          className="max-w-56 rounded-xl text-left whitespace-normal"
                        >
                          {text}
                        </Badge>
                        {reason && (
                          <p className="mt-1 min-w-40 text-xs break-words whitespace-normal text-muted-foreground">
                            {reason}
                          </p>
                        )}
                      </TableCell>
                      <TableCell
                        label="Notes"
                        className="min-w-40 break-words whitespace-normal"
                      >
                        {stripPracticeMarker(req.notes)}
                      </TableCell>
                      <TableActionsCell>
                        <div className="flex gap-1 items-center">
                          {req.status === "pending" && (
                            <>
                              <Button
                                size="sm"
                                variant={
                                  standing === "ready" ? "default" : "outline"
                                }
                                disabled={denying}
                                onClick={() =>
                                  guardRealAction(req, () =>
                                    handleApproveClick(req.id),
                                  )
                                }
                              >
                                {standing === "ready" ? "Approve" : "Review"}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={denying}
                                onClick={() =>
                                  guardRealAction(req, () => handleDeny(req.id))
                                }
                              >
                                Deny
                              </Button>
                            </>
                          )}
                          <EntityHistoryDialog
                            entityId={req.id}
                            entityType="swap_request"
                            title="Swap Request History"
                          />
                        </div>
                      </TableActionsCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Log Swap Request Dialog */}
      <Dialog open={logDialogOpen} onOpenChange={setLogDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Log Swap Request</DialogTitle>
            <DialogDescription>
              Use this only when both nurses have already agreed, for example by
              phone or on paper. Both are told. For a shift a nurse wants to
              give away, leave the colleague blank: an open request.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            {/* Requesting staff */}
            <div className="space-y-3">
              <h4 className="text-sm font-semibold">Requesting Staff</h4>
              <div className="space-y-1.5">
                <Label htmlFor="swap-requesting-staff">Staff member</Label>
                <StaffPicker
                  id="swap-requesting-staff"
                  label="Requesting staff member"
                  staff={allStaff}
                  value={requestingStaffId}
                  onChange={onRequestingStaffChange}
                  placeholder="Select staff…"
                />
              </div>

              {requestingStaffId && (
                <div className="space-y-1.5">
                  <Label>Shift to swap away</Label>
                  {requestingAssignments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {noAssignmentsCopy(allStaff, requestingStaffId)}
                    </p>
                  ) : (
                    <Select
                      value={requestingAssignmentId}
                      onValueChange={onRequestingShiftChange}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select assignment…" />
                      </SelectTrigger>
                      <SelectContent>
                        {requestingAssignments.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {formatAssignmentLabel(a)}
                            {a.isChargeNurse ? " ★ Charge" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )}
            </div>

            {/* Target staff (optional) */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-sm font-semibold">Swap with</h4>
              <div className="space-y-1.5">
                <Label htmlFor="swap-target-staff">Staff member</Label>
                <StaffPicker
                  id="swap-target-staff"
                  label="Target staff member"
                  staff={allStaff.filter((s) =>
                    swapWith?.colleagues.some((c) => c.staffId === s.id),
                  )}
                  disabled={!requestingAssignmentId}
                  value={targetStaffId}
                  onChange={onTargetStaffChange}
                  placeholder="Open request, no colleague"
                  noneOption={{
                    id: "none",
                    label: "Open request, no colleague",
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  {!requestingAssignmentId
                    ? "Choose the shift to swap away first."
                    : swapWithFailed
                      ? "The list could not be loaded. Choose the shift again."
                      : !swapWith
                        ? "Loading…"
                        : (swapWith.nobody ??
                          "Only staff trained for the unit, with a shift that could be swapped.")}
                </p>
              </div>

              {targetStaffId && targetStaffId !== "none" && (
                <div className="space-y-1.5">
                  <Label>Shift to swap into</Label>
                  {targetAssignments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {noAssignmentsCopy(allStaff, targetStaffId)}
                    </p>
                  ) : (
                    <Select
                      value={targetAssignmentId}
                      onValueChange={setTargetAssignmentId}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select assignment…" />
                      </SelectTrigger>
                      <SelectContent>
                        {targetAssignments.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {formatAssignmentLabel(a)}
                            {a.isChargeNurse ? " ★ Charge" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {missingColleagueShift && (
                    <p className="text-sm text-muted-foreground">
                      Choose the shift they give in return, or switch to an open
                      request.
                    </p>
                  )}
                </div>
              )}
            </div>

            {hasColleague && requestingStaffId && (
              <div className="space-y-1.5 border-t pt-4">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0"
                    checked={bothAgreed}
                    onChange={(e) => setBothAgreed(e.target.checked)}
                  />
                  <span>
                    {`Both ${nameOf(requestingStaffId)} and ${nameOf(targetStaffId)} have agreed to this swap`}
                  </span>
                </label>
                <p className="text-sm text-muted-foreground">
                  Without this the request is saved, and it can be approved once
                  both have agreed.
                </p>
              </div>
            )}

            {/* Notes */}
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea
                placeholder="Reason for swap request…"
                value={swapNotes}
                onChange={(e) => setSwapNotes(e.target.value)}
                rows={2}
              />
            </div>

            {submitError && (
              <Alert variant="destructive">
                <AlertTitle>Not saved</AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button variant="outline" onClick={() => setLogDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmitSwap}
                disabled={
                  !requestingStaffId ||
                  !requestingAssignmentId ||
                  missingColleagueShift ||
                  submitting
                }
              >
                {submitting ? "Submitting…" : "Submit Request"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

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
            <AgreementPanel
              notAgreed={confirmNotAgreed}
              confirming={recordingFor}
              saving={recording}
              onAsk={setRecordingFor}
              onCancel={() => setRecordingFor(null)}
              onConfirm={handleRecordAgreement}
            />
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
