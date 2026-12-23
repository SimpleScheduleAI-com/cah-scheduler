"use client";

import { useEffect, useState, useCallback } from "react";
import { format, parseISO } from "date-fns";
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
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { StaffPicker } from "@/components/staff/staff-picker";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import {
  isPracticeText,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { ConfirmRealActionDialog } from "@/components/ui/confirm-real-action-dialog";
import { countOf } from "@/lib/text/count";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import {
  type LeaveCancelOutcome,
  type LeaveOutcome,
  leaveCancelledSentence,
  leaveOutcomeSentence,
} from "@/lib/leave/leave-outcome";
import {
  LEAVE_STATUS_LABELS,
  type ShownLeaveStatus,
  shownLeaveStatus,
} from "@/lib/leave/leave-status";
import { CancelLeaveDialog } from "@/components/leave/cancel-leave-dialog";
import { parseDbTime } from "@/lib/date/db-time";
import { endBeforeStart } from "@/lib/date/period";

interface LeaveRequest {
  id: string;
  staffId: string;
  staffFirstName: string | null;
  staffLastName: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "denied";
  notes: string | null;
  reason: string | null;
  submittedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  denialReason: string | null;
  createdAt: string;
}

interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  homeUnit: string | null;
}

const leaveTypeLabels: Record<string, string> = {
  vacation: "Vacation",
  sick: "Sick Leave",
  maternity: "Maternity/Paternity",
  medical: "Medical Leave",
  personal: "Personal",
  bereavement: "Bereavement",
  other: "Other",
};

const statusColors: Record<
  ShownLeaveStatus,
  "default" | "secondary" | "destructive" | "warning"
> = {
  pending: "warning",
  approved: "default",
  denied: "destructive",
  cancelled: "secondary",
};

