"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { formatDay } from "@/lib/date/display";
import { countOf } from "@/lib/text/count";
import { useRouter, useSearchParams } from "next/navigation";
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
import { applyRefusal } from "@/lib/schedules/replace-reasons";
import { errorTextFrom } from "@/lib/api-error";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import {
  groupView,
  memberStatusLabel,
  noOptionsWords,
} from "@/lib/scenarios/group-view";
import {
  CANNOT_CHECK_MESSAGE,
  decideGenerate,
  decideGenerateAll,
  type ConfirmLine,
  closesRequestsLines,
  type WaitingRequests,
} from "@/lib/scenarios/generate-all-confirm";
import { takeReplaceConfirmed } from "@/lib/scenarios/replace-confirmed";
import { GenerateAllDialog } from "@/components/schedule/generate-all-dialog";
import { ReplaceDraftDialog } from "@/components/schedule/replace-draft-dialog";
import { ClosesRequests } from "@/components/schedule/closes-requests";
import { ChangeReasonDialog } from "@/components/schedule/change-reason-dialog";
import {
  ApplyExtraHoursDialog,
  NursesNoteText,
} from "@/components/schedule/apply-extra-hours-dialog";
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
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import type { PerDiemUse } from "@/lib/scenarios/per-diem-use";
import {
  CONTRACT_CUT_NOTE,
  LEGACY_SENTENCE,
  VARIANTS_INTRO,
  agencyLine,
  contractCutLine,
  contractCutsHeading,
  contractCutsWarning,
  costCheckNote,
  costDescription,
  costIntro,
  extraHoursNote,
  sortedContractCuts,
  isLegacySchedule,
  lessFairRows,
  optionDetail,
  overtimeLine,
  pastContractFolded,
  preferencesLine,
  statusBadge,
  variantGridClass,
  visibleCards,
  weekendLine,
  weekendSummaryLine,
  type CompareRow,
} from "@/lib/scenarios/variant-wording";
import {
  LessFairTable,
  OptionDetail,
  Reasons,
  Why,
} from "@/components/scenarios/option-detail";
import { StaleFiguresNote } from "@/components/schedule/stale-figures-note";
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
  unit: string;
  /** Options were generated for it. */
  hasOptions?: boolean;
  /** Somebody works on it, as the list was read. */
  hasAssignments?: boolean;
}

interface Scenario {
  createdAt: string;
  /** The schedule, or an earlier one the figures were counted with, changed since. */
  figuresChangedSince?: boolean;
  /** Runs over the limit that go on into the next schedule; null when none. */
  runsIntoNextLine?: string | null;
  /** Per-diem nurses with more weekends than a regular nurse may work; null when none. */
  perDiemWeekendsLine?: string | null;
  /** Shifts per-diem nurses work, or why none; absent from an older response. */
  perDiemLine?: string;
  /** Each per-diem nurse's shifts in the option and days offered. */
  perDiemNurses?: PerDiemUse["nurses"];
  /** Flags an offered Cost row has more of than Fairness Optimized. */
  alsoWorseRows?: CompareRow[];
  id: string;
  scheduleId: string;
  name: string;
  description: string | null;
  coverageScore: number | null;
  costScore: number | null;
  preferenceScore: number | null;
  skillMixScore: number | null;
  status: string;
  /** True for a Cost row whose stored verdict is "not offered" (it holds the Fairness Optimized schedule). */
  notOffered: boolean;
  /** True for every row of a schedule generated before the two-card design. */
  legacy: boolean;
  /** The stored verdict: null on Fairness Optimized and on a Cost row generated before it was stored. */
  offered: boolean | null;
  notOfferedReason: NotOfferedReason | null;
  /** For a Cost row: assignments it has that Fairness Optimized does not, and Fairness Optimized's total (null otherwise). */
  changedAssignments: number | null;
  fairnessAssignments: number | null;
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
  /** An offered Cost row's total minus Fairness Optimized's; null when not offered or not comparable. */
  costDifferenceFromFairness: number | null;
  /** Staff without a pay rate in this schedule or Fairness Optimized; null but on a Cost row. */
  staffWithoutRate: number | null;
  /** The six figures of the fairness order as the runner stored them; null on a legacy row. */
  fairnessFigures: FairnessFigures | null;
  /** Staff id to display name, for the nurses the figures name (manager-only route). */
  figureNames: Record<string, string>;
  /** Plain counts of the stored schedule (overtime, agency, float, weekend spread). */
  facts: VariantFacts;
  /** The shifts an offered Cost row changes compared with Fairness Optimized, and who works them; null otherwise. */
  changes?: ShiftChange[] | null;
  /** What an offered Cost row changes compared with Fairness Optimized; null otherwise. */
  comparison: VariantComparison | null;
  hardViolations: unknown[];
  softViolations: unknown[];
}

