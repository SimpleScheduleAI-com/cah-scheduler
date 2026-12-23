"use client";

import { useEffect, useState, useCallback } from "react";
import { coverageAnswer, coverageReason } from "@/lib/coverage/request-view";
import { roleLabel } from "@/lib/staffing/labels";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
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
import { format, parseISO } from "date-fns";
import { X } from "lucide-react";
import { EntityHistoryDialog } from "@/components/ui/entity-history-dialog";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import { isPracticeText } from "@/lib/onboarding/practice-marker";
import { ConfirmRealActionDialog } from "@/components/ui/confirm-real-action-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import {
  agencyAskText,
  agencyRequestedText,
  agencyRole,
  openShiftStatusBadge,
  stillNeedsNurse,
} from "@/lib/coverage/open-shift-status";
import { visibleCandidates } from "@/lib/coverage/visible-candidates";
import { candidateCostLabel } from "@/lib/cost/format";

interface CandidateRecommendation {
  staffId: string;
  staffName: string;
  role?: string;
  icuCompetencyLevel?: number;
  source: "float" | "per_diem" | "overtime" | "agency";
  reasons: string[];
  cautions?: string[]; // missing on recommendations stored before 1.13.1: treat as []
  score: number;
  isOvertime: boolean;
  hoursThisWeek: number;
  // This shift with this candidate; null = no hourly rate; absent on recommendations
  // stored before the cost was added (the card then shows nothing for it).
  estimatedCost?: number | null;
  overtimeHours?: number;
  fteHoursPerWeek?: number;
  restHoursBefore?: number;
  isChargeNurseQualified?: boolean;
  weekendsThisPeriod?: number;
  consecutiveDaysBeforeShift?: number;
}

interface CoverageRequestData {
  id: string;
  shiftId: string;
  originalStaffId: string;
  reason: string;
  reasonDetail: string | null;
  status:
    "pending_approval" | "approved" | "filled" | "cancelled" | "no_candidates";
  priority: "low" | "normal" | "high" | "urgent";
  recommendations: CandidateRecommendation[];
  escalationStepsChecked: string[];
  selectedStaffId: string | null;
  selectedSource: string | null;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  filledAt: string | null;
  filledByStaffId: string | null;
  shiftDate: string;
  /** Its schedule still counts. */
  counted: boolean;
  shiftType: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
  originalStaffFirstName: string;
  originalStaffLastName: string;
  originalStaffRole: string;
  notes?: string | null;
  originalWasChargeNurse?: boolean | null;
  // Nurses who raised a hand from their portal. A signal, not an assignment —
  // approving one goes through the same validated approve flow as a
  // recommendation.
  interests?: {
    staffId: string;
    staffName: string;
    note: string | null;
    createdAt: string;
    cautions?: string[];
    /** False when the rules no longer let her take it. */
    canTake?: boolean;
  }[];
  /** Why none of the hospital's own staff can take it; absent when somebody can. */
  nobodyReason?: string;
  /** The place needs a nurse who can be charge. */
  chargePlace?: boolean;
  /** The live check failed: nothing is known about who can take it. */
  notChecked?: boolean;
  filledByName?: string | null;
  replacementLeft?: string | null;
}

const PRIORITY_VARIANTS: Record<
  string,
  "default" | "secondary" | "destructive" | "outline"
> = {
  low: "secondary",
  normal: "outline",
  high: "default",
  urgent: "destructive",
};

const SOURCE_LABELS: Record<string, string> = {
  float: "Float Pool",
  per_diem: "PRN",
  overtime: "Extra Shift",
  agency: "Agency",
};

const SOURCE_COLORS: Record<string, string> = {
  float: "bg-blue-100 text-blue-800",
  per_diem: "bg-green-100 text-green-800",
  overtime: "bg-yellow-100 text-yellow-800",
  agency: "bg-red-100 text-red-800",
};

/** A "[PRACTICE]" marker in the open shift's own reasonDetail text. */
function isPracticeOpenShiftMarker(req: CoverageRequestData): boolean {
  return isPracticeText(req.reasonDetail);
}

