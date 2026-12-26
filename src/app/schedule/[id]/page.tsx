"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { FoldedNote } from "@/components/schedule/folded-line";
import { GuideNudge } from "@/components/ui/guide-nudge";
import {
  weekendsInARow,
  type FoldedLine,
} from "@/lib/scenarios/variant-wording";
import { GuideDot } from "@/components/ui/guide-dot";
import { useToast } from "@/components/ui/toast";
import { guideForSchedule } from "@/lib/onboarding/guide";
import { MustFixList } from "@/components/schedule/must-fix-list";
import { mustFix, mustFixSummary } from "@/lib/schedules/must-fix";
import { flagName } from "@/lib/schedules/flag-names";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import { ScheduleGrid } from "@/components/schedule/schedule-grid";
import { NurseGrid } from "@/components/schedule/nurse-grid";
import {
  ScheduleViews,
  useScheduleView,
} from "@/components/schedule/schedule-views";
import { GridLegend } from "@/components/schedule/grid-legend";
import { AssignmentDialog } from "@/components/schedule/assignment-dialog";
import { ChangeReasonDialog } from "@/components/schedule/change-reason-dialog";
import { ShiftViolationsModal } from "@/components/schedule/shift-violations-modal";
import { GenerateAllDialog } from "@/components/schedule/generate-all-dialog";
import { ReplaceDraftDialog } from "@/components/schedule/replace-draft-dialog";
import {
  CANNOT_CHECK_MESSAGE,
  decideGenerate,
  type WaitingRequests,
  decideGenerateAll,
  type ConfirmLine,
  type ConfirmMember,
} from "@/lib/scenarios/generate-all-confirm";
import { formatDateOnly, formatDateRange } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import type { NurseGridSource } from "@/lib/schedules/nurse-grid-source";
import type { HolidayFlag } from "@/lib/engine/rules/types";
import { holidayFlagWords } from "@/lib/schedules/holiday-flags";
import { printedStatus, scheduleHeading } from "@/lib/schedules/heading";
import { isWeekend as isWeekendDate } from "@/lib/date/week";
import { fetchJson, FetchJsonError } from "@/lib/fetch-json";
import { staffNameFor, staffNamesOf } from "@/lib/schedules/staff-names";
import {
  PREFERENCES,
  countPreferenceFlags,
  isPreferenceFlag,
  leaveNightsNote,
  preferenceFlagRows,
} from "@/lib/schedules/preference-flags";
import {
  PER_DIEM_WEEKENDS_NOTE,
  type WorthALook,
} from "@/lib/schedules/worth-a-look";
import { WorthALookNotes } from "@/components/schedule/worth-a-look-notes";
import { WeekendShareNote } from "@/components/schedule/weekend-share-note";
import type {
  HolidayShareFigures,
  WeekendShareFigures,
} from "@/lib/scenarios/fairness-order";
import { errorTextFrom } from "@/lib/api-error";
import { countOf } from "@/lib/text/count";
import type { Coverage } from "@/lib/staffing/coverage";
import type { ShiftNeed } from "@/lib/staffing/need";
import { roleLabel } from "@/lib/staffing/labels";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { publishGate, summariseGaps } from "@/lib/schedules/publish-gate";
import {
  RULES_AND_GAPS,
  publishWording,
  gapsRecordedMessage,
  workingAssignmentCount,
} from "@/lib/schedules/publish-wording";
import { LaborCostCard } from "@/components/cost/labor-cost-card";
import type { LaborCostJson } from "@/lib/cost/labor-cost";
import type { CountTotals } from "@/lib/staffing/shift-counts";

interface ShiftAssignment {
  id: string;
  staffId: string;
  status: string;
  isChargeNurse: boolean;
  isOvertime: boolean;
  staffFirstName: string;
  staffLastName: string;
  staffRole: string;
  staffCompetency: number;
}

interface ShiftData {
  id: string;
  date: string;
  shiftType: string;
  name: string;
  startTime?: string;
  endTime?: string;
  durationHours?: number;
  requiredStaffCount: number;
  need?: ShiftNeed;
  coverage?: Coverage;
  coverageLine?: string;
  requiresChargeNurse: boolean;
  countsTowardStaffing?: boolean;
  actualCensus: number | null;
  acuityLevel: "blue" | "green" | "yellow" | "red" | null;
  assignments: ShiftAssignment[];
}

interface HoursAgainstContractRow {
  staffId: string;
  name: string;
  role: string;
  employmentType: string;
  contractHours: number;
  scheduledHours: number;
  difference: number;
  hoursInOtherUnits?: number;
}

interface ScheduleData {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  unit: string;
  status: string;
  amendmentCount?: number;
  /** A generation is pending or running for this schedule; changes are refused meanwhile. */
  generationInProgress?: boolean;
  /** Requests still waiting on it (swaps, callouts, open shifts). */
  waitingRequests?: WaitingRequests;
  /** Largest absolute difference first; absent from older responses. */
  hoursAgainstContract?: HoursAgainstContractRow[];
  /** Who has a row in the "By nurse" view, their leave, and the holidays. */
  nurseGrid: NurseGridSource;
  /** Weekends per regular nurse as the schedule stands, and who is far below her share (1.33.0). */
  weekendShare?: WeekendShareFigures | null;
  holidayShare?: HolidayShareFigures | null;
  /** Names of the nurses either share names. */
  shareNames?: Record<string, string>;
  /** Why this schedule does not count for cover or history; null when it does. */
  notCounted?: string | null;
  /** Which option it holds, and whether it was changed since; null before the first generation. */
  optionAppliedLine?: string | null;
  /** Weekends in a row as the schedule stands, earlier schedules counted (1.34.0); null on an empty schedule. */
  weekendRunsLine?: string | null;
  /** The option cards' line on unmet preferences, for the schedule as it stands (1.38.0). */
  preferencesLine?: string | null;
  weekendDaysOff?: FoldedLine | null;
  weekendDaysOffGaveWay?: number;
  /** How many that line counts. */
  unmetPreferences?: number;
  /** Runs over the limit that go on into the next schedule; null when none. */
  runsIntoNextLine?: string | null;
  /** The option cards' line on per-diem nurses with many weekends (1.41.3); null when none. */
  perDiemWeekendsLine?: string | null;
  /** Short notes for the top of the page (1.41.4); absent from older responses. */
  worthALook?: WorthALook[];
  /** Which earlier schedules those weekends were read from (1.34.0). */
  historyLine?: string | null;
  /** Counted as on the dashboard, the To do page and the leader summary. */
  totals: CountTotals;
  shifts: ShiftData[];
}