function calcDays(startDate: string, endDate: string): number {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const diff = Math.round(
    (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
  );
  return diff + 1;
}

// A stored timestamp (submittedAt / approvedAt) shown as a date; fmtDate is for
// plain YYYY-MM-DD dates.
function fmtStamp(stamp: string) {
  const d = parseDbTime(stamp);
  return d ? format(d, "MMM d, yyyy") : stamp;
}

function fmtDate(dateStr: string) {
  try {
    return format(parseISO(dateStr), "MMM d, yyyy");
  } catch {
    return dateStr;
  }
}

/** A practice-seeded leave carries the marker in notes (falls back to reason). */
function isPracticeLeave(req: LeaveRequest): boolean {
  return isPracticeText(req.notes) || isPracticeText(req.reason);
}

export default function LeavePage() {
  const { addToast } = useToast();
  const { practice } = useOnboarding();
  const practiceActive = !!practice?.active;
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | ShownLeaveStatus>("all");

  // Guard: acting on a REAL request while the tutorial is active asks first.
  const [confirmRealOpen, setConfirmRealOpen] = useState(false);
  const [pendingRealAction, setPendingRealAction] = useState<
    (() => void) | null
  >(null);

  // Detail dialog
  const [detailRequest, setDetailRequest] = useState<LeaveRequest | null>(null);

  // Denial dialog
  const [denyTarget, setDenyTarget] = useState<LeaveRequest | null>(null);
  const [denialReason, setDenialReason] = useState("");
  const [denyError, setDenyError] = useState("");

  // The approved leave being cancelled, and why that failed.
  const [cancelTarget, setCancelTarget] = useState<LeaveRequest | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [form, setForm] = useState({
    staffId: "",
    leaveType: "vacation",
    startDate: "",
    endDate: "",
    notes: "",
  });
  const [formError, setFormError] = useState("");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [leaveData, staffData] = await Promise.all([
        fetchJson<LeaveRequest[]>("/api/staff-leave"),
        fetchJson<StaffMember[]>("/api/staff"),
      ]);
      setLeaveRequests(leaveData);
      setStaff(staffData);
    } catch {
      setLoadError(
        "Couldn't load leave requests. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // True while a request or a decision is being saved: the buttons are off.
  const [saving, setSaving] = useState(false);

  useAutoRefresh({
    load: () => fetchJson<LeaveRequest[]>("/api/staff-leave"),
    apply: (rows) => {
      setLeaveRequests(rows);
      setLoadError(null);
    },
    busy: loading || saving,
  });

  /** Sends a request or a decision; `error` says why it was not saved. */
  async function send(
    method: "POST" | "PUT",
    url: string,
    body: unknown,
  ): Promise<{ data: unknown; error?: string }> {
    const failed =
      "No answer from the server. Check the list before trying again.";
    setSaving(true);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      return res.ok ? { data } : { data, error: errorTextFrom(data, failed) };
    } catch {
      return { data: null, error: failed };
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.staffId) {
      setFormError("Please select a staff member.");
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      setFormError("End date must be on or after start date.");
      return;
    }
    setFormError("");
    if (saving) return;
    const { error } = await send("POST", "/api/staff-leave", form);
    if (error) {
      // Say why (e.g. dates already requested), and keep what was entered.
      setFormError(error);
      fetchData();
      return;
    }
    setDialogOpen(false);
    setForm({
      staffId: "",
      leaveType: "vacation",
      startDate: "",
      endDate: "",
      notes: "",
    });
    const staffMember = staff.find((s) => s.id === form.staffId);
    const name = staffMember
      ? `${staffMember.firstName} ${staffMember.lastName}`
      : "Staff member";
    addToast({
      title: "Leave request submitted",
      description: `${name}, ${leaveTypeLabels[form.leaveType] || form.leaveType}`,
      variant: "success",
    });
    fetchData();
  }

  async function handleApprove(id: string) {
    if (saving) return;
    const req = leaveRequests.find((r) => r.id === id);
    const { data, error } = await send("PUT", `/api/staff-leave/${id}`, {
      status: "approved",
    });
    if (error) {
      // e.g. one of the nurse's schedules is being generated: say why.
      addToast({
        title: "Could not approve the leave",
        description: error,
        variant: "error",
      });
      // Perhaps decided or withdrawn meanwhile: no stale Approve button stays.
      fetchData();
      return;
    }
    const { outcome } = data as { outcome: LeaveOutcome };
    if (req) {
      addToast({
        title: "Leave approved",
        description: `${req.staffFirstName} ${req.staffLastName}, ${fmtDate(req.startDate)} to ${fmtDate(req.endDate)}. ${leaveOutcomeSentence(outcome)}`,
        variant: "success",
        // Longer than the usual 3 seconds: there is something to read.
        duration: 10_000,
      });
    }
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  async function handleDenySubmit() {
    if (!denyTarget) return;
    if (!denialReason.trim()) {
      setDenyError("A denial reason is required.");
      return;
    }
    if (saving) return;
    const { error } = await send("PUT", `/api/staff-leave/${denyTarget.id}`, {
      status: "denied",
      denialReason: denialReason.trim(),
    });
    if (error) {
      setDenyError(error);
      fetchData();
      return;
    }
    addToast({
      title: "Leave request denied",
      description: `${denyTarget.staffFirstName} ${denyTarget.staffLastName} — ${leaveTypeLabels[denyTarget.leaveType] || denyTarget.leaveType}`,
      variant: "warning",
    });
    setDenyTarget(null);
    setDenialReason("");
    setDenyError("");
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  async function handleCancelLeave(cancelReason: string) {
    if (!cancelTarget || saving) return;
    setCancelError(null);
    const { data, error } = await send(
      "PUT",
      `/api/staff-leave/${cancelTarget.id}`,
      { status: "cancelled", cancelReason },
    );
    if (error) {
      setCancelError(error);
      fetchData();
      return;
    }
    const { outcome } = data as { outcome: LeaveCancelOutcome };
    addToast({
      title: "Leave cancelled",
      description: leaveCancelledSentence(
        outcome,
        `${cancelTarget.staffFirstName} ${cancelTarget.staffLastName}`,
      ),
      variant: outcome.notPutBack.length > 0 ? "warning" : "success",
      duration: 10_000,
    });
    setCancelTarget(null);
    setDetailRequest(null);
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchData();
  }

  const askToCancel = (req: LeaveRequest) =>
    guardRealAction(req, () => {
      setCancelError(null);
      setCancelTarget(req);
    });

  // While practice is active, acting on a NON-practice (real) row confirms first.
  // Practice rows act immediately. Never blocks — just a guardrail.
  function guardRealAction(req: LeaveRequest, act: () => void) {
    if (practiceActive && !isPracticeLeave(req)) {
      setPendingRealAction(() => act);
      setConfirmRealOpen(true);
      return;
    }
    act();
  }

  const filteredRequests =
    filter === "all"
      ? leaveRequests
      : leaveRequests.filter((r) => shownLeaveStatus(r) === filter);

  const pendingCount = leaveRequests.filter(
    (r) => r.status === "pending",
  ).length;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Leave Management</h1>
          <p className="mt-1 text-muted-foreground">
            {countOf(leaveRequests.length, "request")} in total ({pendingCount}{" "}
            pending)
          </p>
        </div>
        <Button onClick={() => setDialogOpen(true)}>New Leave Request</Button>
      </div>

      <GuideNudge />

      <div className="mb-4 flex gap-2">
        {(["all", "pending", "approved", "denied", "cancelled"] as const).map(
          (f) => (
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
          ),
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Leave Requests</CardTitle>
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
                  <path d="M4.18 4.18A2 2 0 0 0 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 1.82-1.18" />
                  <path d="M21 15.5V6a2 2 0 0 0-2-2H9.5" />
                  <path d="M16 2v4" />
                  <path d="M3 10h7" />
                  <path d="M21 10h-5.5" />
                  <path d="m2 2 20 20" />
                </svg>
              </div>
              <p className="font-medium">
                {filter === "all"
                  ? "No leave requests"
                  : `No ${filter} leave requests`}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {filter === "pending"
                  ? "All caught up — no requests awaiting approval."
                  : filter === "all"
                    ? "Nurse time-off requests appear here; approving one automatically blocks scheduling and creates coverage where needed."
                    : "Leave requests will appear here once submitted."}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff Member</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Dates</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableActionsHead>Actions</TableActionsHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((req) => {
                  const isPractice = isPracticeLeave(req);
                  return (
                    <TableRow
                      key={req.id}
                      className={
                        isPractice
                          ? "bg-amber-50 dark:bg-amber-950/20"
                          : undefined
                      }
                    >
                      <TableCell className="font-medium">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {req.staffFirstName} {req.staffLastName}
                          {isPractice && (
                            <Badge variant="default" className="text-xs">
                              Practice
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell>
                        {leaveTypeLabels[req.leaveType] || req.leaveType}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-normal">
                        <span className="whitespace-nowrap">
                          {fmtDate(req.startDate)} —
                        </span>{" "}
                        <span className="whitespace-nowrap">
                          {fmtDate(req.endDate)}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {calcDays(req.startDate, req.endDate)}d
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusColors[shownLeaveStatus(req)]}>
                          {LEAVE_STATUS_LABELS[shownLeaveStatus(req)]}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                        {fmtStamp(req.submittedAt)}
                      </TableCell>
                      <TableActionsCell>
                        <div className="flex gap-1">
                          {req.status === "pending" && (
                            <>
                              <Button
                                size="sm"
                                variant="default"
                                disabled={saving}
                                onClick={() =>
                                  guardRealAction(req, () =>
                                    handleApprove(req.id),
                                  )
                                }
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() =>
                                  guardRealAction(req, () => {
                                    setDenyTarget(req);
                                    setDenialReason("");
                                    setDenyError("");
                                  })
                                }
                              >
                                Deny
                              </Button>
                            </>
                          )}
                          {req.status === "approved" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={saving}
                              onClick={() => askToCancel(req)}
                            >
                              Cancel leave
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDetailRequest(req)}
                          >
                            View
                          </Button>
                          <EntityHistoryDialog
                            entityId={req.id}
                            entityType="leave"
                            title="Leave Request History"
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

      {/* Detail Dialog */}
      <Dialog
        open={!!detailRequest}
        onOpenChange={(open) => {
          if (!open) setDetailRequest(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Leave Request Detail</DialogTitle>
          </DialogHeader>
          {detailRequest && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <span className="font-medium text-muted-foreground">Staff</span>
                <span>
                  {detailRequest.staffFirstName} {detailRequest.staffLastName}
                </span>

                <span className="font-medium text-muted-foreground">Type</span>
                <span>
                  {leaveTypeLabels[detailRequest.leaveType] ||
                    detailRequest.leaveType}
                </span>

                <span className="font-medium text-muted-foreground">Dates</span>
                <span>
                  {fmtDate(detailRequest.startDate)} —{" "}
                  {fmtDate(detailRequest.endDate)}
                  <span className="ml-2 text-muted-foreground">
                    (
                    {countOf(
                      calcDays(detailRequest.startDate, detailRequest.endDate),
                      "day",
                    )}
                    )
                  </span>
                </span>

                <span className="font-medium text-muted-foreground">
                  Status
                </span>
                <Badge
                  variant={statusColors[shownLeaveStatus(detailRequest)]}
                  className="w-fit"
                >
                  {LEAVE_STATUS_LABELS[shownLeaveStatus(detailRequest)]}
                </Badge>

                <span className="font-medium text-muted-foreground">
                  Submitted
                </span>
                <span>{fmtStamp(detailRequest.submittedAt)}</span>

                {detailRequest.approvedAt && (
                  <>
                    <span className="font-medium text-muted-foreground">
                      Approved
                    </span>
                    <span>{fmtStamp(detailRequest.approvedAt)}</span>
                    {detailRequest.approvedBy && (
                      <>
                        <span className="font-medium text-muted-foreground">
                          Approved By
                        </span>
                        <span>{detailRequest.approvedBy}</span>
                      </>
                    )}
                  </>
                )}

                {detailRequest.status === "denied" &&
                  detailRequest.denialReason && (
                    <>
                      <span className="font-medium text-muted-foreground">
                        {shownLeaveStatus(detailRequest) === "cancelled"
                          ? "Why Cancelled"
                          : "Denial Reason"}
                      </span>
                      <span className="text-destructive">
                        {detailRequest.denialReason}
                      </span>
                    </>
                  )}

                {detailRequest.reason &&
                  stripPracticeMarker(detailRequest.reason) && (
                    <>
                      <span className="font-medium text-muted-foreground">
                        Reason
                      </span>
                      <span>{stripPracticeMarker(detailRequest.reason)}</span>
                    </>
                  )}

                {detailRequest.notes &&
                  stripPracticeMarker(detailRequest.notes) && (
                    <>
                      <span className="font-medium text-muted-foreground">
                        Notes
                      </span>
                      <span>{stripPracticeMarker(detailRequest.notes)}</span>
                    </>
                  )}
              </div>
              {detailRequest.status === "approved" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => askToCancel(detailRequest)}
                >
                  Cancel leave
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {cancelTarget && (
        <CancelLeaveDialog
          key={cancelTarget.id}
          staffName={`${cancelTarget.staffFirstName} ${cancelTarget.staffLastName}`}
          dates={
            cancelTarget.startDate === cancelTarget.endDate
              ? fmtDate(cancelTarget.startDate)
              : `${fmtDate(cancelTarget.startDate)} to ${fmtDate(cancelTarget.endDate)}`
          }
          saving={saving}
          error={cancelError}
          onCancel={() => setCancelTarget(null)}
          onConfirm={handleCancelLeave}
        />
      )}

      {/* Deny Dialog */}
      <Dialog
        open={!!denyTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDenyTarget(null);
            setDenialReason("");
            setDenyError("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Deny Leave Request</DialogTitle>
          </DialogHeader>
          {denyTarget && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Denying{" "}
                <span className="font-medium text-foreground">
                  {denyTarget.staffFirstName} {denyTarget.staffLastName}
                </span>{" "}
                —{" "}
                {leaveTypeLabels[denyTarget.leaveType] || denyTarget.leaveType},{" "}
                {denyTarget.startDate} to {denyTarget.endDate} (
                {countOf(
                  calcDays(denyTarget.startDate, denyTarget.endDate),
                  "day",
                )}
                ).
              </p>
              <div>
                <Label>
                  Denial Reason <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  value={denialReason}
                  onChange={(e) => {
                    setDenialReason(e.target.value);
                    setDenyError("");
                  }}
                  placeholder="Explain why this request is being denied (required for the audit trail)..."
                  rows={3}
                  className="mt-1"
                />
                {denyError && (
                  <p className="mt-1 text-xs text-destructive">{denyError}</p>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setDenyTarget(null);
                    setDenialReason("");
                    setDenyError("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDenySubmit}
                  disabled={saving}
                >
                  Confirm Denial
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* New Leave Request Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setFormError("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Leave Request</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="leave-staff">Staff Member</Label>
              <StaffPicker
                id="leave-staff"
                label="Staff member"
                staff={staff}
                value={form.staffId}
                onChange={(v) => {
                  setForm({ ...form, staffId: v });
                  setFormError("");
                }}
                placeholder="Select staff"
              />
            </div>
            <div>
              <Label>Leave Type</Label>
              <Select
                value={form.leaveType}
                onValueChange={(v) => setForm({ ...form, leaveType: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(leaveTypeLabels).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Start Date</Label>
                <Input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    // A leave can be one day, so the end may equal the start;
                    // an end before the new start is cleared.
                    setForm({
                      ...form,
                      startDate: newStart,
                      endDate: endBeforeStart(newStart, form.endDate)
                        ? ""
                        : form.endDate,
                    });
                    setFormError("");
                  }}
                  required
                />
              </div>
              <div>
                <Label>End Date</Label>
                <Input
                  type="date"
                  value={form.endDate}
                  min={form.startDate || undefined}
                  onChange={(e) => {
                    setForm({ ...form, endDate: e.target.value });
                    setFormError("");
                  }}
                  required
                />
              </div>
            </div>
            <div>
              <Label>Notes</Label>
              <Input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Reason for leave..."
              />
            </div>
            {formError && (
              <p className="text-xs text-destructive">{formError}</p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDialogOpen(false);
                  setFormError("");
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                Submit Request
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmRealActionDialog
        open={confirmRealOpen}
        onOpenChange={(open) => {
          setConfirmRealOpen(open);
          if (!open) setPendingRealAction(null);
        }}
        kind="leave request"
        onConfirm={() => {
          pendingRealAction?.();
          setPendingRealAction(null);
        }}
      />
    </div>
  );
}
