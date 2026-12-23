"use client";

import { useEffect, useState, useCallback } from "react";
import { countOf } from "@/lib/text/count";
import { roleLabel } from "@/lib/staffing/labels";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { useToast } from "@/components/ui/toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { EntityHistoryDialog } from "@/components/ui/entity-history-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { StaffPicker } from "@/components/staff/staff-picker";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { Label } from "@/components/ui/label";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import {
  isPracticeText,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { ConfirmRealActionDialog } from "@/components/ui/confirm-real-action-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";
import { CloseCalloutDialog } from "@/components/callouts/close-callout-dialog";
import { calloutCounts } from "@/lib/callout/callout-counts";
import {
  CALLOUT_STATUS_LABELS,
  closeReasonOf,
  searchSteps,
} from "@/lib/callout/close-callout";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { parseDbTime } from "@/lib/date/db-time";
import { formatDateAs } from "@/lib/date/display";
import { postedSchedules } from "@/lib/callout/posted-schedules";
import { visibleCandidates } from "@/lib/coverage/visible-candidates";
import { candidateCostLabel } from "@/lib/cost/format";

interface EscalationStep {
  step: string;
  attempted: boolean;
  result: string;
  timestamp: string;
}

interface CalloutRecord {
  id: string;
  assignmentId: string;
  staffId: string;
  shiftId: string;
  reason: string;
  reasonDetail: string | null;
  calledOutAt: string;
  replacementStaffId: string | null;
  replacementSource: string | null;
  status: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  escalationStepsTaken: EscalationStep[] | null;
  staffFirstName: string;
  staffLastName: string;
  replacementFirstName: string | null;
  replacementLastName: string | null;
  shiftDate: string | null;
  shiftName: string | null;
  /** Its schedule still counts: in the open count. */
  counted: boolean;
  shiftOver: boolean;
  scheduleArchived: boolean;
}

interface ReplacementCandidate {
  staffId: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  source: string;
  isAvailable: boolean;
  wouldBeOvertime: boolean;
  isEligible: boolean;
  ineligibilityReasons: string[];
  reasons: string[];
  cautions?: string[]; // missing on older stored records: treat as []
  score: number;
  hoursThisWeek: number;
  estimatedCost?: number | null; // this shift with this person; null = no hourly rate
  overtimeHours?: number;
  restHoursBefore?: number;
  weekendsThisPeriod?: number;
  consecutiveDaysBeforeShift?: number;
}

interface ScheduleInfo {
  id: string;
  name: string;
  shifts: {
    id: string;
    date: string;
    name: string;
    assignments: {
      id: string;
      staffId: string;
      staffFirstName: string;
      staffLastName: string;
      staffRole: string;
      staffHomeUnit: string | null;
      status: string;
    }[];
  }[];
}

const reasonLabels: Record<string, string> = {
  sick: "Sick",
  family_emergency: "Family Emergency",
  personal: "Personal",
  no_show: "No Show",
  other: "Other",
};

const sourceLabels: Record<string, string> = {
  float: "Float Pool",
  per_diem: "Per Diem",
  overtime: "Extra Shift",
  agency: "Agency",
};

/** A "[PRACTICE]" marker in the callout's own reason text (either field). */
function isPracticeCalloutMarker(c: CalloutRecord): boolean {
  return isPracticeText(c.reason) || isPracticeText(c.reasonDetail);
}

export default function CalloutsPage() {
  const { addToast } = useToast();
  const { practice } = useOnboarding();
  const practiceActive = !!practice?.active;
  // The tutorial's GENERATED callout (created by approving practice Leave A)
  // carries NO [PRACTICE] marker in its own text — the leave-approval flow
  // wrote it, not the practice seeder. It IS identified by id in the practice
  // status, so a row is practice when the marker matches OR the id matches the
  // generated record. Without the id check, the real-action guard would fire
  // on the exact row step 2 tells the manager to handle.
  const generatedCalloutId = practice?.items.generatedCallout?.id ?? null;
  const isPracticeCallout = (c: CalloutRecord): boolean =>
    isPracticeCalloutMarker(c) ||
    (generatedCalloutId !== null && c.id === generatedCalloutId);
  const [callouts, setCallouts] = useState<CalloutRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Guard: acting on a REAL callout while the tutorial is active asks first.
  const [confirmRealOpen, setConfirmRealOpen] = useState(false);
  const [pendingRealAction, setPendingRealAction] = useState<
    (() => void) | null
  >(null);
  const [logDialogOpen, setLogDialogOpen] = useState(false);
  const [escalationDialogOpen, setEscalationDialogOpen] = useState(false);
  const [detailCallout, setDetailCallout] = useState<CalloutRecord | null>(
    null,
  );
  // The open callout being closed without a replacement, and why that failed.
  const [closing, setClosing] = useState<CalloutRecord | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [escalationOptions, setEscalationOptions] = useState<
    ReplacementCandidate[]
  >([]);
  const [chargeNurseRequired, setChargeNurseRequired] = useState(false);
  // True when the follow-up request for the candidates' costs failed: their
  // rows then say so instead of showing nothing.
  const [costUnavailable, setCostUnavailable] = useState(false);
  const [activeCalloutId, setActiveCalloutId] = useState<string | null>(null);
  const [showAllCandidates, setShowAllCandidates] = useState(false);
  const [schedules, setSchedules] = useState<ScheduleInfo[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState("");
  const [staffFilter, setStaffFilter] = useState("");
  const [selectedAssignment, setSelectedAssignment] = useState<{
    assignmentId: string;
    staffId: string;
    shiftId: string;
  } | null>(null);
  const [calloutReason, setCalloutReason] = useState("sick");
  const [calloutDetail, setCalloutDetail] = useState("");

  // True while a callout or a replacement is being saved: its buttons are off,
  // so a double click cannot send the request twice.
  const [saving, setSaving] = useState(false);

  const fetchCallouts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setCallouts(await fetchJson<CalloutRecord[]>("/api/callouts"));
    } catch {
      setLoadError(
        "Couldn't load callouts. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchSchedules = useCallback(async () => {
    try {
      const scheds = postedSchedules(
        await fetchJson<{ id: string; status: string }[]>("/api/schedules"),
      );
      const detailed: ScheduleInfo[] = [];
      for (const s of scheds)
        detailed.push(await fetchJson<ScheduleInfo>(`/api/schedules/${s.id}`));
      setSchedules(detailed);
    } catch {
      // Keep the shifts already loaded; the server refuses a stale choice.
    }
  }, []);

  useEffect(() => {
    fetchCallouts();
    fetchSchedules();
  }, [fetchCallouts, fetchSchedules]);

  useAutoRefresh({
    load: () => fetchJson<CalloutRecord[]>("/api/callouts"),
    apply: (rows) => {
      setCallouts(rows);
      setLoadError(null);
    },
    busy: loading || saving,
  });

  async function handleLogCallout() {
    if (!selectedAssignment || saving) return;
    setSaving(true);
    try {
      await logCallout();
    } catch {
      addToast({
        title: "Could not log the callout",
        description:
          "No answer from the server. Check the list before trying again.",
        variant: "error",
      });
      fetchCallouts();
      fetchSchedules();
    } finally {
      setSaving(false);
    }
  }

  async function logCallout() {
    const res = await fetch("/api/callouts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...selectedAssignment,
        reason: calloutReason,
        reasonDetail: calloutDetail || null,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // e.g. she is already called out, or the schedule is being generated: say
      // why, keep the dialog open.
      addToast({
        title: "Could not log the callout",
        description: data.error ?? "Unknown error",
        variant: "error",
      });
      // The lists may be out of date (somebody else changed this shift).
      fetchCallouts();
      fetchSchedules();
      return;
    }
    setLogDialogOpen(false);
    setSelectedAssignment(null);
    fetchSchedules(); // the shift is no longer hers to call out of
    setActiveCalloutId(data.callout.id);
    // The answer to the POST carries no candidate costs; the callout's own GET does.
    let options: ReplacementCandidate[] = data.escalationOptions;
    let costFailed = false;
    try {
      const detail = await fetchJson<{
        escalationOptions?: ReplacementCandidate[];
      }>(`/api/callouts/${data.callout.id}`);
      options = detail.escalationOptions ?? options;
    } catch {
      // keep the candidates from the POST: their rows say the cost is unavailable
      costFailed = true;
    }
    setCostUnavailable(costFailed);
    setEscalationOptions(options);
    setChargeNurseRequired(data.chargeNurseRequired ?? false);
    setShowAllCandidates(false);
    setEscalationDialogOpen(true);
    addToast({
      title: "Callout logged",
      description: `${reasonLabels[calloutReason] || calloutReason} — finding replacement candidates`,
      variant: "default",
    });
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchCallouts();
  }

  async function handleFillCallout(candidate: ReplacementCandidate) {
    if (!activeCalloutId || saving) return;
    setSaving(true);
    try {
      await fillCallout(candidate);
    } catch {
      addToast({
        title: "Failed to assign replacement",
        description:
          "No answer from the server. Check the list before trying again.",
        variant: "error",
      });
      fetchCallouts();
    } finally {
      setSaving(false);
    }
  }

  async function fillCallout(candidate: ReplacementCandidate) {
    const res = await fetch(`/api/callouts/${activeCalloutId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        replacementStaffId: candidate.staffId,
        replacementSource: candidate.source,
        status: "filled",
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      addToast({
        title: "Failed to assign replacement",
        description: data.error ?? "Unknown error",
        variant: "error",
      });
      if (res.status === 409) {
        // Somebody else filled it: this list is of no more use.
        setEscalationDialogOpen(false);
        setActiveCalloutId(null);
      } else if (activeCalloutId) {
        // She can no longer take it: look again at who can.
        await loadCandidates(activeCalloutId);
      }
      fetchCallouts();
      return;
    }

    const saved: { cautions?: string[] } = await res.json().catch(() => ({}));
    addToast({
      title: "Replacement assigned",
      description: [
        `${candidate.firstName} ${candidate.lastName} (${sourceLabels[candidate.source] || candidate.source}).`,
        ...(saved.cautions ?? []),
      ].join(" "),
      variant: saved.cautions?.length ? "warning" : "success",
    });
    setEscalationDialogOpen(false);
    setActiveCalloutId(null);
    setChargeNurseRequired(false);
    window.dispatchEvent(new Event("onboarding-refresh"));
    fetchCallouts();
    fetchSchedules();
  }

  async function handleCloseCallout(reason: string) {
    if (!closing || saving) return;
    setSaving(true);
    setCloseError(null);
    const failed =
      "No answer from the server. Check the list before trying again.";
    try {
      const res = await fetch(`/api/callouts/${closing.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "unfilled_approved",
          closeReason: reason,
        }),
      });
      if (!res.ok) {
        setCloseError(
          errorTextFrom(await res.json().catch(() => null), failed),
        );
      } else {
        const saved = await res.json().catch(() => null);
        setClosing(null);
        addToast({
          title: saved?.putBack
            ? "Callout closed"
            : "Callout closed without a replacement",
          description: saved?.putBack
            ? `${saved.putBack} is back on the shift.`
            : reason,
          variant: "success",
        });
        if (saved?.putBack) fetchSchedules();
        window.dispatchEvent(new Event("onboarding-refresh"));
      }
    } catch {
      setCloseError(failed);
    } finally {
      setSaving(false);
    }
    fetchCallouts();
  }

  /** Reads who can cover the callout; false (and why, on screen) when it cannot. */
  async function loadCandidates(calloutId: string): Promise<boolean> {
    const failed = "Please try again.";
    let error = failed;
    try {
      const res = await fetch(`/api/callouts/${calloutId}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setCostUnavailable(false);
        setEscalationOptions(data.escalationOptions ?? []);
        setChargeNurseRequired(data.chargeNurseRequired ?? false);
        return true;
      }
      error = errorTextFrom(data, failed);
    } catch {
      // No answer: the general text.
    }
    addToast({
      title: "Could not load the replacement list",
      description: error,
      variant: "error",
    });
    return false;
  }

  async function findReplacementForCallout(calloutId: string) {
    if (!(await loadCandidates(calloutId))) {
      fetchCallouts();
      return;
    }
    setActiveCalloutId(calloutId);
    setShowAllCandidates(false);
    setEscalationDialogOpen(true);
  }

  // Get assignments from selected schedule for the log dialog
  const allScheduleAssignments = selectedScheduleId
    ? (schedules
        .find((s) => s.id === selectedScheduleId)
        ?.shifts.flatMap((sh) =>
          // Only a shift she still works can be called out of.
          sh.assignments
            .filter((a) => isWorkingStatus(a.status))
            .map((a) => ({
              ...a,
              shiftId: sh.id,
              shiftDate: sh.date,
              shiftName: sh.name,
            })),
        ) ?? [])
    : [];

  // Unique staff for the filter dropdown
  const staffInSchedule = Array.from(
    new Map(
      allScheduleAssignments.map((a) => [
        a.staffId,
        {
          id: a.staffId,
          firstName: a.staffFirstName,
          lastName: a.staffLastName,
          role: a.staffRole,
          homeUnit: a.staffHomeUnit,
        },
      ]),
    ).values(),
  ).sort((a, b) =>
    `${a.firstName} ${a.lastName}`.localeCompare(
      `${b.firstName} ${b.lastName}`,
    ),
  );

  // Assignments filtered to the selected staff member
  const scheduleAssignments = staffFilter
    ? allScheduleAssignments.filter((a) => a.staffId === staffFilter)
    : allScheduleAssignments;

  // While practice is active, acting on a NON-practice (real) callout confirms first.
  function guardRealAction(c: CalloutRecord, act: () => void) {
    if (practiceActive && !isPracticeCallout(c)) {
      setPendingRealAction(() => act);
      setConfirmRealOpen(true);
      return;
    }
    act();
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Callout Management</h1>
          <p className="mt-1 text-muted-foreground">
            {countOf(
              calloutCounts(callouts.filter((c) => c.counted)).stillOpen,
              "open callout",
            )}
          </p>
        </div>
        <Button
          onClick={() => {
            // The page may have been open for a while: read the shifts again.
            fetchSchedules();
            setLogDialogOpen(true);
          }}
        >
          Log Callout
        </Button>
      </div>

      <GuideNudge />

      <Card>
        <CardHeader>
          <CardTitle>Callout History</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={fetchCallouts}>
                Try again
              </Button>
            </div>
          ) : callouts.length === 0 ? (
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
                  <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                  <line x1="22" x2="2" y1="2" y2="22" />
                </svg>
              </div>
              <p className="font-medium">No callouts recorded</p>
              <p className="mt-1 text-sm text-muted-foreground">
                When a nurse can&apos;t make a scheduled shift, log it here —
                you&apos;ll get ranked replacement candidates.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Shift</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Called Out</TableHead>
                  <TableHead>Replacement</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Status</TableHead>
                  <TableActionsHead>Actions</TableActionsHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {callouts.map((c) => {
                  const isPractice = isPracticeCallout(c);
                  return (
                    <TableRow
                      key={c.id}
                      className={
                        isPractice
                          ? "bg-amber-50 dark:bg-amber-950/20"
                          : undefined
                      }
                    >
                      <TableCell className="font-medium">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {c.staffFirstName} {c.staffLastName}
                          {isPractice && (
                            <Badge variant="default" className="text-xs">
                              Practice
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        <div>
                          {c.shiftDate
                            ? formatDateAs(c.shiftDate, "M/d/yyyy")
                            : "—"}
                        </div>
                        {c.shiftName && <div>{c.shiftName}</div>}
                      </TableCell>
                      <TableCell className="min-w-32 break-words whitespace-normal">
                        {reasonLabels[c.reason] ?? c.reason}
                        {c.reasonDetail &&
                          stripPracticeMarker(c.reasonDetail) && (
                            <p className="text-xs text-muted-foreground">
                              {stripPracticeMarker(c.reasonDetail)}
                            </p>
                          )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        <div>
                          {parseDbTime(c.calledOutAt)?.toLocaleDateString() ??
                            "—"}
                        </div>
                        <div>
                          {parseDbTime(c.calledOutAt)?.toLocaleTimeString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        {c.replacementFirstName
                          ? `${c.replacementFirstName} ${c.replacementLastName}`
                          : "—"}
                      </TableCell>
                      <TableCell>
                        {c.replacementSource
                          ? (sourceLabels[c.replacementSource] ??
                            c.replacementSource)
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            c.status === "filled"
                              ? "default"
                              : c.status === "open"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {CALLOUT_STATUS_LABELS[c.status] ?? c.status}
                        </Badge>
                        {c.scheduleArchived && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Archived schedule, not counted
                          </p>
                        )}
                        {closeReasonOf(c.escalationStepsTaken) && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {closeReasonOf(c.escalationStepsTaken)}
                          </p>
                        )}
                      </TableCell>
                      <TableActionsCell>
                        <div className="flex items-center gap-1">
                          {c.status === "open" && (
                            <div className="flex flex-col gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  guardRealAction(c, () =>
                                    findReplacementForCallout(c.id),
                                  )
                                }
                              >
                                Find Replacement
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  guardRealAction(c, () => {
                                    setCloseError(null);
                                    setClosing(c);
                                  })
                                }
                              >
                                Close without a replacement
                              </Button>
                            </div>
                          )}
                          {c.status !== "open" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setDetailCallout(c)}
                            >
                              View
                            </Button>
                          )}
                          <EntityHistoryDialog
                            entityId={c.id}
                            entityType="callout"
                            title="Callout History"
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

      {/* Callout Detail Dialog */}
      <Dialog
        open={!!detailCallout}
        onOpenChange={(open) => {
          if (!open) setDetailCallout(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Callout Detail</DialogTitle>
          </DialogHeader>
          {detailCallout && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <span className="font-medium text-muted-foreground">Staff</span>
                <span>
                  {detailCallout.staffFirstName} {detailCallout.staffLastName}
                </span>

                <span className="font-medium text-muted-foreground">Shift</span>
                <span>
                  {detailCallout.shiftDate
                    ? formatDateAs(detailCallout.shiftDate, "M/d/yyyy")
                    : "—"}
                  {detailCallout.shiftName
                    ? ` — ${detailCallout.shiftName}`
                    : ""}
                </span>

                <span className="font-medium text-muted-foreground">
                  Reason
                </span>
                <span>
                  {reasonLabels[detailCallout.reason] ?? detailCallout.reason}
                  {detailCallout.reasonDetail &&
                    stripPracticeMarker(detailCallout.reasonDetail) && (
                      <span className="block text-muted-foreground">
                        {stripPracticeMarker(detailCallout.reasonDetail)}
                      </span>
                    )}
                </span>

                <span className="font-medium text-muted-foreground">
                  Called Out
                </span>
                <span>
                  {parseDbTime(detailCallout.calledOutAt)?.toLocaleString() ??
                    "—"}
                </span>

                <span className="font-medium text-muted-foreground">
                  Replacement
                </span>
                <span>
                  {detailCallout.replacementFirstName
                    ? `${detailCallout.replacementFirstName} ${detailCallout.replacementLastName}`
                    : "—"}
                </span>

                <span className="font-medium text-muted-foreground">
                  Source
                </span>
                <span>
                  {detailCallout.replacementSource
                    ? (sourceLabels[detailCallout.replacementSource] ??
                      detailCallout.replacementSource)
                    : "—"}
                </span>

                {closeReasonOf(detailCallout.escalationStepsTaken) && (
                  <>
                    <span className="font-medium text-muted-foreground">
                      Closed without a replacement
                    </span>
                    <span>
                      {closeReasonOf(detailCallout.escalationStepsTaken)}
                    </span>
                  </>
                )}

                {detailCallout.resolvedAt && (
                  <>
                    <span className="font-medium text-muted-foreground">
                      Resolved
                    </span>
                    <span>
                      {parseDbTime(
                        detailCallout.resolvedAt,
                      )?.toLocaleString() ?? "—"}
                    </span>
                  </>
                )}

                {detailCallout.resolvedBy && (
                  <>
                    <span className="font-medium text-muted-foreground">
                      Resolved By
                    </span>
                    <span>{detailCallout.resolvedBy}</span>
                  </>
                )}
              </div>

              {searchSteps(detailCallout.escalationStepsTaken).length > 0 && (
                <div>
                  <p className="mb-1 font-medium text-muted-foreground">
                    Escalation Steps
                  </p>
                  <ul className="space-y-1 rounded-md border p-2">
                    {searchSteps(detailCallout.escalationStepsTaken).map(
                      (step, i) => (
                        <li
                          key={i}
                          className="flex items-center justify-between text-xs"
                        >
                          <span>{step.step}</span>
                          <Badge
                            variant={
                              step.result === "filled" ? "default" : "secondary"
                            }
                            className="text-[10px]"
                          >
                            {step.result}
                          </Badge>
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {closing && (
        <CloseCalloutDialog
          key={closing.id}
          staffName={`${closing.staffFirstName} ${closing.staffLastName}`}
          shift={[
            closing.shiftName,
            closing.shiftDate && formatDateAs(closing.shiftDate, "M/d/yyyy"),
          ]
            .filter(Boolean)
            .join(" on ")}
          shiftOver={closing.shiftOver}
          saving={saving}
          error={closeError}
          onCancel={() => setClosing(null)}
          onConfirm={handleCloseCallout}
        />
      )}

      {/* Log Callout Dialog */}
      <Dialog
        open={logDialogOpen}
        onOpenChange={(open) => {
          setLogDialogOpen(open);
          if (!open) {
            setStaffFilter("");
            setSelectedAssignment(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Log a Callout</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Schedule</Label>
              <Select
                value={selectedScheduleId}
                onValueChange={(v) => {
                  setSelectedScheduleId(v);
                  setStaffFilter("");
                  setSelectedAssignment(null);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select schedule" />
                </SelectTrigger>
                <SelectContent>
                  {schedules.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {staffInSchedule.length > 0 && (
              <div>
                <Label htmlFor="callout-staff">Staff member</Label>
                <StaffPicker
                  id="callout-staff"
                  label="Staff member"
                  staff={staffInSchedule}
                  value={staffFilter}
                  onChange={(v) => {
                    setStaffFilter(v);
                    setSelectedAssignment(null);
                  }}
                  placeholder="Select staff member"
                />
              </div>
            )}

            {staffFilter && scheduleAssignments.length > 0 && (
              <div>
                <Label>Shift</Label>
                <Select
                  value={selectedAssignment?.assignmentId ?? ""}
                  onValueChange={(v) => {
                    const a = scheduleAssignments.find((x) => x.id === v);
                    if (a) {
                      setSelectedAssignment({
                        assignmentId: a.id,
                        staffId: a.staffId,
                        shiftId: a.shiftId,
                      });
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select shift" />
                  </SelectTrigger>
                  <SelectContent>
                    {scheduleAssignments.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.shiftDate} — {a.shiftName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <Label>Reason</Label>
              <Select value={calloutReason} onValueChange={setCalloutReason}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sick">Sick</SelectItem>
                  <SelectItem value="family_emergency">
                    Family Emergency
                  </SelectItem>
                  <SelectItem value="personal">Personal</SelectItem>
                  <SelectItem value="no_show">No Show</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Details (optional)</Label>
              <Input
                value={calloutDetail}
                onChange={(e) => setCalloutDetail(e.target.value)}
                placeholder="Additional details..."
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setLogDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleLogCallout}
                disabled={!selectedAssignment || saving}
              >
                {saving ? "Saving..." : "Log Callout"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Escalation Options Dialog */}
      <Dialog
        open={escalationDialogOpen}
        onOpenChange={setEscalationDialogOpen}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Replacement Candidates</DialogTitle>
          </DialogHeader>

          {/* Charge nurse warning banner */}
          {chargeNurseRequired && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <span className="font-medium">
                ⚠️ Original nurse held the charge role.
              </span>{" "}
              Only Level 4+ charge-qualified staff are eligible.
              {escalationOptions.filter(
                (x) => x.isEligible && x.isChargeNurseQualified,
              ).length === 0 && (
                <span className="mt-0.5 block font-medium">
                  No charge-qualified candidates available — escalate to agency
                  or reassign charge manually.
                </span>
              )}
            </div>
          )}

          <div className="space-y-2">
            {(() => {
              // The top-ranked candidate the manager can actually assign (eligible
              // and available) is the recommended pick. Mark it so both this list
              // and the open-shifts list present their #1 the same way.
              const bestMatchStaffId = escalationOptions.find(
                (x) => x.isEligible && x.isAvailable,
              )?.staffId;
              const shown = visibleCandidates(
                escalationOptions,
                showAllCandidates,
              );
              return shown.map((c, idx) => {
                const eligibleCount = escalationOptions.filter(
                  (x) => x.isEligible,
                ).length;
                const showDivider =
                  !c.isEligible && idx > 0 && shown[idx - 1].isEligible;
                const isBestMatch = c.staffId === bestMatchStaffId;
                return (
                  <div key={c.staffId}>
                    {showDivider && (
                      <p className="py-1 text-xs font-medium text-muted-foreground">
                        {eligibleCount === 0
                          ? "No eligible candidates"
                          : "Not eligible"}
                      </p>
                    )}
                    <div
                      className={`rounded-md border px-3 py-2 ${
                        !c.isEligible
                          ? "border-red-200 bg-red-50 opacity-70"
                          : !c.isAvailable
                            ? "opacity-60"
                            : ""
                      }`}
                    >
                      {/* Name row */}
                      <div className="flex items-center justify-between">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium">
                            {c.firstName} {c.lastName}
                          </span>
                          {isBestMatch && (
                            <Badge className="text-xs">Best match</Badge>
                          )}
                          <Badge variant="secondary" className="text-xs">
                            {roleLabel(c.role)}
                          </Badge>
                          <Badge variant="outline" className="text-xs">
                            {sourceLabels[c.source] ?? c.source}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            Lv {c.icuCompetencyLevel}/5
                          </span>
                          {c.hoursThisWeek > 0 && (
                            <Badge
                              className={`text-[10px] px-1 py-0 ${
                                c.wouldBeOvertime
                                  ? "bg-orange-500 text-white"
                                  : "bg-slate-200 text-slate-800"
                              }`}
                            >
                              {c.hoursThisWeek}h
                              {c.wouldBeOvertime ? " OT" : " this wk"}
                            </Badge>
                          )}
                          {c.isEligible && !c.isAvailable && (
                            <span className="text-xs text-orange-500">
                              Busy
                            </span>
                          )}
                        </div>
                        <Button
                          size="sm"
                          disabled={!c.isAvailable || !c.isEligible || saving}
                          onClick={() => handleFillCallout(c)}
                          className="ml-2 shrink-0"
                        >
                          Assign
                        </Button>
                      </div>

                      {/* What this shift would cost with her (not a score) */}
                      {(() => {
                        const cost = candidateCostLabel(c);
                        if (cost === null && !costUnavailable) return null;
                        return (
                          <p className="mt-1 pl-1 text-xs text-muted-foreground">
                            {cost === null
                              ? "Cost unavailable"
                              : `Cost of this shift: ${cost}`}
                          </p>
                        );
                      })()}

                      {/* Pros */}
                      {c.isEligible && c.reasons.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 pl-1">
                          {c.reasons.map((r, i) => (
                            <li
                              key={i}
                              className="flex items-start gap-1 text-xs text-muted-foreground"
                            >
                              <span className="mt-px text-green-600 font-medium shrink-0">
                                ✓
                              </span>
                              {r}
                            </li>
                          ))}
                        </ul>
                      )}

                      {/* Cons (eligible candidates) */}
                      {c.isEligible &&
                        (() => {
                          const cons: { text: string; red?: boolean }[] = [];
                          if (c.wouldBeOvertime)
                            cons.push({
                              text: `Overtime — ${c.hoursThisWeek}h this week (OT pay applies)`,
                            });
                          for (const caution of c.cautions ?? [])
                            cons.push({ text: caution });
                          if (chargeNurseRequired && !c.isChargeNurseQualified)
                            cons.push({
                              text: "Not charge nurse qualified — hard rule violation",
                              red: true,
                            });
                          if (cons.length === 0) return null;
                          return (
                            <ul className="mt-1 space-y-0.5 pl-1">
                              {cons.map((con, i) => (
                                <li
                                  key={i}
                                  className={`flex items-start gap-1 text-xs ${con.red ? "text-red-600" : "text-amber-600"}`}
                                >
                                  <span className="mt-px shrink-0">✗</span>
                                  {con.text}
                                </li>
                              ))}
                            </ul>
                          );
                        })()}

                      {/* Rest hours before shift */}
                      {c.isEligible && (
                        <p
                          className={`mt-1 pl-1 text-xs ${
                            c.restHoursBefore !== undefined &&
                            c.restHoursBefore < 12
                              ? "text-amber-600"
                              : "text-muted-foreground"
                          }`}
                        >
                          · Rest before shift:{" "}
                          {c.restHoursBefore !== undefined
                            ? `${Math.round(c.restHoursBefore)}h${c.restHoursBefore < 12 ? " — short turnaround" : ""}`
                            : "24h+"}
                        </p>
                      )}

                      {/* Ineligibility reasons */}
                      {!c.isEligible && c.ineligibilityReasons.length > 0 && (
                        <ul className="mt-1 space-y-0.5 pl-1">
                          {c.ineligibilityReasons.map((r, i) => (
                            <li
                              key={i}
                              className="flex items-start gap-1 text-xs text-red-600"
                            >
                              <span className="mt-px shrink-0">✗</span>
                              {r}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                );
              });
            })()}
            {!showAllCandidates &&
              visibleCandidates(escalationOptions, false).length <
                escalationOptions.length && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowAllCandidates(true)}
                >
                  Show all ({escalationOptions.length})
                </Button>
              )}
            {escalationOptions.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No candidates available.
              </p>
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
        kind="callout"
        onConfirm={() => {
          pendingRealAction?.();
          setPendingRealAction(null);
        }}
      />
    </div>
  );
}
