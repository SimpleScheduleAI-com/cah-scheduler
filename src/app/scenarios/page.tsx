"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { useToast } from "@/components/ui/toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetchJson } from "@/lib/fetch-json";
import { groupView, memberStatusLabel } from "@/lib/scenarios/group-view";
import {
  CANNOT_CHECK_MESSAGE,
  decideGenerateAll,
  type ConfirmLine,
} from "@/lib/scenarios/generate-all-confirm";
import { GenerateAllDialog } from "@/components/schedule/generate-all-dialog";
import {
  SCENARIO_NAMES,
  appliedIssuesSentence,
  changesSentence,
  variantDescription,
  type NotOfferedReason,
} from "@/lib/scenarios/variants";
import {
  CHANGES_SHOWN,
  changeSentence,
  changeShiftLabel,
  changesSummary,
  moreChangesLine,
  type ShiftChange,
} from "@/lib/scenarios/variant-changes";
import {
  scorePercent,
  type VariantComparison,
  type VariantFacts,
} from "@/lib/scenarios/variant-facts";
import {
  COPY_OF_BALANCED_SENTENCE,
  NOTHING_TO_CHOOSE_SENTENCE,
  comparisonSentence,
  costCheckLine,
  factsLine,
  isCopyOfBalanced,
  nothingToChoose,
  variantGridClass,
  visibleCards,
  weekendLine,
} from "@/lib/scenarios/variant-wording";
import {
  ESTIMATE_LINE,
  costDifferenceLine,
  costlierAtTodaysRatesLine,
  estimatedCostLine,
  missingRateNote,
  scheduleNowLine,
} from "@/lib/cost/format";

interface Schedule {
  id: string;
  name: string;
  status: string;
}

interface Scenario {
  id: string;
  scheduleId: string;
  name: string;
  description: string | null;
  overallScore: number | null;
  coverageScore: number | null;
  fairnessScore: number | null;
  costScore: number | null;
  preferenceScore: number | null;
  skillMixScore: number | null;
  status: string;
  /** True when no better schedule was found for this variant's goal (it is Balanced again). */
  sameAsBalanced: boolean;
  /** The stored verdict: null on Balanced and on a variant generated before it was stored. */
  offered: boolean | null;
  notOfferedReason: NotOfferedReason | null;
  /** For a variant: assignments it has that Balanced does not, and Balanced's total (null otherwise). */
  changedAssignments: number | null;
  balancedAssignments: number | null;
  /** The stored schedule's estimated labour cost at today's rates, as generated (manager-only route). */
  estimatedCost: {
    total: number;
    overtimePremium: number;
    uncosted: { staffCount: number; hours: number };
  };
  /** What the schedule costs now (its live assignments); absent from an older response. */
  scheduleCostNow?: {
    total: number;
    uncosted: { staffCount: number; hours: number };
  };
  /** An offered variant's total minus Balanced's; null when not offered or not comparable. */
  costDifferenceFromBalanced: number | null;
  /** Plain counts of the stored schedule (overtime, agency, float, weekend spread). */
  facts: VariantFacts;
  /** The shifts an offered variant changes compared with Balanced, and who works them; null for Balanced and a variant that is not offered. */
  changes?: ShiftChange[] | null;
  /** What an offered variant changes compared with Balanced; null for Balanced and a variant that is not offered. */
  comparison: VariantComparison | null;
  hardViolations: unknown[];
  softViolations: unknown[];
}

interface JobStatus {
  jobId: string;
  status: "pending" | "running" | "completed" | "failed";
  progress: number;
  currentPhase: string | null;
  error: string | null;
  warnings: {
    shiftId: string;
    date: string;
    shiftType: string;
    unit: string;
    required: number;
    assigned: number;
    shortByRole?: string;
    reasons: string[];
  }[];
}