export default function CoverageRequestsPage() {
  const { addToast } = useToast();
  const { practice } = useOnboarding();
  const practiceActive = !!practice?.active;
  // The tutorial's GENERATED open shift (created by approving practice Leave B)
  // carries NO [PRACTICE] marker in its own text — the leave-approval flow
  // wrote it, not the practice seeder. It IS identified by id in the practice
  // status, so a row is practice when the marker matches OR the id matches the
  // generated record. Without the id check, the real-action guard would fire
  // on the exact row step 3 tells the manager to handle.
  const generatedOpenShiftId = practice?.items.generatedOpenShift?.id ?? null;
  const isPracticeOpenShift = (req: CoverageRequestData): boolean =>
    isPracticeOpenShiftMarker(req) ||
    (generatedOpenShiftId !== null && req.id === generatedOpenShiftId);
  const [requests, setRequests] = useState<CoverageRequestData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] =
    useState<CoverageRequestData | null>(null);
  const [filter, setFilter] = useState<
    "pending_approval" | "filled" | "cancelled" | "all"
  >("pending_approval");
  const [showAllCandidates, setShowAllCandidates] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelTargetIsLeave, setCancelTargetIsLeave] = useState(false);
  const [cancelTargetStaffName, setCancelTargetStaffName] = useState("");

  // Guard: acting on a REAL open shift while the tutorial is active asks first.
  const [confirmRealOpen, setConfirmRealOpen] = useState(false);
  const [pendingRealAction, setPendingRealAction] = useState<
    (() => void) | null
  >(null);

  // While practice is active, acting on a NON-practice (real) row confirms first.
  function guardRealAction(req: CoverageRequestData, act: () => void) {
    if (practiceActive && !isPracticeOpenShift(req)) {
      setPendingRealAction(() => act);
      setConfirmRealOpen(true);
      return;
    }
    act();
  }

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setRequests(await fetchJson<CoverageRequestData[]>("/api/open-shifts"));
    } catch {
      setLoadError(
        "Couldn't load coverage requests. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // True while an approval or a cancellation is being saved: the buttons are
  // off, so a double click cannot send the request twice.
  const [saving, setSaving] = useState(false);

  useAutoRefresh({
    load: () => fetchJson<CoverageRequestData[]>("/api/open-shifts"),
    apply: (rows) => {
      setRequests(rows);
      setLoadError(null);
    },
    busy: loading || saving,
  });

  /** Saves a change to an open shift; an answer always comes back, never a throw. */
  async function saveOpenShift(
    id: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string; cautions?: string[] }> {
    setSaving(true);
    try {
      const res = await fetch(`/api/open-shifts/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, error: data.error, cautions: data.cautions };
    } catch {
      return {
        ok: false,
        error: "No answer from the server. Check the list before trying again.",
      };
    } finally {
      setSaving(false);
    }
  }

  function handleApproveClick(request: CoverageRequestData) {
    setSelectedRequest(request);
    setShowAllCandidates(false);
    setApproveDialogOpen(true);
  }

  async function handleApproveCandidate(candidateStaffId: string) {
    if (!selectedRequest || saving) return;

    const candidate = selectedRequest.recommendations?.find(
      (r) => r.staffId === candidateStaffId,
    );
    const res = await saveOpenShift(selectedRequest.id, {
      action: "approve",
      selectedStaffId: candidateStaffId,
      // The server's stored list is shorter than the one shown here.
      source: candidate?.source,
    });

    setApproveDialogOpen(false);
    if (res.ok && candidateStaffId === "agency") {
      addToast({
        title: "Agency requested",
        description: agencyRequestedText({
          role: agencyRole(
            roleLabel(selectedRequest.originalStaffRole),
            selectedRequest.chargePlace === true,
          ),
          unit: selectedRequest.unit,
          date: format(parseISO(selectedRequest.shiftDate), "MMM d, yyyy"),
        }),
        variant: "warning",
      });
    } else if (res.ok) {
      const name =
        candidate?.staffName ??
        selectedRequest.interests?.find((i) => i.staffId === candidateStaffId)
          ?.staffName ??
        "Staff member";
      addToast({
        title: "Coverage assigned",
        description: [
          `${name}, ${format(parseISO(selectedRequest.shiftDate), "MMM d, yyyy")}.`,
          ...(res.cautions ?? []),
        ].join(" "),
        variant: res.cautions?.length ? "warning" : "success",
      });
    } else {
      addToast({
        title: "Failed to assign coverage",
        description: res.error,
        variant: "error",
      });
    }
    setSelectedRequest(null);
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  function handleCancelClick(req: CoverageRequestData) {
    setCancelTargetId(req.id);
    setCancelTargetIsLeave(req.reason === "leave_approved");
    setCancelTargetStaffName(
      `${req.originalStaffFirstName} ${req.originalStaffLastName}`,
    );
    setCancelDialogOpen(true);
  }

  async function handleCancelConfirm() {
    if (!cancelTargetId || saving) return;
    const res = await saveOpenShift(cancelTargetId, { action: "cancel" });
    setCancelDialogOpen(false);
    setCancelTargetId(null);
    if (res.ok) {
      addToast({
        title: "Open shift cancelled",
        description: cancelTargetStaffName
          ? `Coverage request for ${cancelTargetStaffName}`
          : undefined,
        variant: "warning",
      });
    } else {
      addToast({
        title: "Failed to cancel open shift",
        description: res.error,
        variant: "error",
      });
    }
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  const filteredRequests = requests.filter((r) => {
    if (filter === "all") return true;
    if (filter === "pending_approval") return stillNeedsNurse(r.status);
    return r.status === filter;
  });

  const pendingCount = requests.filter(
    (r) => r.counted && stillNeedsNurse(r.status),
  ).length;

  // An agency is a phone call, not a person: it has its own line in the window.
  const ownStaff = (selectedRequest?.recommendations ?? []).filter(
    (c) => c.staffId !== "agency",
  );
  const windowLine = selectedRequest
    ? coverageAnswer(selectedRequest).line
    : null;
  const shownStaff = visibleCandidates(ownStaff, showAllCandidates);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Coverage Requests</h1>
          <p className="mt-1 text-muted-foreground">
            {pendingCount} {pendingCount === 1 ? "shift" : "shifts"} still
            without a nurse
          </p>
        </div>
      </div>

      <GuideNudge />

      {/* Filter tabs */}
      <div className="mb-4 flex flex-wrap gap-2">
        {(["pending_approval", "filled", "cancelled", "all"] as const).map(
          (status) => (
            <Button
              key={status}
              variant={filter === status ? "default" : "outline"}
              size="sm"
              onClick={() => setFilter(status)}
            >
              {status === "pending_approval"
                ? "Pending"
                : status.charAt(0).toUpperCase() + status.slice(1)}
              {status === "pending_approval" && pendingCount > 0 && (
                <Badge variant="secondary" className="ml-2">
                  {pendingCount}
                </Badge>
              )}
            </Button>
          ),
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coverage Recommendations</CardTitle>
          <CardDescription>
            Review and approve replacement candidates for shifts needing
            coverage
          </CardDescription>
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
                  <path d="M8 2v4" />
                  <path d="M16 2v4" />
                  <path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
                  <path d="M3 10h18" />
                  <path d="M16 19h6" />
                  <path d="M19 16v6" />
                </svg>
              </div>
              <p className="font-medium">
                No{" "}
                {filter === "pending_approval"
                  ? "pending "
                  : filter !== "all"
                    ? `${filter} `
                    : ""}
                coverage requests
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {filter === "all" || filter === "pending_approval"
                  ? "Coverage requests appear here when you need staff beyond the schedule — including leave approved more than 7 days out."
                  : "Shifts needing coverage will appear here"}
              </p>
            </div>
          ) : (
            <Table stacked>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Shift</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead>Original Staff</TableHead>
                  <TableHead>Recommended or Assigned</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Status</TableHead>
                  <TableActionsHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((req) => {
                  const { candidate: topCandidate, line } = coverageAnswer(req);
                  const isPractice = isPracticeOpenShift(req);
                  const badge = openShiftStatusBadge(req);
                  return (
                    <TableRow
                      key={req.id}
                      className={
                        isPractice
                          ? "bg-amber-50 dark:bg-amber-950/20"
                          : undefined
                      }
                    >
                      <TableCell label="Date" className="font-medium">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {format(parseISO(req.shiftDate), "EEE, MMM d")}
                          {isPractice && (
                            <Badge variant="default" className="text-xs">
                              Practice
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell label="Shift">
                        <div>{req.shiftName}</div>
                        <div className="text-xs text-muted-foreground">
                          {req.startTime} - {req.endTime}
                        </div>
                      </TableCell>
                      <TableCell label="Unit">{req.unit}</TableCell>
                      <TableCell label="Original Staff">
                        {req.originalStaffFirstName} {req.originalStaffLastName}
                      </TableCell>
                      <TableCell
                        label="Recommended or assigned"
                        className="min-w-36 break-words whitespace-normal"
                      >
                        {topCandidate ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-medium">
                                {topCandidate.staffName}
                              </span>
                              <span
                                className={`text-xs px-2 py-0.5 rounded whitespace-nowrap ${SOURCE_COLORS[topCandidate.source]}`}
                              >
                                {SOURCE_LABELS[topCandidate.source]}
                              </span>
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {topCandidate.reasons[0]}
                            </div>
                          </div>
                        ) : stillNeedsNurse(req.status) ? (
                          <p className="text-xs text-amber-600">{line}</p>
                        ) : (
                          <span className="text-muted-foreground">{line}</span>
                        )}
                      </TableCell>
                      <TableCell label="Priority">
                        <Badge variant={PRIORITY_VARIANTS[req.priority]}>
                          {req.priority.charAt(0).toUpperCase() +
                            req.priority.slice(1)}
                        </Badge>
                      </TableCell>
                      <TableCell label="Status">
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                          {(req.interests?.length ?? 0) > 0 && (
                            <Badge variant="secondary">
                              🖐 {req.interests!.length} volunteered
                            </Badge>
                          )}
                          {badge.detail && (
                            <p className="text-xs text-muted-foreground">
                              {badge.detail}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableActionsCell>
                        <div className="flex gap-1 items-center">
                          {/* Also when nobody is listed: an agency can be asked. */}
                          {stillNeedsNurse(req.status) && (
                            <Button
                              size="sm"
                              onClick={() =>
                                guardRealAction(req, () =>
                                  handleApproveClick(req),
                                )
                              }
                            >
                              Review
                            </Button>
                          )}
                          {stillNeedsNurse(req.status) && (
                            <Button
                              size="icon-sm"
                              variant="outline"
                              title="Cancel request"
                              aria-label="Cancel request"
                              onClick={() =>
                                guardRealAction(req, () =>
                                  handleCancelClick(req),
                                )
                              }
                            >
                              <X />
                            </Button>
                          )}
                          <EntityHistoryDialog
                            entityId={req.id}
                            entityType="open_shift"
                            title="Coverage Request History"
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

      {/* Cancel Confirmation Dialog */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Coverage Request</DialogTitle>
            <DialogDescription>
              {cancelTargetIsLeave
                ? `This coverage request was created because ${cancelTargetStaffName} is on approved leave. Cancelling it means this shift will be uncovered — the leave will remain approved.`
                : "Are you sure you want to cancel this coverage request?"}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => setCancelDialogOpen(false)}
            >
              Go Back
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancelConfirm}
              disabled={saving}
            >
              {cancelTargetIsLeave
                ? "Cancel Coverage (Leave Stays Approved)"
                : "Cancel Coverage Request"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Approval Dialog with Candidate Selection */}
      <Dialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Approve Coverage</DialogTitle>
            <DialogDescription>
              Select a replacement candidate to fill this shift
            </DialogDescription>
          </DialogHeader>
          {selectedRequest && (
            <div className="space-y-4">
              {/* Shift Info */}
              <div className="rounded-lg border p-3 text-sm bg-muted/50">
                <p>
                  <strong>Date:</strong>{" "}
                  {format(
                    parseISO(selectedRequest.shiftDate),
                    "EEE, MMM d, yyyy",
                  )}
                </p>
                <p>
                  <strong>Shift:</strong> {selectedRequest.shiftName} (
                  {selectedRequest.startTime} - {selectedRequest.endTime})
                </p>
                <p>
                  <strong>Unit:</strong> {selectedRequest.unit}
                </p>
                <p>
                  <strong>Original Staff:</strong>{" "}
                  {selectedRequest.originalStaffFirstName}{" "}
                  {selectedRequest.originalStaffLastName}
                </p>
                <p>
                  <strong>Reason:</strong>{" "}
                  {coverageReason(
                    selectedRequest.reason,
                    selectedRequest.reasonDetail,
                  )}
                </p>
              </div>

              {/* Escalation Steps */}
              <div className="text-sm text-muted-foreground">
                <strong>Checked:</strong>{" "}
                {selectedRequest.escalationStepsChecked
                  ?.map((s) => SOURCE_LABELS[s] || s)
                  .join(" → ")}
              </div>

              {/* Charge nurse warning banner */}
              {selectedRequest.originalWasChargeNurse &&
                ownStaff.length > 0 &&
                !ownStaff.some((c) => c.isChargeNurseQualified) && (
                  <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
                    <span className="font-medium">
                      ⚠️ The original nurse was the charge nurse for this shift.
                    </span>{" "}
                    None of the recommended candidates are charge nurse
                    qualified (Level 4+). Approving any option will assign an
                    unqualified nurse as charge nurse, creating a hard rule
                    violation.
                  </div>
                )}

              {/* Candidate Recommendations */}
              <div className="space-y-3">
                <h4 className="font-medium">
                  {ownStaff.length > shownStaff.length
                    ? `Top ${shownStaff.length} Recommendations`
                    : "Recommendations"}
                </h4>
                {windowLine && (
                  <p className="text-sm text-amber-600">{windowLine}</p>
                )}
                {shownStaff.map((candidate, index) => (
                  <div
                    key={candidate.staffId}
                    className="rounded-lg border p-4 hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        {/* Name row */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">
                            {index + 1}. {candidate.staffName}
                          </span>
                          {index === 0 && (
                            <Badge className="text-xs">Best match</Badge>
                          )}
                          {candidate.role && (
                            <Badge variant="secondary" className="text-xs">
                              {roleLabel(candidate.role)}
                            </Badge>
                          )}
                          {candidate.icuCompetencyLevel !== undefined && (
                            <span className="text-xs text-muted-foreground">
                              Lv {candidate.icuCompetencyLevel}/5
                            </span>
                          )}
                          <span
                            className={`text-xs px-2 py-0.5 rounded font-medium ${SOURCE_COLORS[candidate.source]}`}
                          >
                            {SOURCE_LABELS[candidate.source]}
                          </span>
                          {candidate.isOvertime && (
                            <span className="text-xs px-2 py-0.5 rounded font-medium bg-red-100 text-red-700">
                              OT — {candidate.hoursThisWeek}h +{" "}
                              {selectedRequest.durationHours}h
                            </span>
                          )}
                        </div>

                        {/* What this shift would cost with her (not a score) */}
                        {(() => {
                          const cost = candidateCostLabel(candidate);
                          if (cost === null) return null;
                          return (
                            <p className="text-xs text-muted-foreground">
                              Cost of this shift: {cost}
                            </p>
                          );
                        })()}

                        {/* Pros */}
                        {candidate.reasons.length > 0 && (
                          <ul className="space-y-0.5">
                            {candidate.reasons.map((reason, i) => (
                              <li
                                key={i}
                                className="flex items-start gap-1.5 text-xs text-muted-foreground"
                              >
                                <span className="mt-px shrink-0 text-green-600 font-medium">
                                  ✓
                                </span>
                                {reason}
                              </li>
                            ))}
                          </ul>
                        )}

                        {/* Cons */}
                        {(() => {
                          const cons: { text: string; red?: boolean }[] = [];
                          if (candidate.isOvertime)
                            cons.push({
                              text: `Overtime — ${candidate.hoursThisWeek}h this week (+${selectedRequest.durationHours}h = OT cost)`,
                            });
                          for (const caution of candidate.cautions ?? [])
                            cons.push({ text: caution });
                          if (
                            selectedRequest.originalWasChargeNurse &&
                            !candidate.isChargeNurseQualified
                          )
                            cons.push({
                              text: "Not charge nurse qualified — will create hard rule violation",
                              red: true,
                            });
                          if (cons.length === 0) return null;
                          return (
                            <ul className="space-y-0.5">
                              {cons.map((con, i) => (
                                <li
                                  key={i}
                                  className={`flex items-start gap-1.5 text-xs ${con.red ? "text-red-600" : "text-amber-600"}`}
                                >
                                  <span className="mt-px shrink-0">✗</span>
                                  {con.text}
                                </li>
                              ))}
                            </ul>
                          );
                        })()}

                        {/* Hours this week — only for overtime-tier candidates who aren't hitting OT */}
                        {candidate.source === "overtime" &&
                          !candidate.isOvertime && (
                            <p
                              className={`text-xs ${
                                candidate.hoursThisWeek +
                                  selectedRequest.durationHours >
                                (candidate.fteHoursPerWeek ?? 40)
                                  ? "text-amber-600"
                                  : "text-muted-foreground"
                              }`}
                            >
                              · {candidate.hoursThisWeek}h this week —{" "}
                              {candidate.hoursThisWeek +
                                selectedRequest.durationHours >
                              (candidate.fteHoursPerWeek ?? 40)
                                ? "FTE exceeded, no OT cost"
                                : "within contracted hours"}
                            </p>
                          )}

                        {/* Rest before shift */}
                        <p
                          className={`text-xs ${
                            candidate.restHoursBefore !== undefined &&
                            candidate.restHoursBefore < 12
                              ? "text-amber-600"
                              : "text-muted-foreground"
                          }`}
                        >
                          · Rest before shift:{" "}
                          {candidate.restHoursBefore !== undefined
                            ? `${Math.round(candidate.restHoursBefore)}h${candidate.restHoursBefore < 12 ? " — short turnaround" : ""}`
                            : "24h+"}
                        </p>
                      </div>
                      <Button
                        onClick={() =>
                          handleApproveCandidate(candidate.staffId)
                        }
                        disabled={saving}
                        variant="outline"
                        className="shrink-0"
                      >
                        Approve
                      </Button>
                    </div>
                  </div>
                ))}
                {shownStaff.length < ownStaff.length && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowAllCandidates(true)}
                  >
                    Show all ({ownStaff.length})
                  </Button>
                )}
                <div className="flex items-center justify-between gap-3 rounded-lg border p-4">
                  <p className="text-sm text-muted-foreground">
                    {selectedRequest.status === "approved"
                      ? "An agency was requested. Nobody is assigned yet."
                      : agencyAskText({
                          charge: selectedRequest.chargePlace === true,
                          nobodyOnStaff:
                            selectedRequest.nobodyReason !== undefined,
                          unit: selectedRequest.unit,
                          date: format(
                            parseISO(selectedRequest.shiftDate),
                            "EEE, MMM d",
                          ),
                        })}
                  </p>
                  {selectedRequest.status !== "approved" && (
                    <Button
                      onClick={() => handleApproveCandidate("agency")}
                      disabled={saving}
                      variant="outline"
                      className="shrink-0"
                    >
                      Contact Agency
                    </Button>
                  )}
                </div>
              </div>

              {/* Raised hands — nurses who volunteered from their portal. The
                  overlap with a top-3 recommendation is the strongest signal a
                  manager gets: eligible, ranked, AND willing. */}
              {(selectedRequest.interests?.length ?? 0) > 0 && (
                <div className="space-y-3">
                  <h4 className="font-medium">
                    Raised hands ({selectedRequest.interests!.length})
                  </h4>
                  {selectedRequest.interests!.map((i) => {
                    const alsoRecommended =
                      selectedRequest.recommendations?.some(
                        (c) => c.staffId === i.staffId,
                      );
                    return (
                      <div
                        key={i.staffId}
                        className="rounded-lg border p-3 hover:bg-muted/50 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold">
                                {i.staffName}
                              </span>
                              <Badge variant="secondary" className="text-xs">
                                Volunteered
                              </Badge>
                              {i.canTake !== false && alsoRecommended && (
                                <Badge className="text-xs">
                                  Also recommended
                                </Badge>
                              )}
                            </div>
                            {i.note && (
                              <p className="text-xs text-muted-foreground">
                                “{i.note}”
                              </p>
                            )}
                            {i.canTake === false && (
                              <p className="text-xs text-amber-600">
                                {i.staffName} can no longer take this shift.
                              </p>
                            )}
                            {i.cautions?.map((caution) => (
                              <p
                                key={caution}
                                className="text-xs text-amber-600"
                              >
                                ✗ {caution}
                              </p>
                            ))}
                          </div>
                          <Button
                            onClick={() => handleApproveCandidate(i.staffId)}
                            disabled={saving || i.canTake === false}
                            variant="outline"
                            className="shrink-0"
                          >
                            Approve
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-4 border-t">
                <Button
                  variant="outline"
                  onClick={() => setApproveDialogOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmRealActionDialog
        open={confirmRealOpen}
        onOpenChange={(open) => {
          setConfirmRealOpen(open);
          if (!open) setPendingRealAction(null);
        }}
        kind="open shift"
        onConfirm={() => {
          pendingRealAction?.();
          setPendingRealAction(null);
        }}
      />
    </div>
  );
}