/** A change to a published schedule waiting on the manager's reason. */
type PendingChange =
  | { kind: "assign"; shiftId: string; staffId: string; isChargeNurse: boolean }
  | { kind: "remove"; assignmentId: string }
  | { kind: "unpublish" }
  | { kind: "publish_with_gaps" };

interface RuleViolation {
  ruleId: string;
  ruleName: string;
  ruleType: "hard" | "soft";
  shiftId: string;
  staffId?: string;
  description: string;
  penaltyScore?: number;
  kind?: "night-before-leave";
  holiday?: HolidayFlag;
}

interface EvalResult {
  isValid: boolean;
  hardViolations: RuleViolation[];
  softViolations: RuleViolation[];
  totalPenalty: number;
}

/** How many nurses the Fairness Flags box lists before "Show all". */
const FLAGGED_STAFF_SHOWN = 6;

// One empty list, so the "By nurse" grid is not worked out again on every draw.
const NONE: never[] = [];

/** The period's usual shift length: the most common duration, a tie to the longer. */
function usualShiftHours(shifts: ShiftData[]): number {
  const counts = new Map<number, number>();
  for (const sh of shifts) {
    if (sh.durationHours) {
      counts.set(sh.durationHours, (counts.get(sh.durationHours) ?? 0) + 1);
    }
  }
  let best = 12;
  let bestCount = -1;
  for (const [hours, n] of counts) {
    if (n > bestCount || (n === bestCount && hours > best)) {
      best = hours;
      bestCount = n;
    }
  }
  return best;
}