interface JobStatus {
  jobId: string;
  scheduleId: string;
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
  /** When the run began, by this browser's clock. */
  since: number;
}

/** One draft of the group "Generate all units for these dates" runs, with its latest job. */
interface GroupMember {
  scheduleId: string;
  name: string;
  unit: string;
  tightness: number | null;
  /** What the draft holds now: a run replaces it. */
  assignmentCount: number;
  /** Requests still waiting on it, closed by a run. */
  waitingRequests?: WaitingRequests;
  /** Why this unit gets no job in a run (no staff, no shifts), else null. */
  skipped: string | null;
  job: {
    jobId: string;
    createdAt: string;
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

const startingJob = (jobId: string, scheduleId: string): JobStatus => ({
  jobId,
  scheduleId,
  status: "pending",
  progress: 0,
  currentPhase: "Starting…",
  error: null,
  warnings: [],
  since: Date.now(),
});

/** "8 seconds so far": counted here, so it moves also while an answer is slow. */
function timeSoFar(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const seconds = countOf(s % 60, "second");
  return `${s < 60 ? seconds : `${countOf(Math.floor(s / 60), "minute")} ${seconds}`} so far`;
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
  const router = useRouter();
  const { addToast } = useToast();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    searchParams.get("scheduleId") ?? "",
  );
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  // The earlier schedules the selected one is built with, as of now (1.34.0).
  const [lookedBackAt, setLookedBackAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  // What applying ran into (compliance issues from other units' shifts).
  const [applyNote, setApplyNote] = useState<string | null>(null);
  // A Cost option with contract cuts waiting on the manager's reason (1.28.0).
  const [reasonFor, setReasonFor] = useState<Scenario | null>(null);
  /** The option asked about before it is applied, without a reason. */
  const [askApply, setAskApply] = useState<Scenario | null>(null);
  /** What applying the option asked about closes; null: nothing. */
  const [applyCloses, setApplyCloses] = useState<string[] | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // The time now, while a run is under way: see `timeSoFar`.
  const [now, setNow] = useState(0);
  // Draft schedules with exactly these dates, tightest unit first; "Generate
  // all units" is offered only when there are several.
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupLeftAlone, setGroupLeftAlone] = useState<LeftAloneDraft[]>([]);
  // The units a run would replace, while the manager is asked first.
  const [confirmLines, setConfirmLines] = useState<ConfirmLine[] | null>(null);
  // What the draft on screen holds, while the manager is asked first (1.38.1).
  const [confirmDraft, setConfirmDraft] = useState<GroupMember | null>(null);
  // Whether the group's progress and outcome are on screen (a run was started
  // here, or one is running), and the schedules that run covers.
  const [showGroup, setShowGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const groupPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const selectedRef = useRef(selectedScheduleId);
  useEffect(() => {
    selectedRef.current = selectedScheduleId;
  }, [selectedScheduleId]);
  const groupIdsRef = useRef<string[]>([]);
  // Opened by "Generate all units" on the schedule page (?group=1): the run may
  // be over before this page has loaded, so its outcome is shown on arrival.
  const arrivedFromGroupStartRef = useRef(searchParams.get("group") === "1");
  // A run already started (?job=): this page follows it.
  const arrivedJobRef = useRef(searchParams.get("job"));
  // Opened by "Generate Schedule" on the schedule page (?start=1): the run is
  // started here, once, and the address then names its job instead.
  const startOnArrivalRef = useRef(
    searchParams.get("start") === "1" && !!searchParams.get("scheduleId"),
  );
  const onScreenRef = useRef(true);
  const openedWithoutScheduleRef = useRef(!searchParams.get("scheduleId"));
  // The page's address as last set here, and the runs whose end was announced.
  const addressRef = useRef(`/scenarios?${searchParams}`);
  const announcedRef = useRef(new Set<string>());
  // For the functions that follow a run, which outlive a render.
  const latestRef = useRef({ router, addToast });
  useEffect(() => {
    latestRef.current = { router, addToast };
  });

  /** Names the run in the address, without a step in the browser's history. */
  const showInAddress = useCallback((scheduleId: string, jobId?: string) => {
    const address = `/scenarios?scheduleId=${scheduleId}${jobId ? `&job=${jobId}` : ""}`;
    if (addressRef.current === address) return;
    addressRef.current = address;
    latestRef.current.router.replace(address);
  }, []);

  useEffect(() => {
    // Opened without a schedule: the one being generated now is the one (1.41.10).
    const underWay = openedWithoutScheduleRef.current
      ? fetchJson<{ run: { scheduleId: string } | null }>(
          "/api/scenarios/generate/status?active=1",
        ).catch(() => null)
      : null;
    fetch("/api/schedules")
      .then((r) => r.json())
      .then(async (all: Schedule[]) => {
        setSchedules(all);
        // Else the only one with options.
        const withOptions = all.filter((s) => s.hasOptions);
        const id =
          (await underWay)?.run?.scheduleId ??
          (withOptions.length === 1 ? withOptions[0].id : "");
        if (id) setSelectedScheduleId((chosen) => chosen || id);
      });
  }, []);

  // Gives the options it read, or null when it could not.
  const fetchScenarios = useCallback(async (scheduleId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const rows = await fetchJson<Scenario[]>(
        `/api/scenarios?scheduleId=${scheduleId}`,
      );
      setScenarios(rows);
      return rows;
    } catch {
      setLoadError(
        "Couldn't load the schedule options. The server may be restarting — try again in a moment.",
      );
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // Once for each run, whichever way it is followed.
  const announceReady = useCallback(
    (jobId: string, rows: Scenario[] | null) => {
      const cards = visibleCards(rows ?? []).length;
      if (cards === 0 || !onScreenRef.current) return;
      if (announcedRef.current.has(jobId)) return;
      announcedRef.current.add(jobId);
      // Why there is one: the line the page has in place of the second card.
      const why =
        cards === 1
          ? rows!.map((r) => costCheckNote(r)?.line).find(Boolean)
          : undefined;
      latestRef.current.addToast({
        title: cards === 1 ? "One option is ready." : "Two options are ready.",
        description: why,
        duration: why ? 10_000 : undefined,
        variant: "success",
      });
    },
    [],
  );

  useEffect(() => {
    if (selectedScheduleId) {
      fetchScenarios(selectedScheduleId);
    }
  }, [selectedScheduleId, fetchScenarios]);

  // Which earlier schedules a build would read: before generating, and again
  // when the options are reloaded (another schedule may have changed since).
  // The line of the schedule selected before is never shown for this one.
  useEffect(() => setLookedBackAt(null), [selectedScheduleId]);
  useEffect(() => {
    if (!selectedScheduleId) return;
    let current = true;
    fetchJson<{ line: string | null }>(
      `/api/schedules/${selectedScheduleId}/history`,
    )
      .then((body) => current && setLookedBackAt(body.line))
      .catch(() => current && setLookedBackAt(null));
    return () => {
      current = false;
    };
  }, [selectedScheduleId, scenarios]);

  // Stop polling when component unmounts
  useEffect(() => {
    onScreenRef.current = true;
    return () => {
      onScreenRef.current = false;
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
  // variants of the schedule on screen; also when its own job ends before.
  const startGroupPolling = useCallback(
    (scheduleId: string, now: GroupMember[]) => {
      const ownIn = (members: GroupMember[]) =>
        members.find((m) => m.scheduleId === scheduleId);
      const first = ownIn(now);
      let ownRuns = !!first && isActiveJob(first);
      stopGroupPolling();
      groupPollRef.current = setInterval(async () => {
        const members = await lookupGroup(scheduleId);
        if (members === null) return; // try again at the next look
        const own = ownIn(members);
        const ownEnded = ownRuns && !!own && !isActiveJob(own);
        if (ownEnded) ownRuns = false;
        const over = !members.some(isActiveJob);
        if (over) stopGroupPolling();
        if ((over || ownEnded) && selectedRef.current === scheduleId) {
          const rows = await fetchScenarios(scheduleId);
          if (ownEnded && own.job?.status === "completed")
            announceReady(own.job.jobId, rows);
        }
        if (over) window.dispatchEvent(new Event("onboarding-refresh"));
      }, 2000);
    },
    [lookupGroup, fetchScenarios, announceReady],
  );

  // Reads a job until it is over, then reloads the options of its schedule.
  // Every run followed goes through here, so its job is in the address however
  // it was started; it stays there after the run, where it does nothing more.
  // `runs`: known to be under way. An address alone does not say so, and an end
  // that was before this page opened is not announced.
  const startPolling = useCallback(
    (jobId: string, scheduleId: string, runs = true) => {
      // The manager may have gone to another page meanwhile: leave it alone.
      if (!onScreenRef.current) return;
      showInAddress(scheduleId, jobId);
      const stop = () => {
        if (pollRef.current) clearInterval(pollRef.current);
        pollRef.current = null;
      };
      stop();
      // The group was read while this job ran: it is over there too, and the
      // buttons are free again (1.38.1).
      const over = (status: "completed" | "failed" | null) => {
        stop();
        setGroupMembers((members) =>
          members.map((m) =>
            m.scheduleId === scheduleId
              ? { ...m, job: status && m.job && { ...m.job, status } }
              : m,
          ),
        );
        if (selectedRef.current) void fetchGroup(selectedRef.current);
      };
      // One look at a time: looks that wait for an answer do not pile up.
      let looking = false;
      const look = async () => {
        if (looking) return;
        looking = true;
        try {
          await lookOnce();
        } catch {
          // No answer: try again at the next look.
        } finally {
          looking = false;
        }
      };
      const lookOnce = async () => {
        const res = await fetch(
          `/api/scenarios/generate/status?jobId=${jobId}`,
        );
        if (res.status === 404) {
          // An old address: the job is gone, the options are what they are.
          setJobStatus(null);
          over(null);
          return;
        }
        if (!res.ok) return; // try again at the next look
        const status: Omit<JobStatus, "since" | "scheduleId"> & {
          runningSeconds?: number | null;
        } = await res.json();
        // A page opened during the run counts from when the run began.
        const began = Date.now() - (status.runningSeconds ?? 0) * 1000;
        setJobStatus((shown) => ({
          ...status,
          scheduleId,
          since: Math.min(shown?.since ?? began, began),
        }));
        if (status.status !== "completed" && status.status !== "failed") {
          runs = true;
          return;
        }
        over(status.status);
        // Another schedule may have been chosen meanwhile: its options stay.
        // After a failed run too: the earlier options may be gone.
        const rows =
          selectedRef.current === scheduleId
            ? await fetchScenarios(scheduleId)
            : null;
        if (status.status === "completed") {
          if (runs) announceReady(jobId, rows);
          // Generation done — advance the sidebar next-step beacon.
          window.dispatchEvent(new Event("onboarding-refresh"));
        }
      };
      pollRef.current = setInterval(look, 1000);
      void look();
    },
    [fetchGroup, fetchScenarios, announceReady, showInAddress],
  );

  // On choosing a schedule: which schedules share its dates, and whether the
  // list of an all-units run is shown (groupView): a run under way, one this
  // page was opened for (?group=1), or a finished one while the schedule chosen
  // is one of its units (the links in the list switch between them). A run of
  // one unit alone never opens the list; it is followed so the buttons are free
  // again when it ends.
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
      if (view.poll) startGroupPolling(selectedScheduleId, members);
      else stopGroupPolling();
      // A run of this schedule alone that nobody here follows yet.
      const job = members.find((m) => m.scheduleId === selectedScheduleId)?.job;
      if (
        !view.show &&
        !pollRef.current &&
        (job?.status === "pending" || job?.status === "running")
      ) {
        setJobStatus(startingJob(job.jobId, selectedScheduleId));
        startPolling(job.jobId, selectedScheduleId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedScheduleId, fetchGroup, startGroupPolling, startPolling]);

  useEffect(() => {
    const jobId = arrivedJobRef.current;
    arrivedJobRef.current = null;
    if (!jobId || !selectedScheduleId) return;
    setJobStatus(startingJob(jobId, selectedScheduleId));
    startPolling(jobId, selectedScheduleId, false);
  }, [selectedScheduleId, startPolling]);

  // A draft with people on it asks first, as on the schedule page: the run
  // replaces them. What it holds is read afresh; when it cannot be, nothing
  // starts. A schedule that is not a draft has no group: the server says why.
  async function handleGenerate() {
    if (!selectedScheduleId) return;
    if (await clearToStart()) await startGenerate();
  }

  async function clearToStart(): Promise<boolean> {
    setGroupError(null);
    const members = await lookupGroup(selectedScheduleId);
    if (members === null) {
      setGroupError(CANNOT_CHECK_MESSAGE);
      return false;
    }
    const own = members.find((m) => m.scheduleId === selectedScheduleId);
    // Already under way (this page refreshed while it started): follow it.
    if (own?.job && isActiveJob(own)) {
      setJobStatus(startingJob(own.job.jobId, selectedScheduleId));
      startPolling(own.job.jobId, selectedScheduleId);
      return false;
    }
    if (own && decideGenerate({ status: "draft", ...own }) === "ask") {
      setConfirmDraft(own);
      return false;
    }
    return true;
  }

  // No list of what it depends on: the ref lets it through once, also when
  // React runs effects twice in development.
  useEffect(() => {
    if (!startOnArrivalRef.current) return;
    startOnArrivalRef.current = false;
    void startOnArrival();
  });

  // The bar shows at once. The question was answered on the schedule page; when
  // it was not (an address typed or refreshed), this page checks and asks.
  async function startOnArrival() {
    setJobStatus(startingJob("", selectedScheduleId));
    const mayStart =
      takeReplaceConfirmed(selectedScheduleId) || (await clearToStart());
    // Unless a run found under way is followed by now.
    if (!mayStart) setJobStatus((job) => (job?.jobId ? job : null));
    if (mayStart) await startGenerate(true);
    // Nothing runs: a refresh must not start it either.
    if (onScreenRef.current && /[?&]start=1/.test(addressRef.current))
      showInAddress(selectedScheduleId);
  }

  async function startGenerate(onArrival = false): Promise<void> {
    if (!selectedScheduleId) return;
    // A new generation replaces the list of the last all-units run.
    groupIdsRef.current = [];
    setShowGroup(false);
    setJobStatus(startingJob("", selectedScheduleId));

    const data = await fetch("/api/scenarios/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scheduleId: selectedScheduleId }),
    })
      .then((res) => res.json())
      .catch(() => ({}));
    if (!onScreenRef.current) return;

    // A run already under way is refused with its job: follow that one.
    if (typeof data.jobId === "string") {
      setJobStatus((shown) => ({
        ...startingJob(data.jobId, selectedScheduleId),
        since: shown?.since ?? Date.now(),
      }));
      startPolling(data.jobId, selectedScheduleId);
      return;
    }
    const error = errorTextFrom(data, "Please try again.");
    setJobStatus({
      ...startingJob("", selectedScheduleId),
      status: "failed",
      error,
    });
    if (onArrival)
      addToast({
        title: "Could not generate the schedule",
        description: error,
        variant: "error",
      });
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
    startGroupPolling(selectedScheduleId, members);
  }

  // An option with contract cuts (1.28.0) asks for the reason first; the
  // server refuses it without one. One that gives nurses more hours past
  // contract (1.41.0) names them first. With requests waiting on the schedule
  // every option says first that they are closed (1.41.7): they are read afresh,
  // and when they cannot be, nothing is applied. Any other option applies at once.
  async function requestApply(s: Scenario) {
    setApplyError(null);
    setApplyingId(s.id);
    const members = await lookupGroup(s.scheduleId);
    setApplyingId(null);
    if (members === null) {
      setApplyError(CANNOT_CHECK_MESSAGE);
      return;
    }
    const closes = closesRequestsLines(
      members.filter((m) => m.scheduleId === s.scheduleId),
      s.id,
    );
    setApplyCloses(closes);
    if ((s.fairnessFigures?.contractCuts?.length ?? 0) > 0) setReasonFor(s);
    else if (closes || extraHoursNote(s.fairnessFigures, s.figureNames))
      setAskApply(s);
    else await handleApply(s.id);
  }

  async function handleApply(scenarioId: string, reason?: string) {
    setApplyingId(scenarioId);
    setApplyError(null);
    setApplyNote(null);
    const res = await fetch(`/api/scenarios/${scenarioId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        reason === undefined
          ? { action: "apply" }
          : { action: "apply", reason },
      ),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Unknown error" }));
      setApplyError(err.error ?? "Unknown error");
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
        appliedBody?.openGaps ?? 0,
      ),
    );
    await fetchScenarios(selectedScheduleId);
    const applied = scenarios.find((s) => s.id === scenarioId);
    addToast({
      title: applied?.name
        ? `${applied.name} option applied to the schedule`
        : "Option applied to the schedule",
      description: appliedBody?.leftOpenReason ?? undefined,
      // Longer than the usual 3 seconds when there is something to read.
      duration: appliedBody?.leftOpenReason ? 10_000 : undefined,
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

  const selectedSchedule = schedules.find((s) => s.id === selectedScheduleId);
  const costRow = scenarios.find((s) => s.name === SCENARIO_NAMES.cost);
  const groupActive = groupMembers.some(isActiveJob);
  const noOptions = noOptionsWords(groupMembers, selectedScheduleId);
  const isGenerating =
    jobStatus?.status === "pending" || jobStatus?.status === "running";
  useEffect(() => {
    if (!isGenerating) return;
    const tick = () => setNow(Date.now());
    tick();
    const clock = setInterval(tick, 1000);
    return () => clearInterval(clock);
  }, [isGenerating]);

  // The cards are of the run before while this schedule is generated again; the
  // server refuses to apply one until that is over (`generationBlock`).
  const cardsAreEarlier =
    (isGenerating && jobStatus?.scheduleId === selectedScheduleId) ||
    groupMembers.some(
      (m) => m.scheduleId === selectedScheduleId && isActiveJob(m),
    );

  // Why no option can be applied to the schedule on screen (it is not a draft).
  const notADraft = applyRefusal(selectedSchedule?.status ?? "draft");

  // When a second option is shown: said beside the Cost card, or beside the
  // note that stands in its place.
  const whenCostIsShown = (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">
        When is Cost Optimized offered?
      </summary>
      <p className="mt-1">
        {costIntro(
          costRow?.staffWithoutRate ?? 0,
          costRow?.fairnessFigures?.pickedOn,
        )}{" "}
        {CONTRACT_CUT_NOTE}
      </p>
    </details>
  );
  const costNotes = scenarios.flatMap((s) => {
    const note = costCheckNote(s);
    return note ? [{ id: s.id, ...note }] : [];
  });

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Schedule Variants</h1>
        <p className="mt-1 text-muted-foreground">{VARIANTS_INTRO}</p>
      </div>

      {/* Not while a run is under way or the options are being read. */}
      {!isGenerating &&
        !groupActive &&
        !loading &&
        (!selectedScheduleId || selectedSchedule) && (
          <GuideNudge
            optionsShown={scenarios.length > 0}
            open={
              selectedSchedule && {
                id: selectedSchedule.id,
                status: selectedSchedule.status,
                hasAssignments:
                  scenarios.length > 0 ||
                  selectedSchedule.hasAssignments === true,
              }
            }
          />
        )}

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
            setJobStatus((job) => (isGenerating ? job : null));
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
            {groupActive && showGroup
              ? "Generating all units…"
              : "Generate all units for these dates"}
          </Button>
        )}
      </div>

      {selectedScheduleId && lookedBackAt && (
        <p className="-mt-3 mb-6 text-sm break-words text-muted-foreground">
          {lookedBackAt}
        </p>
      )}

      {/* Group run: each unit with its job's progress and outcome */}
      {groupError && (
        <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {groupError}
        </div>
      )}
      <ChangeReasonDialog
        open={reasonFor !== null}
        mode="apply_contract_cuts"
        onCancel={() => setReasonFor(null)}
        onConfirm={async (reason) => {
          const s = reasonFor;
          setReasonFor(null);
          if (s) await handleApply(s.id, reason);
        }}
      >
        {reasonFor && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
            <p className="font-medium">
              {contractCutsHeading(
                reasonFor.fairnessFigures?.contractCuts ?? [],
              )}
            </p>
            <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto text-xs">
              {sortedContractCuts(
                reasonFor.fairnessFigures?.contractCuts ?? [],
                reasonFor.figureNames,
              ).map((c) => (
                <li key={c.staffId}>
                  {contractCutLine(c, reasonFor.figureNames)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {reasonFor && (
          <div className="space-y-2 text-sm">
            <NursesNoteText
              note={extraHoursNote(
                reasonFor.fairnessFigures,
                reasonFor.figureNames,
              )}
            />
            <ClosesRequests lines={applyCloses} />
          </div>
        )}
      </ChangeReasonDialog>
      <ApplyExtraHoursDialog
        optionName={askApply?.name ?? null}
        note={
          askApply &&
          extraHoursNote(askApply.fairnessFigures, askApply.figureNames)
        }
        closes={applyCloses}
        onCancel={() => setAskApply(null)}
        onConfirm={() => {
          const s = askApply;
          setAskApply(null);
          if (s) void handleApply(s.id);
        }}
      />
      <ReplaceDraftDialog
        open={confirmDraft !== null}
        assignmentCount={confirmDraft?.assignmentCount ?? 0}
        waitingRequests={confirmDraft?.waitingRequests}
        onCancel={() => setConfirmDraft(null)}
        onSeeOptions={() => setConfirmDraft(null)}
        onConfirm={() => {
          setConfirmDraft(null);
          void startGenerate();
        }}
      />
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
                      View {m.unit} options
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
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {timeSoFar(jobStatus.since, now)}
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
          {/* Step tracker: the two phases the runner reports (10 to 82, then 82 to 100) */}
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            {[
              { label: "Building schedules", start: 10, done: 82 },
              {
                label: "Choosing the fairest and the cheapest",
                start: 82,
                done: 100,
              },
            ].map(({ label, start, done }) => {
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
          Could not apply this option: {applyError}
        </div>
      )}

      {/* Applied, but the schedule now has compliance issues or open gaps */}
      {applyNote && (
        <div className="mb-6 rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-800">
          {applyNote}
        </div>
      )}

      {/* Understaffed warnings */}
      {jobStatus?.status === "completed" && jobStatus.warnings.length > 0 && (
        <div className="mb-6 rounded-lg border border-yellow-300 bg-yellow-50 p-4">
          <p className="mb-2 text-sm font-medium text-yellow-800">
            {countOf(jobStatus.warnings.length, "shift")} could not be fully
            staffed
          </p>
          <ul className="space-y-1 text-xs text-yellow-700">
            {jobStatus.warnings.map((w) => (
              <li key={w.shiftId}>
                {formatDay(w.date)}, {w.shiftType} ({w.unit}):{" "}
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
        <p className="text-muted-foreground">Loading options…</p>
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
          <p className="text-lg font-medium">
            {selectedScheduleId ? noOptions.heading : "No schedule chosen"}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {selectedScheduleId
              ? noOptions.text
              : "Choose a schedule above to see its options."}
          </p>
        </div>
      ) : isLegacySchedule(scenarios) ? (
        // Not while a run is under way: the new options replace it when done.
        !isGenerating && (
          <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
            {LEGACY_SENTENCE}
          </p>
        )
      ) : (
        <>
          {scenarios[0]?.figuresChangedSince && (
            <StaleFiguresNote
              madeAt={scenarios[0].createdAt}
              className="mb-4"
            />
          )}
          {/* Whose options these are: the list of an all-units run sits above. */}
          {selectedSchedule && (
            <h2 className="mb-3 text-lg font-semibold">
              Options for {selectedSchedule.unit}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {selectedSchedule.name}
              </span>
            </h2>
          )}
          {cardsAreEarlier && scenarios.length > 0 && (
            <p role="status" className="mb-3 text-sm font-medium">
              These are the options from the last run. New ones are being built.
            </p>
          )}
          <div
            className={cn(
              variantGridClass(visibleCards(scenarios).length),
              cardsAreEarlier && "opacity-50 grayscale",
            )}
          >
            {visibleCards(scenarios).map((s) => {
              const description = s.notOffered
                ? variantDescription(s.description, true, s.notOfferedReason)
                : costDescription(
                    s.description,
                    s.staffWithoutRate ?? 0,
                    s.facts,
                    scenarios.find((o) => o.name === SCENARIO_NAMES.fair)
                      ?.facts ?? null,
                    {
                      pickedOn: s.fairnessFigures?.pickedOn,
                      difference: s.costDifferenceFromFairness,
                    },
                  );
              // Every line below is finished by a helper; null means no line.
              // The top of the card: six short lines. Options stored before
              // 1.24.0 show their weekend-shift line instead of the summary.
              const weekend = s.fairnessFigures
                ? (weekendSummaryLine(
                    s.fairnessFigures,
                    s.figureNames,
                    !!s.runsIntoNextLine,
                  ) ?? weekendLine(s.facts, s.fairnessFigures, s.figureNames))
                : null;
              // Everything else, under headings, behind "More detail".
              const detail = s.fairnessFigures
                ? optionDetail({
                    figures: s.fairnessFigures,
                    names: s.figureNames,
                    facts: s.facts,
                    runsIntoNextLine: s.runsIntoNextLine,
                    perDiemWeekendsLine: s.perDiemWeekendsLine,
                    perDiemNurses: s.perDiemNurses,
                  })
                : [];
              const missingRates = s.estimatedCost?.uncosted.staffCount ?? 0;
              const badge = statusBadge(s.status);
              const costDifference = costDifferenceLine(
                s.costDifferenceFromFairness,
              );
              const costlier = costlierAtTodaysRatesLine(
                s.costDifferenceFromFairness,
              );
              // Cost row only: what it changes compared with Fairness Optimized.
              const changesLine =
                !s.notOffered &&
                s.changedAssignments !== null &&
                s.fairnessAssignments !== null
                  ? changesSentence(s.changedAssignments, s.fairnessAssignments)
                  : null;
              const lessFair = [
                ...(s.comparison ? lessFairRows(s.comparison) : []),
                ...(s.alsoWorseRows ?? []),
              ];
              // A Cost option offered with contract cuts (1.28.0): who loses
              // hours and ends under contract; null on every other card.
              const cutsWarning = s.notOffered
                ? null
                : contractCutsWarning(s.fairnessFigures, s.figureNames);
              // Nurses past contract hours (1.41.0): on Fairness Optimized those
              // no per-diem nurse could relieve, on an offered Cost card those
              // it gives more of them.
              const pastContract =
                s.name === SCENARIO_NAMES.fair
                  ? pastContractFolded(s.fairnessFigures, s.figureNames)
                  : null;
              const extraHours = s.notOffered
                ? null
                : extraHoursNote(s.fairnessFigures, s.figureNames);
              const nowLine = scheduleNowLine(
                s.scheduleCostNow,
                s.estimatedCost,
              );
              return (
                <Card
                  key={s.id}
                  className={`min-w-0 transition-all duration-300 ${
                    s.status === "selected"
                      ? "border-primary shadow-xl ring-2 ring-primary/20 animate-scale-in"
                      : s.status === "rejected"
                        ? "opacity-60"
                        : "hover:shadow-lg hover:-translate-y-1"
                  }`}
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base">{s.name}</CardTitle>
                      <Badge
                        variant={
                          badge.tone === "active" ? "default" : "secondary"
                        }
                      >
                        {badge.text}
                      </Badge>
                    </div>
                    {description && (
                      <p className="text-xs text-muted-foreground">
                        {description}
                      </p>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {cutsWarning && (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm break-words text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
                        <p className="font-medium">{cutsWarning.heading}</p>
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {cutsWarning.lines.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                          {cutsWarning.more && <li>{cutsWarning.more}</li>}
                        </ul>
                        <p className="mt-1 text-xs font-medium">
                          {cutsWarning.reason}
                        </p>
                      </div>
                    )}
                    <div className="space-y-0.5 border-t pt-2 text-sm break-words">
                      {s.estimatedCost && (
                        <p className="font-medium">
                          {estimatedCostLine(s.estimatedCost)}
                        </p>
                      )}
                      {s.fairnessFigures && (
                        <>
                          <p>
                            {overtimeLine(s.fairnessFigures, s.figureNames)}
                          </p>
                          <p>
                            {preferencesLine(s.fairnessFigures, s.figureNames)}
                          </p>
                          {weekend && <p>{weekend}</p>}
                        </>
                      )}
                      <p>{agencyLine(s.facts)}</p>
                      {s.perDiemLine && <p>{s.perDiemLine}</p>}
                    </div>

                    {(pastContract ||
                      (s.status === "selected" && nowLine) ||
                      missingRates > 0) && (
                      <div className="space-y-0.5 text-sm break-words">
                        <NursesNoteText note={pastContract} />
                        {pastContract && (
                          <Why ask={pastContract.ask}>
                            <p>It would have meant one of these:</p>
                            <Reasons reasons={pastContract.reasons} />
                          </Why>
                        )}
                        {s.status === "selected" && nowLine && (
                          <p className="text-xs text-muted-foreground">
                            {nowLine}
                          </p>
                        )}
                        {missingRates > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {missingRateNote(
                              missingRates,
                              s.estimatedCost.uncosted.hours,
                            )}
                          </p>
                        )}
                      </div>
                    )}

                    {(costDifference ||
                      costlier ||
                      lessFair.length > 0 ||
                      extraHours ||
                      changesLine) && (
                      <div className="space-y-1 border-t pt-2 text-sm break-words">
                        {costDifference && <p>{costDifference}</p>}
                        {costlier && (
                          <p className="text-xs text-amber-700 dark:text-amber-400">
                            {costlier}
                          </p>
                        )}
                        <NursesNoteText note={extraHours} />
                        <LessFairTable rows={lessFair} />
                        {changesLine && (
                          <p className="text-xs text-muted-foreground">
                            {changesLine}
                          </p>
                        )}
                      </div>
                    )}

                    {s.name === SCENARIO_NAMES.cost &&
                      !s.notOffered &&
                      whenCostIsShown}

                    {!s.notOffered && s.changes && s.changes.length > 0 && (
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

                    <OptionDetail sections={detail} />

                    <details className="border-t pt-2">
                      <summary className="cursor-pointer text-sm font-medium">
                        Score details
                      </summary>
                      <div className="mt-2 space-y-2">
                        <ScoreBar label="Coverage" score={s.coverageScore} />
                        <ScoreBar label="Cost" score={s.costScore} />
                        <ScoreBar
                          label="All wishes met"
                          score={s.preferenceScore}
                        />
                        <p className="text-xs text-muted-foreground">
                          All wishes met: the share of all wishes on the shifts
                          worked, weekend days off included.
                        </p>
                        <ScoreBar label="Skill Mix" score={s.skillMixScore} />
                      </div>
                    </details>

                    <div className="flex items-center justify-end border-t pt-2">
                      {s.status === "selected" ? (
                        <span className="text-xs text-green-600 font-medium">
                          Active schedule
                        </span>
                      ) : (
                        <div className="flex gap-1">
                          {!s.notOffered && notADraft && (
                            <span className="text-xs text-muted-foreground">
                              {notADraft}
                            </span>
                          )}
                          {!s.notOffered && !notADraft && (
                            <Button
                              size="sm"
                              onClick={() => requestApply(s)}
                              disabled={applyingId === s.id || cardsAreEarlier}
                            >
                              {applyingId === s.id ? "Applying…" : "Apply"}
                            </Button>
                          )}
                          {s.status === "draft" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleReject(s.id)}
                              disabled={cardsAreEarlier}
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
            {/* The Cost row judged not offered: a note where its card would be. */}
            {costNotes.map((note) => (
              <Card key={note.id} className="min-w-0 border-dashed bg-muted/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{note.heading}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p>{note.line}</p>
                  <p>So there is one option to use: {SCENARIO_NAMES.fair}.</p>
                  {whenCostIsShown}
                </CardContent>
              </Card>
            ))}
          </div>
          {/* The estimate line, once for the row of cards, when a card shows dollars. */}
          {visibleCards(scenarios).some(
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