/** One draft of the group "Generate all units for these dates" runs, with its latest job. */
interface GroupMember {
  scheduleId: string;
  name: string;
  unit: string;
  tightness: number | null;
  /** What the draft holds now: a run replaces it. */
  assignmentCount: number;
  /** Why this unit gets no job in a run (no staff, no shifts), else null. */
  skipped: string | null;
  job: {
    jobId: string;
    status: "pending" | "running" | "completed" | "failed";
    progress: number;
    currentPhase: string | null;
    error: string | null;
  } | null;
  /** Said of a unit whose latest job completed before the last unit's did. */
  note: string | null;
}

/** Another draft of the same unit and dates, which a run for all units leaves as it is. */
interface LeftAloneDraft {
  scheduleId: string;
  name: string;
  unit: string;
}

const isActiveJob = (m: GroupMember) =>
  m.job?.status === "pending" || m.job?.status === "running";

function ScoreBar({ label, score }: { label: string; score: number | null }) {
  if (score === null) return null;
  const pct = scorePercent(score)!;
  const gradient =
    pct >= 80
      ? "linear-gradient(90deg, #10b981 0%, #059669 100%)"
      : pct >= 60
        ? "linear-gradient(90deg, #f59e0b 0%, #d97706 100%)"
        : "linear-gradient(90deg, #ef4444 0%, #dc2626 100%)";

  return (
    <div className="flex items-center gap-2">
      <span className="w-28 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <div className="flex-1 h-3 rounded-full bg-muted overflow-hidden shadow-inner">
        <div
          className="h-3 rounded-full transition-all duration-500 shadow-sm"
          style={{
            width: `${pct}%`,
            background: gradient,
          }}
        />
      </div>
      <span className="w-10 text-xs text-right font-semibold">{pct}%</span>
    </div>
  );
}