export default function ScheduleBuilderPage() {
  const params = useParams();
  const router = useRouter();
  const { addToast } = useToast();
  const { guide: appGuide } = useOnboarding();
  const [view, setView] = useScheduleView();
  const scheduleId = params.id as string;

  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [evaluation, setEvaluation] = useState<EvalResult | null>(null);
  // The labour cost (manager-only route): null when it cannot be read, e.g. a
  // signed-in nurse gets a 403 — then no card is shown, and no error either.
  const [laborCost, setLaborCost] = useState<LaborCostJson | null>(null);
  // Counts cost requests: an answer that is not for the latest one is ignored,
  // so two quick actions cannot leave the older figure on screen.
  const costRequestId = useRef(0);
  const [selectedShift, setSelectedShift] = useState<ShiftData | null>(null);
  // Why the last Assign or Remove was refused, shown in the shift window.
  const [changeError, setChangeError] = useState<string | null>(null);
  // What the server said after an Assign (an open request still stands).
  const [changeNote, setChangeNote] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [violationsModalOpen, setViolationsModalOpen] = useState(false);
  const [selectedShiftForViolations, setSelectedShiftForViolations] =
    useState<ShiftData | null>(null);
  const [selectedViolations, setSelectedViolations] = useState<RuleViolation[]>(
    [],
  );
  const [publishing, setPublishing] = useState(false);
  // One draft per unit with exactly these dates (this one for its own unit),
  // from the generate route; "Generate all units" is offered only when there
  // are several.
  const [groupSize, setGroupSize] = useState(0);
  const [startingGroup, setStartingGroup] = useState(false);
  // One press of "Generate Schedule" starts the run (1.38.0).
  const [starting, setStarting] = useState(false);
  const [askReplace, setAskReplace] = useState(false);
  const [showAllFlagged, setShowAllFlagged] = useState(false);
  // The units the run would replace, while the manager is asked first.
  const [confirmLines, setConfirmLines] = useState<ConfirmLine[] | null>(null);
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(
    null,
  );

  // The schedule on screen stays while it is read again (after a change, or on
  // coming back to the tab), so the page keeps its place.
  const loadedId = useRef<string | null>(null);
  const fetchSchedule = useCallback(async () => {
    if (loadedId.current !== scheduleId) setLoading(true);
    setLoadError(null);
    // The cost is fetched alongside the schedule and never fails the load.
    const requestId = ++costRequestId.current;
    fetch(`/api/schedules/${scheduleId}/cost`)
      .then((res) => (res.ok ? (res.json() as Promise<LaborCostJson>) : null))
      .catch(() => null)
      .then((cost) => {
        if (requestId === costRequestId.current) setLaborCost(cost);
      });
    try {
      setSchedule(
        await fetchJson<ScheduleData>(`/api/schedules/${scheduleId}`),
      );
      loadedId.current = scheduleId;
    } catch (err) {
      if (err instanceof FetchJsonError && err.status === 404) {
        setSchedule(null);
      } else {
        setLoadError(
          "Couldn't load the schedule. The server may be restarting — try again in a moment.",
        );
      }
    } finally {
      setLoading(false);
    }
  }, [scheduleId]);

  const runEvaluation = useCallback(async () => {
    const res = await fetch("/api/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scheduleId }),
    });
    const data = await res.json();
    setEvaluation(data);
  }, [scheduleId]);

  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule]);

  useEffect(() => {
    if (schedule) {
      runEvaluation();
    }
  }, [schedule, runEvaluation]);

  // Re-fetch whenever the user returns to this tab/page (e.g. after changing census).
  // fetchSchedule state change triggers runEvaluation automatically via the effect above.
  useEffect(() => {
    const handleVisibility = () => {
      if (!document.hidden) fetchSchedule();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, [fetchSchedule]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/scenarios/generate/group?scheduleId=${scheduleId}`)
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((body) => {
        if (!cancelled) setGroupSize(body.members?.length ?? 0);
      })
      .catch(() => {
        if (!cancelled) setGroupSize(0);
      });
    return () => {
      cancelled = true;
    };
  }, [scheduleId]);

  // While a generation is pending or running the schedule is cleared and
  // rewritten, so the server refuses changes. Look again every few seconds and
  // load the schedule when it has finished (the quiet check does not reload the
  // grid or the evaluation while nothing has changed).
  const generating = schedule?.generationInProgress === true;
  useEffect(() => {
    if (!generating) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/schedules/${scheduleId}`);
        if (!res.ok) return;
        const fresh: ScheduleData = await res.json();
        if (!fresh.generationInProgress) setSchedule(fresh);
      } catch {
        // try again at the next tick
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [generating, scheduleId]);

  function handleGenerate() {
    const next = decideGenerate({
      status: schedule?.status ?? "",
      assignmentCount,
      waitingRequests: schedule?.waitingRequests,
    });
    if (next === "start") void startGenerate();
    else if (next === "ask") setAskReplace(true);
    else openOptions();
  }

  const openOptions = () => router.push(`/scenarios?scheduleId=${scheduleId}`);

  // The run is started here and the variants page only follows it (&job=), so
  // opening, refreshing or going back to that page never starts one.
  async function startGenerate() {
    setStarting(true);
    try {
      const res = await fetch("/api/scenarios/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId }),
      });
      const data = await res.json().catch(() => ({}));
      // A run already under way is refused with its job: follow that one.
      if (typeof data.jobId === "string") {
        router.push(`/scenarios?scheduleId=${scheduleId}&job=${data.jobId}`);
        return;
      }
      addToast({
        title: "Could not generate the schedule",
        description: errorTextFrom(data, "Please try again."),
        variant: "error",
      });
    } catch {
      addToast({
        title: "Could not generate the schedule",
        description: "Please try again.",
        variant: "error",
      });
    } finally {
      setStarting(false);
    }
  }

  // The run replaces every listed unit's schedule, and the server does not
  // refuse to replace assignments. So the click looks up the group afresh
  // (counts may have changed since the page loaded): when a unit has
  // assignments the manager is asked first; with none it starts at once; and
  // when the lookup fails nothing is started (decideGenerateAll).
  async function handleGenerateAllUnits() {
    setStartingGroup(true);
    try {
      let members: ConfirmMember[] | null = null;
      try {
        const res = await fetch(
          `/api/scenarios/generate/group?scheduleId=${scheduleId}`,
        );
        if (res.ok) {
          const body = await res.json();
          if (Array.isArray(body?.members)) members = body.members;
        }
      } catch {
        // members stays null: cannot check
      }
      const decision = decideGenerateAll(members);
      if (decision.action === "cannot-check") {
        addToast({
          title: "Could not generate all units",
          description: CANNOT_CHECK_MESSAGE,
          variant: "error",
        });
        return;
      }
      if (decision.action === "ask") {
        setConfirmLines(decision.lines);
        return;
      }
      await startGenerateAllUnits();
    } finally {
      setStartingGroup(false);
    }
  }

  async function startGenerateAllUnits() {
    setStartingGroup(true);
    try {
      const res = await fetch("/api/scenarios/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId, allUnits: true }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        addToast({
          title: "Could not generate all units",
          description: data.error ?? "Unknown error",
          variant: "error",
        });
        return;
      }
      // The variants page shows each unit's progress and outcome.
      // &group=1: the variants page shows each unit's outcome even if the run
      // has finished by the time it loads.
      router.push(`/scenarios?scheduleId=${scheduleId}&group=1`);
    } finally {
      setStartingGroup(false);
    }
  }

  const isPublished = schedule?.status === "published";
  // What publishing needs: nothing, a recorded reason (open staffing gaps
  // only), or a fix (publish-gate.ts; the server applies the same gate).
  const gate = evaluation ? publishGate(evaluation.hardViolations) : null;
  const assignmentCount = workingAssignmentCount(schedule?.shifts ?? []);
  const wording = publishWording({
    assignmentCount,
    gate,
    published: isPublished,
    generating,
  });

  /** Sends an Assign or Remove; null (and the reason in the window) when refused. */
  async function saveChange(
    url: string,
    init: RequestInit,
  ): Promise<Record<string, unknown> | null> {
    const failed = "The change could not be saved. Please try again.";
    setChangeError(null);
    try {
      const res = await fetch(url, init);
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      setChangeError(errorTextFrom(data, failed));
    } catch {
      setChangeError(failed);
    }
    return null;
  }

  async function submitAssign(
    shiftId: string,
    staffId: string,
    isChargeNurse: boolean,
    reason?: string,
  ) {
    const data = await saveChange(`/api/schedules/${scheduleId}/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shiftId, staffId, isChargeNurse, reason }),
    });
    if (!data) return;
    setChangeNote(typeof data.note === "string" ? data.note : null);
    if (reason) {
      addToast({
        title: "Published schedule amended",
        description:
          "The nurse has been notified and the change is in the audit trail.",
        variant: "success",
      });
    }
    setDialogOpen(false);
    setSelectedShift(null);
    fetchSchedule();
  }

  async function submitRemove(assignmentId: string, reason?: string) {
    const qs = new URLSearchParams({ assignmentId });
    if (reason) qs.set("reason", reason);
    const data = await saveChange(
      `/api/schedules/${scheduleId}/assignments?${qs.toString()}`,
      { method: "DELETE" },
    );
    if (!data) return;
    setChangeNote(null);
    if (reason) {
      addToast({
        title: "Published schedule amended",
        description:
          "The nurse has been notified and the change is in the audit trail.",
        variant: "success",
      });
    }
    setDialogOpen(false);
    setSelectedShift(null);
    fetchSchedule();
  }

  // On a published schedule every hand change is an amendment: ask for the
  // reason first, then submit with it. On a draft, submit straight away.
  function handleAssign(
    shiftId: string,
    staffId: string,
    isChargeNurse: boolean,
  ) {
    if (isPublished) {
      setPendingChange({ kind: "assign", shiftId, staffId, isChargeNurse });
      return;
    }
    void submitAssign(shiftId, staffId, isChargeNurse);
  }

  function handleRemove(assignmentId: string) {
    if (isPublished) {
      setPendingChange({ kind: "remove", assignmentId });
      return;
    }
    void submitRemove(assignmentId);
  }

  async function handleReasonConfirm(reason: string) {
    const change = pendingChange;
    setPendingChange(null);
    if (!change) return;
    if (change.kind === "assign") {
      await submitAssign(
        change.shiftId,
        change.staffId,
        change.isChargeNurse,
        reason,
      );
    } else if (change.kind === "remove") {
      await submitRemove(change.assignmentId, reason);
    } else if (change.kind === "publish_with_gaps") {
      await submitStatus("published", reason);
    } else {
      await submitStatus("draft", reason);
    }
  }

  function handleShiftClick(shift: ShiftData) {
    setSelectedShift(shift);
    setChangeError(null);
    setDialogOpen(true);
  }

  function handlePublish() {
    if (schedule?.status === "published") {
      // Unpublish withdraws the schedule from every nurse — needs a reason.
      setPendingChange({ kind: "unpublish" });
      return;
    }
    if (gate?.mode === "needs_reason") {
      // Open staffing gaps publish only with a recorded reason.
      setPendingChange({ kind: "publish_with_gaps" });
      return;
    }
    void submitStatus("published");
  }

  async function submitStatus(
    newStatus: "published" | "draft",
    reason?: string,
  ) {
    setPublishing(true);
    const res = await fetch(`/api/schedules/${scheduleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus, reason }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      addToast({
        title: "Could not update schedule",
        description: errorTextFrom(data, "Unknown error"),
        variant: "error",
      });
      setPublishing(false);
      return;
    }
    await fetchSchedule();
    setPublishing(false);
    if (newStatus === "published") {
      addToast({
        title: "Schedule published — nurses can now see it",
        description:
          reason && gate?.mode === "needs_reason"
            ? gapsRecordedMessage(gate.gaps.length)
            : undefined,
        variant: "success",
      });
    } else {
      addToast({
        title: "Schedule unpublished — back to draft",
        variant: "default",
      });
    }
    // Move the sidebar next-step beacon + dashboard checklist forward.
    window.dispatchEvent(new Event("onboarding-refresh"));
  }

  function handleExport() {
    const a = document.createElement("a");
    a.href = `/api/schedules/${scheduleId}/export`;
    a.download = "";
    a.click();
  }

  function handleViolationsClick(
    shift: ShiftData,
    violations: RuleViolation[],
  ) {
    setSelectedShiftForViolations(shift);
    setSelectedViolations(violations);
    setViolationsModalOpen(true);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <svg
          className="animate-spin mr-2 h-5 w-5"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
          />
        </svg>
        Loading schedule...
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3 py-24">
        <p className="text-sm text-destructive">{loadError}</p>
        <Button variant="outline" size="sm" onClick={fetchSchedule}>
          Try again
        </Button>
      </div>
    );
  }
  if (!schedule) {
    return <p className="text-muted-foreground">Schedule not found.</p>;
  }

  // The next step of the schedule that is open, not of the app's active one.
  const openSchedule = {
    status: schedule.status,
    hasAssignments: assignmentCount > 0,
    blocking: gate?.blocking.length,
    gaps: gate?.gaps.length,
  };
  const guide = appGuide && guideForSchedule(appGuide, openSchedule);

  // Nothing to fix in a schedule that is not generated yet.
  const fix = mustFix(
    wording.showViolationList ? (evaluation?.hardViolations ?? NONE) : NONE,
    schedule.shifts,
  );
  const toFix = mustFixSummary(fix, isPublished);

  // Build violations maps for the grid
  // hardViolationMap  → red border + "N hard" badge
  // softViolationMap  → yellow border + "N soft" badge (separate from hard)
  // violationDetailsMap → full details for the violations modal
  const hardViolationMap = new Map<string, string[]>();
  const softViolationMap = new Map<string, string[]>();
  const violationDetailsMap = new Map<string, RuleViolation[]>();
  if (evaluation) {
    // Collect staff-level violations (weekend shortfall, overtime, etc.)
    // These have no shiftId — they apply to a staff member across the whole schedule
    const staffViolationMap = new Map<string, RuleViolation[]>();
    for (const v of evaluation.softViolations) {
      if (!v.shiftId && v.staffId) {
        const list = staffViolationMap.get(v.staffId) ?? [];
        list.push({ ...v, ruleType: "soft" });
        staffViolationMap.set(v.staffId, list);
      }
    }

    for (const v of evaluation.hardViolations) {
      if (v.shiftId) {
        const list = hardViolationMap.get(v.shiftId) ?? [];
        list.push(v.description);
        hardViolationMap.set(v.shiftId, list);

        const details = violationDetailsMap.get(v.shiftId) ?? [];
        details.push({ ...v, ruleType: "hard" });
        violationDetailsMap.set(v.shiftId, details);
      }
    }
    for (const v of evaluation.softViolations) {
      if (v.shiftId) {
        const list = softViolationMap.get(v.shiftId) ?? [];
        list.push(v.description);
        softViolationMap.set(v.shiftId, list);

        const details = violationDetailsMap.get(v.shiftId) ?? [];
        details.push({ ...v, ruleType: "soft" });
        violationDetailsMap.set(v.shiftId, details);
      }
    }

    // Attach staff-level violations to each shift the staff member is assigned to.
    // Weekend-specific violations (consecutive-weekends, weekend-fairness) are only
    // relevant on Sat/Sun shifts — showing them on weekday shifts is misleading since
    // there is nothing a manager can do about a consecutive-weekend issue from a Monday shift.
    const WEEKEND_ONLY_RULE_IDS = new Set([
      "consecutive-weekends",
      "weekend-fairness",
    ]);
    for (const shift of schedule.shifts) {
      const isWeekendShift = isWeekendDate(shift.date);
      for (const assignment of shift.assignments) {
        // A nurse whose shift was cancelled is not on it.
        if (!isWorkingStatus(assignment.status)) continue;
        const staffViolations = staffViolationMap.get(assignment.staffId);
        if (!staffViolations?.length) continue;

        const relevantViolations = staffViolations.filter(
          (v) => !WEEKEND_ONLY_RULE_IDS.has(v.ruleId) || isWeekendShift,
        );
        if (!relevantViolations.length) continue;

        const softList = softViolationMap.get(shift.id) ?? [];
        softViolationMap.set(shift.id, [
          ...softList,
          ...relevantViolations.map((v) => v.description),
        ]);

        const details = violationDetailsMap.get(shift.id) ?? [];
        violationDetailsMap.set(shift.id, [...details, ...relevantViolations]);
      }
    }
  }

  return (
    <div data-print-page="schedule">
      {/* Here and not in globals.css: a page size rule is for every page printed. */}
      <style>
        {"@media print { @page { size: landscape; margin: 10mm; } }"}
      </style>
      <div className="mb-2 hidden print:block">
        <h1 className="text-lg font-bold">{schedule.name}</h1>
        <p className="text-xs">
          {schedule.unit} ·{" "}
          {formatDateRange(schedule.startDate, schedule.endDate)} ·{" "}
          {printedStatus(schedule.status)}
          {isPublished &&
            (schedule.amendmentCount ?? 0) > 0 &&
            `, changed ${countOf(schedule.amendmentCount ?? 0, "time")} since`}{" "}
          · Printed {formatDateOnly(hospitalToday(), true)}
        </p>
      </div>
      {generating && (
        <div className="print:hidden mb-4 -mx-6 -mt-6 px-6 max-md:pl-16 py-3 bg-amber-100 text-amber-900 text-sm font-medium">
          This schedule is being generated. Changes are paused until it
          finishes.
        </div>
      )}
      <div
        className={`print:hidden mb-6 -mx-6 px-6 py-6 gradient-primary flex flex-col gap-4 ${generating ? "" : "-mt-6"}`}
      >
        {/* Title block on its own full-width line; the buttons wrap in a row
            below it, so nothing runs off the edge at any window width. */}
        <div className="min-w-0">
          {/* On a phone the menu button lies over the corner. */}
          <p className="text-xs uppercase tracking-wider text-white/70 font-semibold mb-1 max-md:min-h-9 max-md:pl-12">
            {scheduleHeading(schedule)}
          </p>
          <h1 className="text-2xl font-bold text-white break-words">
            {schedule.name}
          </h1>
          <p className="mt-1 text-sm text-white/80">
            {formatDateRange(schedule.startDate, schedule.endDate)} |{" "}
            {schedule.unit}
          </p>
          {schedule.optionAppliedLine && (
            <p className="mt-1 text-sm text-white/80">
              {schedule.optionAppliedLine}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="secondary"
            className="bg-white/20 text-white border-white/30"
          >
            {schedule.status}
          </Badge>
          {isPublished && (schedule.amendmentCount ?? 0) > 0 && (
            <Badge
              variant="secondary"
              className="bg-amber-400/90 text-amber-950 border-amber-300"
              title="Hand changes made after publishing — each one is in the audit trail and the affected nurse was notified"
            >
              Amended ×{schedule.amendmentCount}
            </Badge>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleGenerate}
            disabled={starting}
            className="relative bg-white text-primary hover:bg-white/90 font-medium shadow-sm"
          >
            <GuideDot
              show={guide?.dot === "generate"}
              label="Suggested next step"
            />
            {starting ? "Starting…" : "Generate Schedule"}
          </Button>
          {groupSize > 1 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleGenerateAllUnits}
              disabled={startingGroup}
              className="bg-white/90 text-primary hover:bg-white font-medium shadow-sm"
            >
              {startingGroup
                ? "Starting…"
                : "Generate all units for these dates"}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={runEvaluation}
            className="bg-white/90 text-primary hover:bg-white font-medium shadow-sm"
          >
            Re-evaluate
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleExport}
            className="bg-white/90 text-primary hover:bg-white font-medium shadow-sm"
          >
            Export
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => window.print()}
            className="bg-white/90 text-primary hover:bg-white font-medium shadow-sm"
          >
            Print
          </Button>
          {schedule.status !== "published" ? (
            <div className="flex flex-col items-center">
              <Button
                variant="ghost"
                size="sm"
                onClick={handlePublish}
                disabled={publishing || !wording.canPublish}
                title={wording.title}
                className="relative bg-white/90 text-primary hover:bg-white font-medium shadow-sm disabled:cursor-not-allowed disabled:bg-white/40 disabled:text-primary/40 disabled:shadow-none"
              >
                <GuideDot
                  show={guide?.dot === "publish"}
                  label="Suggested next step"
                />
                {publishing ? (
                  "Publishing…"
                ) : (
                  <>
                    {wording.showLock && (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="mr-1 opacity-60"
                      >
                        <rect
                          width="18"
                          height="11"
                          x="3"
                          y="11"
                          rx="2"
                          ry="2"
                        />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    )}
                    {wording.label}
                  </>
                )}
              </Button>
              {wording.helper && (
                <p className="text-[11px] text-white/70 text-center mt-0.5 leading-tight">
                  {wording.helper}
                </p>
              )}
              {wording.gapHint && (
                <p className="text-[11px] text-white/70 text-center mt-0.5 leading-tight">
                  {wording.gapHint}
                </p>
              )}
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={handlePublish}
              disabled={publishing}
              className="bg-white/90 text-primary hover:bg-white font-medium shadow-sm disabled:bg-white/50 disabled:text-primary/50"
            >
              {publishing ? "Saving…" : "Unpublish"}
            </Button>
          )}
        </div>
      </div>

      {/* All that is not the schedule stays off paper. */}
      <div className="print:hidden">
        {!generating && <GuideNudge open={openSchedule} />}

        {changeNote && (
          <Alert className="mb-4 border-amber-500 bg-amber-50 dark:bg-amber-950/20">
            <AlertTitle>One more thing</AlertTitle>
            <AlertDescription className="text-foreground">
              <p>{changeNote}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChangeNote(null)}
              >
                Got it
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {/* Summary cards */}
        <div className="mb-3 grid grid-cols-3 gap-4 max-md:gap-2">
          <Card className="py-3">
            <CardContent className="max-md:px-3">
              <p className="text-sm text-muted-foreground">Fill Rate</p>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <p className="text-2xl font-bold">
                  {schedule.totals.fillRate}%
                </p>
                <p className="text-xs text-muted-foreground">
                  {schedule.totals.filled}/{schedule.totals.needed} places
                  filled
                </p>
              </div>
            </CardContent>
          </Card>
          <Card className="py-3">
            <CardContent className="max-md:px-3">
              <p className="text-sm text-muted-foreground">{RULES_AND_GAPS}</p>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <p
                  className={`text-2xl font-bold ${
                    !wording.card.showCount
                      ? "text-muted-foreground"
                      : evaluation && evaluation.hardViolations.length > 0
                        ? "text-red-600"
                        : "text-green-600"
                  }`}
                >
                  {wording.card.showCount
                    ? (evaluation?.hardViolations.length ?? "-")
                    : "—"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {wording.card.subline}
                  {toFix && (
                    <>
                      {". "}
                      <a href="#still-to-fix" className="underline">
                        See which
                      </a>
                    </>
                  )}
                </p>
              </div>
            </CardContent>
          </Card>
          <Card className="py-3">
            <CardContent className="max-md:px-3">
              <p className="text-sm text-muted-foreground">Fairness Flags</p>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <p className="text-2xl font-bold text-yellow-600">
                  {evaluation?.softViolations.length ?? "-"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Preferences & scheduling quality
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        <WorthALookNotes
          notes={schedule.worthALook ?? NONE}
          published={isPublished}
        />

        {assignmentCount === 0 && !generating && (
          <p role="status" className="mb-3 text-sm font-medium">
            Nothing is generated yet. Click Generate Schedule at the top of this
            page to fill the days.
          </p>
        )}
      </div>

      {/* Schedule grid */}
      <Card className="mb-6 py-3 print:block print:border-0 print:p-0 print:shadow-none">
        <CardContent className="print:p-0">
          <ScheduleViews
            view={view}
            onViewChange={setView}
            aside={
              toFix && (
                <p className="flex min-w-0 items-baseline gap-2 text-sm text-red-700 dark:text-red-400">
                  <span className="truncate font-medium" title={toFix.named}>
                    {toFix.named}
                  </span>
                  {toFix.more && (
                    <span className="shrink-0 font-medium">{toFix.more}</span>
                  )}
                  <a href="#still-to-fix" className="shrink-0 underline">
                    See which
                  </a>
                </p>
              )
            }
            byNurse={
              <NurseGrid
                source={schedule.nurseGrid}
                startDate={schedule.startDate}
                endDate={schedule.endDate}
                shifts={schedule.shifts}
                contract={schedule.hoursAgainstContract ?? NONE}
                ruleBroken={evaluation?.hardViolations ?? NONE}
                fairnessFlags={evaluation?.softViolations ?? NONE}
                oneShift={usualShiftHours(schedule.shifts)}
                onShiftClick={handleShiftClick}
              />
            }
            byDay={
              <>
                <GridLegend />
                <ScheduleGrid
                  shifts={schedule.shifts}
                  onShiftClick={handleShiftClick}
                  onViolationsClick={handleViolationsClick}
                  violations={hardViolationMap}
                  softViolations={softViolationMap}
                  violationDetails={violationDetailsMap}
                />
              </>
            }
          />
          <MustFixList
            fix={fix}
            published={isPublished}
            onShiftClick={handleShiftClick}
          />
        </CardContent>
      </Card>

      {/* What the grid adds up to; off paper too. */}
      <div className="print:hidden">
        {/* Violations summary — grouped by rule so 60 violations don't look like 60 separate crises */}
        {evaluation &&
          ((wording.showViolationList &&
            evaluation.hardViolations.length > 0) ||
            evaluation.softViolations.length > 0) &&
          (() => {
            // Group violations by rule name
            const hardGroups = new Map<string, number>();
            for (const v of evaluation.hardViolations) {
              hardGroups.set(v.ruleName, (hardGroups.get(v.ruleName) ?? 0) + 1);
            }
            // The preference rule in the option cards' words (1.38.0).
            const softGroups = new Map<string, number>(
              preferenceFlagRows(
                evaluation.softViolations,
                schedule.unmetPreferences ?? 0,
                schedule.weekendDaysOffGaveWay ?? 0,
              ).map((row) => [row.label, row.count]),
            );
            for (const v of evaluation.softViolations) {
              if (isPreferenceFlag(v)) continue;
              const name = flagName(v.ruleName);
              softGroups.set(name, (softGroups.get(name) ?? 0) + 1);
            }
            const { nightsBeforeLeave } = countPreferenceFlags(
              evaluation.softViolations,
            );
            const leaveNote = leaveNightsNote(nightsBeforeLeave);

            // Build staff name lookup from all assignments
            const staffNames = staffNamesOf(schedule.shifts);

            // The holidays and their days once, over the list (1.38.1).
            const holidayWords = holidayFlagWords(
              evaluation.softViolations.flatMap((v) => v.holiday ?? []),
            );

            // Group soft violations by staff member
            const staffViolationMap = new Map<
              string,
              {
                name: string;
                count: number;
                rules: Set<string>;
                holidays: string[];
              }
            >();
            for (const v of evaluation.softViolations) {
              if (v.staffId) {
                const entry = staffViolationMap.get(v.staffId) ?? {
                  name: staffNameFor(staffNames, v.staffId),
                  count: 0,
                  rules: new Set<string>(),
                  holidays: [],
                };
                entry.count++;
                entry.rules.add(
                  isPreferenceFlag(v) ? PREFERENCES : flagName(v.ruleName),
                );
                if (v.holiday)
                  entry.holidays.push(holidayWords.line(v.holiday));
                staffViolationMap.set(v.staffId, entry);
              }
            }
            const staffViolationList = [...staffViolationMap.values()].sort(
              (a, b) => b.count - a.count,
            );
            const flaggedShown = showAllFlagged
              ? staffViolationList
              : staffViolationList.slice(0, FLAGGED_STAFF_SHOWN);

            return (
              <div className="mb-6 grid gap-4 md:grid-cols-2">
                {evaluation.hardViolations.length > 0 &&
                  wording.showViolationList && (
                    <Card className="border-red-200">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm text-red-600">
                          {RULES_AND_GAPS} — {evaluation.hardViolations.length}{" "}
                          total {wording.listSuffix}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <ul className="space-y-1">
                          {[...hardGroups.entries()]
                            .sort((a, b) => b[1] - a[1])
                            .map(([rule, count]) => (
                              <li
                                key={rule}
                                className="flex items-center justify-between text-sm"
                              >
                                <span className="text-muted-foreground">
                                  {rule}
                                </span>
                                <Badge
                                  variant="destructive"
                                  className="ml-2 text-xs"
                                >
                                  {count}
                                </Badge>
                              </li>
                            ))}
                        </ul>
                        <p className="mt-3 text-xs text-muted-foreground">
                          Each one is listed under the grid above, with its day
                          and shift. Click its line to open the shift and fix
                          it.
                        </p>
                      </CardContent>
                    </Card>
                  )}

                {evaluation.softViolations.length > 0 && (
                  <Card className="border-yellow-200">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm text-yellow-700">
                        Fairness Flags — {evaluation.softViolations.length}{" "}
                        total (schedule quality)
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {/* By rule type */}
                      <p className="mb-1 text-xs font-medium text-muted-foreground">
                        By rule:
                      </p>
                      <ul className="space-y-1">
                        {[...softGroups.entries()]
                          .sort((a, b) => b[1] - a[1])
                          .map(([rule, count]) => (
                            <li
                              key={rule}
                              className="flex items-center justify-between text-sm"
                            >
                              <span className="text-muted-foreground">
                                {rule}
                              </span>
                              <Badge
                                variant="secondary"
                                className="ml-2 text-xs"
                              >
                                {count}
                              </Badge>
                            </li>
                          ))}
                      </ul>

                      {/* Per-staff breakdown */}
                      {staffViolationList.length > 0 && (
                        <div className="mt-3 border-t pt-3">
                          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                            Affected staff (most impacted first):
                          </p>
                          {holidayWords.heading && (
                            <p className="mb-1.5 text-xs text-muted-foreground">
                              {holidayWords.heading}
                            </p>
                          )}
                          <ul className="space-y-1.5">
                            {flaggedShown.map(
                              ({ name, count, rules, holidays }) => (
                                <li key={name} className="text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium">{name}</span>
                                    <Badge
                                      variant="secondary"
                                      className="shrink-0 text-[9px] px-1 py-0"
                                    >
                                      {count} {count === 1 ? "flag" : "flags"}
                                    </Badge>
                                  </div>
                                  <p className="mt-0.5 text-muted-foreground">
                                    {[...rules].join(" · ")}
                                  </p>
                                  {holidays.map((text) => (
                                    <p key={text} className="mt-0.5">
                                      {text}
                                    </p>
                                  ))}
                                </li>
                              ),
                            )}
                          </ul>
                          {staffViolationList.length > FLAGGED_STAFF_SHOWN && (
                            <button
                              type="button"
                              className="mt-2 text-xs font-medium text-primary underline"
                              onClick={() => setShowAllFlagged(!showAllFlagged)}
                            >
                              {showAllFlagged
                                ? "Show fewer"
                                : `Show all ${staffViolationList.length} nurses`}
                            </button>
                          )}
                        </div>
                      )}

                      <p className="mt-3 text-xs text-muted-foreground">
                        A nurse who works 4 shifts they asked not to counts as
                        4.
                        {(schedule.unmetPreferences ?? 0) > 0 && (
                          <>
                            {" "}
                            {schedule.preferencesLine}. Some cannot be avoided:
                            charge, supervision, rest and weekend limits decide
                            who can work each shift. Cost Optimized, when
                            offered, may trade some preferences for a lower
                            cost.
                          </>
                        )}
                        {leaveNote && <> {leaveNote}</>}
                      </p>
                      <FoldedNote line={schedule.weekendDaysOff ?? null} />
                    </CardContent>
                  </Card>
                )}
              </div>
            );
          })()}

        {/* Weekends and holidays per nurse, and who is far below her share: whether or not there are flags */}
        <WeekendShareNote
          share={schedule.weekendShare}
          holidays={schedule.holidayShare}
          names={schedule.shareNames ?? {}}
          where="now"
          className="mb-6 rounded-lg border bg-card px-4 py-3 text-sm"
        />

        {schedule.notCounted && (
          <p
            role="status"
            className="mb-6 rounded-lg border bg-card px-4 py-3 text-sm text-yellow-700 dark:text-yellow-500"
          >
            {schedule.notCounted}
          </p>
        )}

        {/* Weekends in a row, and the earlier schedules they were counted with */}
        {(schedule.weekendRunsLine || schedule.historyLine) && (
          <div className="mb-6 rounded-lg border bg-card px-4 py-3 text-sm">
            {schedule.weekendRunsLine && (
              <p>
                {weekendsInARow(
                  schedule.weekendRunsLine,
                  schedule.runsIntoNextLine ?? null,
                )}
              </p>
            )}
            {/* Information: not a flag, and publishing does not ask about it. */}
            {schedule.perDiemWeekendsLine && (
              <p id={PER_DIEM_WEEKENDS_NOTE} className="scroll-mt-4">
                {schedule.perDiemWeekendsLine}
              </p>
            )}
            {schedule.historyLine && (
              <p className="text-xs text-muted-foreground break-words">
                {schedule.historyLine}
              </p>
            )}
          </div>
        )}

        {/* Labour cost: from the manager-only cost route; absent when it cannot be read */}
        {laborCost && <LaborCostCard cost={laborCost} />}

        {/* Hours against contract — collapsed; muted when within one shift */}
        {schedule.hoursAgainstContract &&
          schedule.hoursAgainstContract.length > 0 &&
          (() => {
            const oneShift = usualShiftHours(schedule.shifts);
            return (
              <details className="mb-6 rounded-lg border bg-card px-4 py-3">
                <summary className="cursor-pointer text-sm font-medium">
                  Hours against contract
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">
                  Contract is the hours each nurse is hired for over this
                  schedule&apos;s dates, less approved leave and less the hours
                  already held in other units.
                </p>
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-1 pr-2 font-medium">Name</th>
                      <th className="py-1 pr-2 font-medium">Role</th>
                      <th className="py-1 pr-2 text-right font-medium">
                        Contract
                      </th>
                      <th className="py-1 pr-2 text-right font-medium">
                        Scheduled
                      </th>
                      <th className="py-1 text-right font-medium">
                        Difference
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.hoursAgainstContract.map((row) => (
                      <tr
                        key={row.staffId}
                        className={`border-b last:border-0 ${
                          Math.abs(row.difference) <= oneShift
                            ? "text-muted-foreground"
                            : ""
                        }`}
                      >
                        <td className="py-1 pr-2">
                          {row.name}
                          {row.hoursInOtherUnits ? (
                            <span className="ml-2 text-xs text-muted-foreground">
                              {row.hoursInOtherUnits} h in other units
                            </span>
                          ) : null}
                        </td>
                        <td className="py-1 pr-2">{roleLabel(row.role)}</td>
                        <td className="py-1 pr-2 text-right">
                          {row.contractHours} h
                        </td>
                        <td className="py-1 pr-2 text-right">
                          {row.scheduledHours} h
                        </td>
                        <td className="py-1 text-right">
                          {row.difference > 0 ? "+" : ""}
                          {row.difference} h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            );
          })()}
      </div>

      <ReplaceDraftDialog
        open={askReplace}
        assignmentCount={assignmentCount}
        waitingRequests={schedule.waitingRequests}
        onCancel={() => setAskReplace(false)}
        onSeeOptions={() => {
          setAskReplace(false);
          openOptions();
        }}
        onConfirm={() => {
          setAskReplace(false);
          void startGenerate();
        }}
      />
      {/* Reason prompt for changes to a published schedule */}
      <GenerateAllDialog
        open={confirmLines !== null}
        lines={confirmLines ?? []}
        onCancel={() => setConfirmLines(null)}
        onConfirm={() => {
          setConfirmLines(null);
          void startGenerateAllUnits();
        }}
      />
      <ChangeReasonDialog
        open={pendingChange !== null}
        mode={pendingChange?.kind ?? "assign"}
        onCancel={() => setPendingChange(null)}
        onConfirm={handleReasonConfirm}
      >
        {pendingChange?.kind === "publish_with_gaps" && gate && (
          <ul className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
            {summariseGaps(gate.gaps).map((g) => (
              <li key={g.ruleId} className="flex justify-between gap-2">
                <span>{g.ruleName}</span>
                <span className="text-muted-foreground">
                  {g.count} {g.count === 1 ? "shift" : "shifts"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </ChangeReasonDialog>

      {/* Assignment dialog */}
      <AssignmentDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setSelectedShift(null);
        }}
        shift={selectedShift}
        flags={violationDetailsMap.get(selectedShift?.id ?? "")}
        error={changeError}
        scheduleId={scheduleId}
        onAssign={handleAssign}
        onRemove={handleRemove}
      />

      {/* Shift violations modal */}
      <ShiftViolationsModal
        open={violationsModalOpen}
        onClose={() => {
          setViolationsModalOpen(false);
          setSelectedShiftForViolations(null);
          setSelectedViolations([]);
        }}
        shift={selectedShiftForViolations}
        violations={selectedViolations}
        published={isPublished}
        locks={gate?.blocking.length ?? 0}
      />
    </div>
  );
}