function ScenariosPageContent() {
  const searchParams = useSearchParams();
  const { addToast } = useToast();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    searchParams.get("scheduleId") ?? "",
  );
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  // What applying ran into (compliance issues from other units' shifts).
  const [applyNote, setApplyNote] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Draft schedules with exactly these dates, tightest unit first; "Generate
  // all units" is offered only when there are several.
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupLeftAlone, setGroupLeftAlone] = useState<LeftAloneDraft[]>([]);
  // The units a run would replace, while the manager is asked first.
  const [confirmLines, setConfirmLines] = useState<ConfirmLine[] | null>(null);
  // Whether the group's progress and outcome are on screen (a run was started
  // here, or one is running), and the schedules that run covers.
  const [showGroup, setShowGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const groupPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const groupIdsRef = useRef<string[]>([]);
  // Opened by "Generate all units" on the schedule page (?group=1): the run may
  // be over before this page has loaded, so its outcome is shown on arrival.
  const arrivedFromGroupStartRef = useRef(searchParams.get("group") === "1");

  useEffect(() => {
    fetch("/api/schedules")
      .then((r) => r.json())
      .then(setSchedules);
  }, []);

  const fetchScenarios = useCallback(async (scheduleId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      setScenarios(
        await fetchJson<Scenario[]>(`/api/scenarios?scheduleId=${scheduleId}`),
      );
    } catch {
      setLoadError(
        "Couldn't load schedule variants. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedScheduleId) {
      fetchScenarios(selectedScheduleId);
    }
  }, [selectedScheduleId, fetchScenarios]);

  // Stop polling when component unmounts
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      if (groupPollRef.current) clearInterval(groupPollRef.current);
    };
  }, []);

  // The group of a schedule, or null when it could not be looked up (network
  // error, a non-ok answer, an answer that is not a list).
  const lookupGroup = useCallback(
    async (scheduleId: string): Promise<GroupMember[] | null> => {
      try {
        const res = await fetch(
          `/api/scenarios/generate/group?scheduleId=${scheduleId}`,
        );
        if (!res.ok) return null;
        const body: { members: GroupMember[]; leftAlone?: LeftAloneDraft[] } =
          await res.json();
        if (!Array.isArray(body?.members)) return null;
        setGroupMembers(body.members);
        setGroupLeftAlone(body.leftAlone ?? []);
        return body.members;
      } catch {
        return null;
      }
    },
    [],
  );

  // For the views and the polling, a lookup that failed is an empty group.
  const fetchGroup = useCallback(
    async (scheduleId: string) => (await lookupGroup(scheduleId)) ?? [],
    [lookupGroup],
  );

  function stopGroupPolling() {
    if (groupPollRef.current) clearInterval(groupPollRef.current);
    groupPollRef.current = null;
  }

  // Polls the group's jobs until none is pending or running, then reloads the
  // variants of the schedule on screen.
  const startGroupPolling = useCallback(
    (scheduleId: string) => {
      stopGroupPolling();
      groupPollRef.current = setInterval(async () => {
        const members = await fetchGroup(scheduleId);
        if (members.some(isActiveJob)) return;
        stopGroupPolling();
        await fetchScenarios(scheduleId);
        window.dispatchEvent(new Event("onboarding-refresh"));
      }, 2000);
    },
    [fetchGroup, fetchScenarios],
  );

  // On choosing a schedule: which schedules share its dates, and whether the
  // list of an all-units run is shown (groupView): a run under way, one this
  // page was opened for (?group=1), or a finished one while the schedule chosen
  // is one of its units (the links in the list switch between them).
  useEffect(() => {
    if (!selectedScheduleId) return;
    let cancelled = false;
    fetchGroup(selectedScheduleId).then((members) => {
      if (cancelled) return;
      const view = groupView({
        members,
        selectedScheduleId,
        shownIds: groupIdsRef.current,
        arrivedFromGroupStart: arrivedFromGroupStartRef.current,
      });
      arrivedFromGroupStartRef.current = false;
      groupIdsRef.current = view.shownIds;
      setShowGroup(view.show);
      if (view.poll) startGroupPolling(selectedScheduleId);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedScheduleId, fetchGroup, startGroupPolling]);

  function startPolling(jobId: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const res = await fetch(`/api/scenarios/generate/status?jobId=${jobId}`);
      const status: JobStatus = await res.json();
      setJobStatus(status);

      if (status.status === "completed" || status.status === "failed") {
        clearInterval(pollRef.current!);
        pollRef.current = null;
        if (status.status === "completed" && selectedScheduleId) {
          await fetchScenarios(selectedScheduleId);
          // Generation done — advance the sidebar next-step beacon.
          window.dispatchEvent(new Event("onboarding-refresh"));
        }
      }
    }, 2000);
  }

  async function handleGenerate() {
    if (!selectedScheduleId) return;
    // A new generation replaces the list of the last all-units run.
    groupIdsRef.current = [];
    setShowGroup(false);
    setJobStatus({
      jobId: "",
      status: "pending",
      progress: 0,
      currentPhase: "Starting…",
      error: null,
      warnings: [],
    });

    const res = await fetch("/api/scenarios/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scheduleId: selectedScheduleId }),
    });

    if (!res.ok) {
      const err = await res.json();
      setJobStatus((prev) => ({
        ...prev!,
        status: "failed",
        error: err.error ?? "Unknown error",
      }));
      return;
    }

    const { jobId } = await res.json();
    setJobStatus((prev) => ({ ...prev!, jobId, status: "pending" }));
    startPolling(jobId);
  }

  // The run replaces every listed unit's schedule, and the server does not
  // refuse to replace assignments. So the click looks up the group afresh
  // (counts may have changed): when a unit has assignments the manager is asked
  // first; with none it starts at once; and when the lookup fails nothing is
  // started (decideGenerateAll).
  async function handleGenerateAllUnits() {
    if (!selectedScheduleId) return;
    setGroupError(null);
    const decision = decideGenerateAll(await lookupGroup(selectedScheduleId));
    if (decision.action === "cannot-check") {
      setGroupError(CANNOT_CHECK_MESSAGE);
      return;
    }
    if (decision.action === "ask") {
      setConfirmLines(decision.lines);
      return;
    }
    await startGenerateAllUnits();
  }

  async function startGenerateAllUnits() {
    if (!selectedScheduleId) return;
    setGroupError(null);
    const res = await fetch("/api/scenarios/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scheduleId: selectedScheduleId, allUnits: true }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setGroupError(err.error ?? "Could not start generation");
      return;
    }
    const members = await fetchGroup(selectedScheduleId);
    groupIdsRef.current = members.map((m) => m.scheduleId);
    setShowGroup(true);
    startGroupPolling(selectedScheduleId);
  }

  async function handleApply(scenarioId: string) {
    setApplyingId(scenarioId);
    setApplyError(null);
    setApplyNote(null);
    const res = await fetch(`/api/scenarios/${scenarioId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "apply" }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Unknown error" }));
      setApplyError(err.error ?? "Failed to apply scenario");
      setApplyingId(null);
      return;
    }
    const appliedBody = await res.json().catch(() => null);
    // complianceIssues is null when the schedule could not be re-checked.
    setApplyNote(
      appliedIssuesSentence(
        appliedBody?.complianceIssues === null
          ? null
          : (appliedBody?.complianceIssues ?? 0),
      ),
    );
    await fetchScenarios(selectedScheduleId);
    const applied = scenarios.find((s) => s.id === scenarioId);
    addToast({
      title: applied?.name
        ? `${applied.name} variant applied to the schedule`
        : "Variant applied to the schedule",
      variant: "success",
    });
    // Applying a variant changes assignments — advance the onboarding beacon.
    window.dispatchEvent(new Event("onboarding-refresh"));
    setApplyingId(null);
  }

  async function handleReject(id: string) {
    await fetch(`/api/scenarios/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "rejected" }),
    });
    fetchScenarios(selectedScheduleId);
  }

  const groupActive = groupMembers.some(isActiveJob);
  const isGenerating =
    jobStatus?.status === "pending" || jobStatus?.status === "running";

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Schedule Variants</h1>
        <p className="mt-1 text-muted-foreground">
          Generate and compare schedule variants. The Balanced schedule is
          applied automatically; use Apply to switch to a different variant.
        </p>
      </div>

      <GuideNudge />

      <div className="mb-6 flex flex-wrap items-center gap-3 sm:gap-4">
        <Select
          value={selectedScheduleId}
          onValueChange={(id) => {
            // Picking another schedule ends the list of the last all-units run
            // (it is shown again if a run for these dates is under way).
            groupIdsRef.current = [];
            setShowGroup(false);
            setSelectedScheduleId(id);
            setApplyNote(null);
          }}
        >
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Select a schedule" />
          </SelectTrigger>
          <SelectContent>
            {schedules.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          onClick={handleGenerate}
          disabled={!selectedScheduleId || isGenerating || groupActive}
        >
          {isGenerating ? "Generating…" : "Generate Schedule"}
        </Button>

        {groupMembers.length > 1 && (
          <Button
            variant="outline"
            onClick={handleGenerateAllUnits}
            disabled={!selectedScheduleId || isGenerating || groupActive}
          >
            {groupActive
              ? "Generating all units…"
              : "Generate all units for these dates"}
          </Button>
        )}
      </div>

      {/* Group run: each unit with its job's progress and outcome */}
      {groupError && (
        <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {groupError}
        </div>
      )}
      <GenerateAllDialog
        open={confirmLines !== null}
        lines={confirmLines ?? []}
        onCancel={() => setConfirmLines(null)}
        onConfirm={() => {
          setConfirmLines(null);
          void startGenerateAllUnits();
        }}
      />
      {showGroup && groupMembers.length > 1 && (
        <div className="mb-6 rounded-lg border bg-muted/30 p-4">
          <p className="mb-3 text-sm font-medium">
            All units for these dates, tightest unit first
          </p>
          <ul className="space-y-3">
            {groupMembers.map((m) => (
              <li key={m.scheduleId} className="text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{m.unit}</span>
                  <span className="text-xs text-muted-foreground">
                    {memberStatusLabel(m)}
                  </span>
                </div>
                {m.job && !m.skipped && isActiveJob(m) && (
                  <div className="mt-1 h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-2 rounded-full gradient-primary transition-all duration-500"
                      style={{ width: `${m.job.progress}%` }}
                    />
                  </div>
                )}
                {m.skipped && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {m.skipped}
                  </p>
                )}
                {groupLeftAlone
                  .filter((d) => d.unit === m.unit)
                  .map((d) => (
                    <p
                      key={d.scheduleId}
                      className="mt-1 text-xs text-muted-foreground"
                    >
                      Another draft for these dates was left as it is: {d.name}.
                    </p>
                  ))}
                {!m.skipped && m.job?.status === "failed" && (
                  <p className="mt-1 text-xs text-red-700">
                    {m.unit} failed: {m.job.error}
                  </p>
                )}
                {!m.skipped && m.job?.status === "completed" && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    <button
                      type="button"
                      className="font-medium text-primary underline"
                      onClick={() => setSelectedScheduleId(m.scheduleId)}
                    >
                      View {m.unit} variants
                    </button>
                    {m.note && <p className="mt-0.5">{m.note}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Progress bar while generating */}
      {isGenerating && jobStatus && (
        <div className="mb-6 rounded-lg border bg-muted/30 p-4">
          {(() => {
            const isPending =
              jobStatus.status === "pending" || jobStatus.progress < 5;
            return (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium flex items-center gap-1.5">
                    {isPending && (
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
                        className="animate-spin text-muted-foreground"
                      >
                        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                      </svg>
                    )}
                    {jobStatus.currentPhase ?? "Starting…"}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {jobStatus.progress}%
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-muted overflow-hidden shadow-inner">
                  {isPending ? (
                    <div className="h-3 w-full rounded-full relative overflow-hidden bg-primary/20">
                      <div className="absolute inset-y-0 w-1/3 gradient-primary rounded-full animate-[sweep_1.5s_ease-in-out_infinite]" />
                    </div>
                  ) : (
                    <div
                      className="h-3 rounded-full gradient-primary transition-all duration-500 shadow-sm relative overflow-hidden"
                      style={{ width: `${jobStatus.progress}%` }}
                    >
                      <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-pulse-slow" />
                    </div>
                  )}
                </div>
              </>
            );
          })()}
          {/* Step tracker — shows which variant is currently being built */}
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            {[
              { label: "Balanced", sub: "All priorities", start: 10, done: 45 },
              {
                label: "Fairness",
                sub: "Weekends and preferences",
                start: 45,
                done: 65,
              },
              { label: "Cost", sub: "Lowest cost", start: 65, done: 85 },
            ].map(({ label, sub, start, done }) => {
              const active =
                jobStatus.progress >= start && jobStatus.progress < done;
              const complete = jobStatus.progress >= done;
              return (
                <div
                  key={label}
                  className={`rounded-lg px-3 py-2 text-center transition-all duration-300 ${
                    complete
                      ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300 shadow-sm"
                      : active
                        ? "gradient-primary text-white font-medium shadow-md animate-pulse"
                        : "bg-muted/50 text-muted-foreground"
                  }`}
                >
                  <div className="flex items-center justify-center gap-1">
                    {complete && (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    )}
                    {active && (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="animate-spin"
                      >
                        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                      </svg>
                    )}
                    <span>{label}</span>
                  </div>
                  <div className="mt-1 text-[10px] font-normal opacity-75">
                    {sub}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Generation error */}
      {jobStatus?.status === "failed" && (
        <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          Generation failed: {jobStatus.error}
        </div>
      )}

      {/* Apply error */}
      {applyError && (
        <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          Could not apply scenario: {applyError}
        </div>
      )}

      {/* Applied, but the schedule now has compliance issues */}
      {applyNote && (
        <div className="mb-6 rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-800">
          {applyNote}
        </div>
      )}

      {/* Understaffed warnings */}
      {jobStatus?.status === "completed" && jobStatus.warnings.length > 0 && (
        <div className="mb-6 rounded-lg border border-yellow-300 bg-yellow-50 p-4">
          <p className="mb-2 text-sm font-medium text-yellow-800">
            {jobStatus.warnings.length} shift(s) could not be fully staffed
          </p>
          <ul className="space-y-1 text-xs text-yellow-700">
            {jobStatus.warnings.map((w) => (
              <li key={w.shiftId}>
                {w.date} {w.shiftType} ({w.unit}):{" "}
                {w.shortByRole
                  ? `short ${w.shortByRole}`
                  : `${w.assigned}/${w.required} filled`}
                {w.reasons.length > 0 && ` — ${w.reasons.join("; ")}`}
              </li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <p className="text-muted-foreground">Loading scenarios…</p>
      ) : loadError ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchScenarios(selectedScheduleId)}
          >
            Try again
          </Button>
        </div>
      ) : scenarios.length === 0 && !isGenerating ? (
        <div className="rounded-lg border-2 border-dashed border-muted p-12 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-primary"
            >
              <line x1="6" x2="6" y1="3" y2="15" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
          </div>
          <p className="text-lg font-medium">No schedule variants yet</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Select a schedule above and click Generate Schedule to create three
            optimized variants
          </p>
        </div>
      ) : (
        <>
          {nothingToChoose(scenarios) && (
            <p className="mb-3 rounded-lg border bg-muted/50 p-3 text-sm font-medium">
              {NOTHING_TO_CHOOSE_SENTENCE}
            </p>
          )}
          <div className={variantGridClass(visibleCards(scenarios).length)}>
            {visibleCards(scenarios).map((s) => {
              const focus: Record<string, string> = {
                Balanced: "Balances all priorities equally",
                "Fairness Optimized":
                  "Even weekends, preferences met, no overtime asked while per-diem or agency can work",
                "Cost Optimized":
                  "Contract hours first, then the cheapest person for every extra shift",
              };
              // A copy of Balanced: its numbers are Balanced's, so they are left out.
              const copy = isCopyOfBalanced(s);
              return (
                <Card
                  key={s.id}
                  className={`transition-all duration-300 ${
                    s.status === "selected"
                      ? "border-primary shadow-xl ring-2 ring-primary/20 animate-scale-in"
                      : s.status === "rejected"
                        ? "border-red-200 opacity-60"
                        : "hover:shadow-lg hover:-translate-y-1"
                  }`}
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base">{s.name}</CardTitle>
                      <Badge
                        variant={
                          s.status === "selected"
                            ? "default"
                            : s.status === "rejected"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {s.status === "selected" ? "active" : s.status}
                      </Badge>
                    </div>
                    {focus[s.name] && (
                      <p className="text-xs font-medium text-primary/70">
                        {focus[s.name]}
                      </p>
                    )}
                    {variantDescription(
                      s.description,
                      s.sameAsBalanced,
                      s.notOfferedReason,
                    ) && (
                      <p className="text-xs text-muted-foreground">
                        {variantDescription(
                          s.description,
                          s.sameAsBalanced,
                          s.notOfferedReason,
                        )}
                      </p>
                    )}
                    {!s.sameAsBalanced &&
                      s.changedAssignments !== null &&
                      s.balancedAssignments !== null && (
                        <p className="text-xs text-muted-foreground">
                          {changesSentence(
                            s.changedAssignments,
                            s.balancedAssignments,
                          )}
                        </p>
                      )}
                    {!s.sameAsBalanced && s.changes && s.changes.length > 0 && (
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-foreground">
                          {changesSummary(
                            s.changes.reduce((n, c) => n + c.joins.length, 0),
                            s.changes.length,
                          )}
                        </summary>
                        <ul className="mt-2 space-y-1.5">
                          {s.changes.slice(0, CHANGES_SHOWN).map((c) => (
                            <li
                              key={c.shiftId}
                              className="flex flex-wrap gap-x-2"
                            >
                              <span className="whitespace-nowrap font-medium text-foreground">
                                {changeShiftLabel(c)}
                              </span>
                              <span className="min-w-0 break-words text-muted-foreground">
                                {changeSentence(c)}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {moreChangesLine(s.changes.length) && (
                          <p className="mt-1.5 text-muted-foreground">
                            {moreChangesLine(s.changes.length)}
                          </p>
                        )}
                      </details>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {copy && (
                      <p className="text-sm font-medium">
                        {COPY_OF_BALANCED_SENTENCE}
                      </p>
                    )}
                    {!copy && s.facts && (
                      <div className="space-y-0.5 text-xs text-muted-foreground">
                        <p>{factsLine(s.facts)}</p>
                        {weekendLine(s.facts) && <p>{weekendLine(s.facts)}</p>}
                      </div>
                    )}
                    {!copy && s.comparison && (
                      <p className="text-sm font-medium">
                        {comparisonSentence(
                          s.comparison,
                          s.name === SCENARIO_NAMES.fair ? "fairness" : "cost",
                        )}
                      </p>
                    )}

                    {!copy && s.estimatedCost && (
                      <div className="space-y-0.5 border-t pt-2 text-sm">
                        <p className="font-medium">
                          {estimatedCostLine(s.estimatedCost)}
                        </p>
                        {!s.comparison &&
                          costDifferenceLine(s.costDifferenceFromBalanced) && (
                            <p className="text-xs text-muted-foreground">
                              {costDifferenceLine(s.costDifferenceFromBalanced)}
                            </p>
                          )}
                        {s.name === SCENARIO_NAMES.cost &&
                          costlierAtTodaysRatesLine(
                            s.costDifferenceFromBalanced,
                          ) && (
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                              {costlierAtTodaysRatesLine(
                                s.costDifferenceFromBalanced,
                              )}
                            </p>
                          )}
                        {s.status === "selected" &&
                          scheduleNowLine(
                            s.scheduleCostNow,
                            s.estimatedCost,
                          ) && (
                            <p className="text-xs text-muted-foreground">
                              {scheduleNowLine(
                                s.scheduleCostNow,
                                s.estimatedCost,
                              )}
                            </p>
                          )}
                        {s.estimatedCost.uncosted.staffCount > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {missingRateNote(
                              s.estimatedCost.uncosted.staffCount,
                              s.estimatedCost.uncosted.hours,
                            )}
                          </p>
                        )}
                      </div>
                    )}

                    {!copy && (
                      <details className="border-t pt-2">
                        <summary className="cursor-pointer text-sm font-medium">
                          Score details
                        </summary>
                        <div className="mt-2 space-y-2">
                          <ScoreBar label="Coverage" score={s.coverageScore} />
                          <ScoreBar
                            label="Weekend fairness"
                            score={s.fairnessScore}
                          />
                          <ScoreBar label="Cost" score={s.costScore} />
                          <ScoreBar
                            label="Preferences met"
                            score={s.preferenceScore}
                          />
                          <ScoreBar label="Skill Mix" score={s.skillMixScore} />
                        </div>
                        <div className="mt-2">
                          <span className="text-sm font-medium">Overall: </span>
                          <span className="text-lg font-bold">
                            {s.overallScore !== null
                              ? Math.round((1 - s.overallScore) * 100) + "%"
                              : "-"}
                          </span>
                        </div>
                      </details>
                    )}

                    <div className="flex items-center justify-end border-t pt-2">
                      {s.status === "selected" ? (
                        <span className="text-xs text-green-600 font-medium">
                          Active schedule
                        </span>
                      ) : (
                        <div className="flex gap-1">
                          {!s.sameAsBalanced && (
                            <Button
                              size="sm"
                              onClick={() => handleApply(s.id)}
                              disabled={applyingId === s.id}
                            >
                              {applyingId === s.id ? "Applying…" : "Apply"}
                            </Button>
                          )}
                          {s.status === "draft" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleReject(s.id)}
                            >
                              Reject
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {/* The Cost variant, when it found nothing cheaper: one line, not a card. */}
          {scenarios.map((s) => {
            const line = costCheckLine(s);
            return (
              line && (
                <p key={s.id} className="mt-3 text-sm text-muted-foreground">
                  {line}
                </p>
              )
            );
          })}
          {/* The estimate line, once for the row of cards, when a card shows dollars. */}
          {scenarios.some(
            (s) =>
              s.estimatedCost &&
              !(
                s.estimatedCost.total === 0 &&
                s.estimatedCost.uncosted.hours > 0
              ),
          ) && (
            <p className="mt-3 text-xs text-muted-foreground">
              {ESTIMATE_LINE}
            </p>
          )}
        </>
      )}
    </div>
  );
}

export default function ScenariosPage() {
  return (
    <Suspense>
      <ScenariosPageContent />
    </Suspense>
  );
}
