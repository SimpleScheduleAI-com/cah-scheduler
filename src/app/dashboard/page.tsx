"use client";

import { Fragment, useEffect, useState, useCallback, useRef } from "react";
import { countOf } from "@/lib/text/count";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip, TERM_HELP } from "@/components/ui/info-tip";
import { SkeletonCard } from "@/components/ui/skeleton";
import { DoughnutChart } from "@/components/ui/doughnut-chart";
import { useToast } from "@/components/ui/toast";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import {
  learnProgress,
  learnSteps,
  practiceRemovedMessage,
  skippedLines,
  gettingStartedSteps,
} from "@/lib/onboarding/guide";
import {
  REOPEN_STEPS_EVENT,
  closeReopenedSteps,
  stepsReopened,
} from "@/lib/onboarding/reopen-steps";
import { AttentionList } from "@/components/queue/attention-list";
import type { QueueLine } from "@/lib/queue/queue-line";
import type { ShownState } from "@/lib/schedules/current";
import { fetchJson } from "@/lib/fetch-json";
import {
  endedNoticeText,
  endingSoonText,
  type EndedNoticeJson,
  type EndingSoonJson,
} from "@/lib/schedules/ended-notice";
import { liveLine, nextStepLine } from "@/lib/schedules/live-line";
import {
  ESTIMATE_LINE,
  costFigure,
  missingRateNote,
  overtimePremiumLine,
} from "@/lib/cost/format";
import { formatDateRange, formatStamp } from "@/lib/date/display";
import { entityWords } from "@/lib/audit/words";

/** What the dashboard knows of a schedule's cost; null when there is no current schedule. */
interface DashboardLaborCost {
  total: number;
  overtimePremium: number;
  uncosted: { staffCount: number; hours: number };
}
/** A response without the field reads like null. */
type MaybeLaborCost = DashboardLaborCost | null | undefined;

/** The schedule a unit shows, and whether it is now, a draft, the next or the last. */
interface ShownInfo {
  id: string;
  name: string;
  status: string;
  startDate: string;
  endDate: string;
  state: ShownState;
}

/** The staffing numbers of that schedule (src/lib/staffing/shift-counts.ts). */
interface Figures {
  totalShifts: number;
  totalSlots: number;
  filledSlots: number;
  openPlaces: number;
  fillRate: number;
  noChargeShifts: number;
  noSupervisorShifts: number;
  /** Shifts with an open place, no charge nurse or no supervisor, each once. */
  shiftsNeedAttention: number;
  overstaffedShifts: number;
  toCome: { needAttention: number };
}

interface UnitCard extends Figures {
  unit: string;
  staffCount: number;
  totalFTE: number;
  scheduleInfo: ShownInfo | null;
  /** What to say beside it; null when it is published and covers today. */
  scheduleNote: string | null;
  laborCost?: DashboardLaborCost | null;
  openCallouts: number;
  scheduleEndingSoon: EndingSoonJson | null;
  scheduleEnded: EndedNoticeJson | null;
}

// The unit switcher's choice is remembered in the browser.
const UNIT_CHOICE_KEY = "dashboard.unit";

interface DashboardData extends Figures {
  // Several units only: what the switcher offers, what is shown ("all" or a
  // unit name), and one card per unit when "all" is shown.
  unitNames?: string[];
  selectedUnit?: string;
  unitCards?: UnitCard[] | null;
  staffCount: number;
  totalFTE: number;
  unitsCount: number;
  scheduleInfo: ShownInfo | null;
  scheduleNote: string | null;
  laborCost?: DashboardLaborCost | null;
  openCallouts: number;
  /** The first lines of the To do list, and how many it has. */
  attention: QueueLine[];
  attentionTotal: number;
  prnMissingCount: number;
  unschedulableStaffCount?: number;
  scheduleEndingSoon: EndingSoonJson | null;
  scheduleEnded: EndedNoticeJson | null;
  recentAudit: {
    id: string;
    action: string;
    description: string;
    entityType: string;
    createdAt: string;
  }[];
}

/** A cost as the dashboard shows it: whole dollars, a dash, or a pointer to the Staff page. */
function CostFigureText({ cost }: { cost: MaybeLaborCost }) {
  const figure = costFigure(cost);
  if (figure.kind === "amount") return <>{figure.text}</>;
  if (figure.kind === "add-rates")
    return (
      <span className="text-sm font-medium text-muted-foreground">
        Add hourly rates on the Staff page
      </span>
    );
  return <span className="text-muted-foreground">—</span>;
}

/** What makes shifts need attention, separately: a shift can be in more than one. */
const gapParts = (f: Figures): [string, number][] => [
  ["Places open", f.openPlaces],
  ["Shifts with no charge nurse", f.noChargeShifts],
  ["Shifts missing a supervisor", f.noSupervisorShifts],
];

const HEADINGS: Record<ShownState, string> = {
  current: "Current schedule",
  draft: "Draft for today",
  next: "Next schedule",
  ended: "Last schedule",
};

/** "ICU · Next schedule": never "current" for one that is not. */
function scheduleHeading(info: ShownInfo | null, unit?: string): string {
  const heading = info ? HEADINGS[info.state] : "Schedule";
  return unit ? `${unit} · ${heading}` : heading;
}

export default function DashboardPage() {
  const { addToast } = useToast();
  const {
    guide,
    counts,
    flags,
    practice,
    visits,
    dismiss,
    startPractice,
    removePractice,
  } = useOnboarding();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // null until the remembered choice has been read; "" means no choice yet.
  const [unitChoice, setUnitChoice] = useState<string | null>(null);
  const [learnDismissed, setLearnDismissed] = useState(false);
  // The manager asked for the Getting Started steps in the ? menu.
  const [stepsAsked, setStepsAsked] = useState(false);
  // Practice-mode UI state for the Learn card v2.
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [practiceBusy, setPracticeBusy] = useState(false);
  /** What the last press of Remove could not put back; stays on the card. */
  const [practiceNote, setPracticeNote] = useState<string | null>(null);

  // Only the answer to the latest request is used: with quick clicks on the
  // unit switcher an older, slower answer must not replace a newer one.
  const latestRequest = useRef(0);
  const fetchDashboard = useCallback(async () => {
    if (unitChoice === null) return;
    const request = ++latestRequest.current;
    setLoadError(null);
    try {
      const query = unitChoice ? `?unit=${encodeURIComponent(unitChoice)}` : "";
      const fresh = await fetchJson<DashboardData>(`/api/dashboard${query}`);
      if (request === latestRequest.current) setData(fresh);
    } catch {
      if (request !== latestRequest.current) return;
      setLoadError(
        "Couldn't load the dashboard. The server may be restarting — try again in a moment.",
      );
    }
  }, [unitChoice]);

  useEffect(() => {
    let remembered = "";
    try {
      remembered = localStorage.getItem(UNIT_CHOICE_KEY) ?? "";
    } catch {
      // storage blocked: no remembered choice
    }
    setUnitChoice(remembered);
    setLearnDismissed(
      localStorage.getItem("learnDailyOpsDismissed") === "true",
    );
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  function chooseUnit(choice: string) {
    try {
      localStorage.setItem(UNIT_CHOICE_KEY, choice);
    } catch {
      // storage blocked: the choice lasts until the page is closed
    }
    setUnitChoice(choice);
  }

  // The sidebar Help menu re-opens both checklists (`reopenSteps`): from another
  // page this one reads the flag as it opens, on this page it hears the event.
  useEffect(() => {
    setStepsAsked(stepsReopened());
    const reopen = () => {
      setStepsAsked(true);
      setLearnDismissed(false);
    };
    window.addEventListener(REOPEN_STEPS_EVENT, reopen);
    return () => window.removeEventListener(REOPEN_STEPS_EVENT, reopen);
  }, []);

  function dismissSteps() {
    closeReopenedSteps();
    setStepsAsked(false);
    dismiss();
  }

  function dismissLearn() {
    localStorage.setItem("learnDailyOpsDismissed", "true");
    setLearnDismissed(true);
  }

  async function handleStartPractice() {
    setPracticeError(null);
    setPracticeNote(null);
    setPracticeBusy(true);
    const err = await startPractice();
    setPracticeBusy(false);
    if (err) setPracticeError(err);
    // A sick call is on the schedule at once.
    else fetchDashboard();
  }

  async function handleRemovePractice() {
    setPracticeBusy(true);
    // Capture completion BEFORE teardown: removePractice() clears the
    // fcg:learn:* flags, so learnProgress would read 0/6 afterwards. If the
    // manager finished all six steps, retire the Learn card entirely; if they
    // removed mid-tutorial, the cleared flags return the card to its
    // "Start practice mode" state on the next render (no half-done checklist).
    const wasAllComplete = learnProgress(practice, visits).allComplete;
    const kept = await removePractice();
    setPracticeBusy(false);
    const message = practiceRemovedMessage(kept);
    addToast({ ...message, duration: kept?.length ? 20_000 : 8_000 });
    setPracticeNote(message.variant === "success" ? null : message.description);
    if (!kept) return;
    fetchDashboard();
    if (kept.length === 0 && wasAllComplete) dismissLearn();
  }

  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3 py-12">
        <p className="text-sm text-destructive">{loadError}</p>
        <Button variant="outline" size="sm" onClick={fetchDashboard}>
          Try again
        </Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <SkeletonCard />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {[...Array(5)].map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
        <SkeletonCard />
      </div>
    );
  }

  // Full first-cycle journey, driven by the shared onboarding counts + flags so
  // it can never drift from the sidebar beacon or nudges. Steps 5-6 are where
  // new users previously got lost (nothing pointed from "schedule created" to
  // "generate and publish it").
  const steps = gettingStartedSteps(counts, flags);
  // Card is visible while the first cycle is in flight (S0–S4) and not dismissed,
  // and at any later time when the manager asked for it.
  const inFirstCycleStages =
    guide?.stage === "S0" ||
    guide?.stage === "S1" ||
    guide?.stage === "S2" ||
    guide?.stage === "S3" ||
    guide?.stage === "S4";
  const showGettingStarted =
    guide !== null && (stepsAsked || (inFirstCycleStages && !guide.dismissed));

  // Learn-card v2 progress: sourced from the shared learn-progress model (practice
  // status + visit flags), not the retired click-tracking.
  const learnDone = learnProgress(practice, visits);

  const hasShifts = data.totalShifts > 0;

  // With "All units": one card per unit; otherwise none.
  const cards = data.unitCards ?? [];
  // The schedules shown, one per unit: what the status lines go by.
  const shownUnits =
    data.selectedUnit === "all"
      ? cards.map((c) => ({
          unit: c.unit,
          schedule: c.scheduleInfo,
          staffed: c.filledSlots > 0,
        }))
      : [
          {
            unit: data.selectedUnit ?? null,
            schedule: data.scheduleInfo,
            staffed: data.filledSlots > 0,
          },
        ];
  const nextStep = nextStepLine(shownUnits);
  // The list below is of the unit chosen; the To do page has every unit's.
  const nothingToDo =
    data.selectedUnit && data.selectedUnit !== "all"
      ? `Nothing on your To do list for ${data.selectedUnit}`
      : "Nothing on your To do list";
  const nothingPublished = counts?.publishedCount === 0;
  // The estimate line shows once, under the stat row, when a dollar figure is on screen.
  const showEstimateLine =
    costFigure(data.laborCost).kind === "amount" ||
    cards.some((c) => costFigure(c.laborCost).kind === "amount");
  // The period the "Estimated cost" stat covers: the current schedule's dates
  // (the page's date format), or "current schedules" with all units.
  const costPeriodText =
    data.selectedUnit === "all"
      ? "schedules shown"
      : data.scheduleInfo
        ? formatDateRange(
            data.scheduleInfo.startDate,
            data.scheduleInfo.endDate,
          )
        : null;
  const unitPrefix = (unit?: string) =>
    unit && unit !== "all" ? `${unit}: ` : "";

  const notices: {
    href: string;
    text: string;
    urgent: boolean;
    info?: boolean;
  }[] = [
    ...(data.overstaffedShifts > 0 && data.scheduleInfo
      ? [
          {
            href: `/schedule/${data.scheduleInfo.id}`,
            text: `${unitPrefix(data.selectedUnit)}${data.overstaffedShifts} shift${data.overstaffedShifts > 1 ? "s have" : " has"} excess staff — consider flex-home or VTO`,
            urgent: false,
            info: true,
          },
        ]
      : []),
    ...cards.flatMap((c) =>
      c.overstaffedShifts > 0 && c.scheduleInfo
        ? [
            {
              href: `/schedule/${c.scheduleInfo.id}`,
              text: `${c.unit}: ${c.overstaffedShifts} shift${c.overstaffedShifts > 1 ? "s have" : " has"} excess staff — consider flex-home or VTO`,
              urgent: false,
              info: true,
            },
          ]
        : [],
    ),
    ...(data.prnMissingCount > 0
      ? [
          {
            href: "/availability",
            text: `${data.prnMissingCount} PRN staff offered no date for the coming schedule`,
            urgent: false,
          },
        ]
      : []),
    ...((data.unschedulableStaffCount ?? 0) > 0
      ? [
          {
            href: "/staff",
            text: `${data.unschedulableStaffCount} staff cannot be scheduled (no unit)`,
            urgent: false,
          },
        ]
      : []),
    ...[data.scheduleEndingSoon, ...cards.map((c) => c.scheduleEndingSoon)]
      .filter((a) => a !== null)
      .map((a) => ({
        href: "/schedule",
        text: endingSoonText(a),
        urgent: true,
      })),
    ...[data.scheduleEnded, ...cards.map((c) => c.scheduleEnded)]
      .filter((a) => a !== null)
      .map((a) => ({
        href: a.draft ? `/schedule/${a.draft.id}` : "/schedule",
        text: endedNoticeText(a),
        urgent: true,
      })),
  ];

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        {/* Several units only: a one-unit hospital sees no switcher. */}
        {data.unitNames && data.unitNames.length > 1 && (
          <div
            className="mt-3 flex flex-wrap gap-2"
            role="group"
            aria-label="Unit"
          >
            {["all", ...data.unitNames].map((name) => (
              <Button
                key={name}
                size="sm"
                variant={data.selectedUnit === name ? "default" : "outline"}
                aria-pressed={data.selectedUnit === name}
                onClick={() => chooseUnit(name)}
              >
                {name === "all" ? "All units" : name}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* Getting Started checklist — shown until all steps done or dismissed */}
      {showGettingStarted && (
        <Card className="mb-6 border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-orange-50 dark:from-amber-950/20 dark:to-orange-950/20 shadow-lg animate-slide-up">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  Getting Started
                </p>
                <p className="mt-0.5 text-sm text-amber-800/70 dark:text-amber-300/70">
                  Complete these steps to publish a schedule. You can reopen
                  this anytime from the ? button in the sidebar.
                </p>
                <ol className="mt-4 space-y-2">
                  {steps.map((step, i) => (
                    <li key={i} className="flex items-center gap-3">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-all duration-300 ${
                          step.done
                            ? "gradient-success text-white shadow-md scale-110"
                            : "border-2 border-amber-400 text-amber-700 bg-white"
                        }`}
                      >
                        {step.done ? (
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        ) : (
                          i + 1
                        )}
                      </span>
                      {step.done ? (
                        <span className="text-sm text-muted-foreground line-through">
                          {step.label}
                        </span>
                      ) : (
                        <Link
                          href={step.href}
                          className="text-sm font-medium text-amber-900 underline underline-offset-2 hover:text-amber-700 dark:text-amber-200"
                        >
                          {step.label} →
                        </Link>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-amber-700 hover:text-amber-900"
                onClick={dismissSteps}
              >
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* All units: one current-schedule card per unit */}
      {data.selectedUnit === "all" && (
        <div className="mb-6 grid gap-4 md:grid-cols-2">
          {cards.map((c) => (
            <Card key={c.unit} className="overflow-hidden border-0 shadow-lg">
              <div className="gradient-hero p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-white/80">
                  {scheduleHeading(c.scheduleInfo, c.unit)}
                </p>
                {c.scheduleInfo ? (
                  <>
                    <p className="mt-1 text-xl font-bold text-white">
                      {c.scheduleInfo.name}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <Badge className="bg-white/20 text-white border-white/30 backdrop-blur-sm">
                        {c.scheduleInfo.status}
                      </Badge>
                      <span className="text-sm text-white/90">
                        {formatDateRange(
                          c.scheduleInfo.startDate,
                          c.scheduleInfo.endDate,
                        )}
                      </span>
                    </div>
                    {c.scheduleNote && (
                      <p className="mt-2 text-sm font-medium text-white">
                        {c.scheduleNote}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1 text-xl font-bold text-white">
                    {c.scheduleNote}
                  </p>
                )}
              </div>
              <CardContent className="pt-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">Active staff</dt>
                  <dd className="text-right font-medium">
                    {c.staffCount} ({c.totalFTE.toFixed(1)} FTE)
                  </dd>
                  <dt className="text-muted-foreground">Fill rate</dt>
                  <dd className="text-right font-medium">
                    {c.scheduleInfo
                      ? `${c.fillRate}% (${c.filledSlots}/${c.totalSlots} places)`
                      : "No schedule yet"}
                  </dd>
                  <dt className="text-muted-foreground">
                    Shifts that need attention
                  </dt>
                  <dd className="text-right font-medium">
                    {c.shiftsNeedAttention} of {c.totalShifts}
                  </dd>
                  {gapParts(c).map(([label, n]) => (
                    <Fragment key={label}>
                      <dt className="pl-4 text-muted-foreground">{label}</dt>
                      <dd className="text-right">{n}</dd>
                    </Fragment>
                  ))}
                  <dt className="text-muted-foreground">Open callouts</dt>
                  <dd className="text-right font-medium">{c.openCallouts}</dd>
                  <dt className="text-muted-foreground">Estimated cost</dt>
                  <dd
                    className="text-right font-medium"
                    data-testid={`unit-cost-${c.unit}`}
                  >
                    <CostFigureText cost={c.laborCost} />
                  </dd>
                  {(c.laborCost?.uncosted?.staffCount ?? 0) > 0 && (
                    <dd className="col-span-2 text-right text-xs font-medium text-amber-700 dark:text-amber-400">
                      {missingRateNote(
                        c.laborCost?.uncosted?.staffCount ?? 0,
                        c.laborCost?.uncosted?.hours ?? 0,
                      )}
                    </dd>
                  )}
                </dl>
                <div className="mt-3 flex flex-wrap justify-between gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => chooseUnit(c.unit)}
                  >
                    Show {c.unit} only
                  </Button>
                  <Link
                    href={
                      c.scheduleInfo
                        ? `/schedule/${c.scheduleInfo.id}`
                        : "/schedule"
                    }
                  >
                    <Button size="sm" variant="outline">
                      {c.scheduleInfo ? "Open Schedule →" : "Create Schedule →"}
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Current schedule — primary CTA with gradient hero */}
      {data.selectedUnit !== "all" && (
        <Card className="mb-6 overflow-hidden border-0 shadow-lg p-0">
          <div className="gradient-hero p-8">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-0">
              {data.scheduleInfo ? (
                <>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-white/80">
                      {scheduleHeading(data.scheduleInfo, data.selectedUnit)}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-white">
                      {data.scheduleInfo.name}
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <Badge className="bg-white/20 text-white border-white/30 backdrop-blur-sm">
                        {data.scheduleInfo.status}
                      </Badge>
                      <span className="text-sm text-white/90">
                        {formatDateRange(
                          data.scheduleInfo.startDate,
                          data.scheduleInfo.endDate,
                        )}
                      </span>
                    </div>
                    {data.scheduleNote && (
                      <p className="mt-2 text-sm font-medium text-white">
                        {data.scheduleNote}
                      </p>
                    )}
                  </div>
                  <Link href={`/schedule/${data.scheduleInfo.id}`}>
                    <Button
                      variant="secondary"
                      className="!bg-white !text-primary hover:!bg-white/90 shadow-sm hover:shadow-md transition-shadow"
                    >
                      Open Schedule →
                    </Button>
                  </Link>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-white/80">
                      Schedule
                    </p>
                    <p className="mt-1 text-2xl font-bold text-white">
                      {data.scheduleNote ?? "No schedule yet"}
                    </p>
                    <p className="mt-2 text-sm text-white/90">
                      Create a schedule period to get started.
                    </p>
                  </div>
                  <Link href="/schedule">
                    <Button
                      variant="secondary"
                      className="!bg-white !text-primary hover:!bg-white/90 shadow-sm hover:shadow-md transition-shadow"
                    >
                      Create Schedule →
                    </Button>
                  </Link>
                </>
              )}
            </CardContent>
          </div>
        </Card>
      )}

      {/* Needs Attention. Nothing to look at yet is not "all clear" (1.38.0). */}
      {notices.length === 0 && data.attentionTotal === 0 && !hasShifts ? (
        <Card className="mb-6">
          <CardContent className="pt-5 pb-4">
            <p className="font-semibold">Nothing to check yet</p>
            <p className="text-sm text-muted-foreground">
              {(counts?.staffCount ?? data.staffCount) === 0
                ? "Import your staff first, then create a schedule."
                : "Create a schedule, and what needs you shows here."}
            </p>
          </CardContent>
        </Card>
      ) : notices.length === 0 && data.attentionTotal === 0 && nextStep ? (
        <Card className="mb-6">
          <CardContent className="pt-5 pb-4">
            <p className="font-semibold">{nothingToDo}</p>
            <p className="text-sm text-muted-foreground">{nextStep}</p>
          </CardContent>
        </Card>
      ) : notices.length === 0 && data.attentionTotal === 0 ? (
        <Card className="mb-6 border-2 border-green-200 bg-gradient-to-br from-green-50 to-emerald-50 dark:from-green-950/20 dark:to-emerald-950/20 animate-fade-in">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-green-500/10">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-green-600"
                >
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <path d="m9 11 3 3L22 4" />
                </svg>
              </div>
              <div>
                <p className="font-semibold text-green-900 dark:text-green-200">
                  All Clear
                </p>
                <p className="text-sm text-green-700 dark:text-green-300">
                  {nothingToDo}.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="mb-6 border-2 border-orange-200 bg-gradient-to-br from-orange-50 to-amber-50 dark:from-orange-950/20 dark:to-amber-950/20 animate-fade-in">
          <CardContent className="pt-5 pb-4">
            <div className="mb-4 flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500/10">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-orange-600"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 8v4" />
                  <path d="M12 16h.01" />
                </svg>
              </div>
              <div>
                <p className="text-sm font-bold uppercase tracking-wide text-orange-900 dark:text-orange-200">
                  Needs Attention
                </p>
                <p className="text-xs text-orange-700 dark:text-orange-300">
                  Soonest shift first
                </p>
              </div>
            </div>
            <AttentionList lines={data.attention} total={data.attentionTotal} />
            <div className="space-y-3">
              {notices.map((item, i) => (
                <Link
                  key={i}
                  href={item.href}
                  className={`group relative flex items-center gap-3 rounded-xl border-2 bg-white dark:bg-gray-900 px-4 py-3.5 transition-all duration-200 shadow-sm hover:shadow-lg hover:-translate-y-1 cursor-pointer ${
                    item.urgent
                      ? "border-red-300 hover:border-red-400 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950/30 shadow-red-100"
                      : item.info
                        ? "border-blue-300 hover:border-blue-400 hover:bg-blue-50 dark:border-blue-800 dark:hover:bg-blue-950/30 shadow-blue-100"
                        : "border-yellow-300 hover:border-yellow-400 hover:bg-yellow-50 dark:border-yellow-800 dark:hover:bg-yellow-950/30 shadow-yellow-100"
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                      item.urgent
                        ? "bg-red-500 text-white"
                        : item.info
                          ? "bg-blue-500 text-white"
                          : "bg-yellow-500 text-white"
                    }`}
                  >
                    {item.urgent ? (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 8v4" />
                        <path d="M12 16h.01" />
                      </svg>
                    ) : item.info ? (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 16v-4" />
                        <path d="M12 8h.01" />
                      </svg>
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                        <path d="M12 9v4" />
                        <path d="M12 17h.01" />
                      </svg>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-sm font-semibold ${
                        item.urgent
                          ? "text-red-900 dark:text-red-100"
                          : item.info
                            ? "text-blue-900 dark:text-blue-100"
                            : "text-yellow-900 dark:text-yellow-100"
                      }`}
                    >
                      {item.text}
                    </p>
                  </div>
                  <div
                    className={`flex items-center justify-center h-8 w-8 rounded-lg transition-colors ${
                      item.urgent
                        ? "bg-red-100 dark:bg-red-900/30"
                        : item.info
                          ? "bg-blue-100 dark:bg-blue-900/30"
                          : "bg-yellow-100 dark:bg-yellow-900/30"
                    }`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={`transition-transform group-hover:translate-x-0.5 ${
                        item.urgent
                          ? "text-red-600 dark:text-red-400"
                          : item.info
                            ? "text-blue-600 dark:text-blue-400"
                            : "text-yellow-600 dark:text-yellow-400"
                      }`}
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Phase 2 — a schedule was published once; learn the daily tools by ACTING on seeded
          practice records built from the real roster (the guided practice loop). */}
      {guide?.showLearn &&
        !learnDismissed &&
        !(learnDone.allComplete && !practice?.active) && (
          <Card className="mb-6 border-2 border-primary/25 bg-accent/40 animate-slide-up">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <p className="font-semibold">
                    {learnDone.allComplete
                      ? "You know the daily tools"
                      : "Learn daily management"}
                  </p>

                  {!practice?.active ? (
                    <>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {liveLine(shownUnits)} These six tools handle everything
                        that changes after publishing.{" "}
                        {nothingPublished
                          ? "Publish a schedule first; then learn them"
                          : "Learn them"}{" "}
                        by acting on a few clearly-labeled example requests.
                      </p>
                      <ul className="mt-4 space-y-3">
                        {learnSteps(practice).map((item) => (
                          <li key={item.key} className="flex items-start gap-3">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-primary/40 text-[10px] font-bold text-primary">
                              {item.order}
                            </span>
                            <div>
                              <p className="text-sm font-medium">
                                {item.title}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {item.blurb}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-4 text-xs text-muted-foreground">
                        Creates a few clearly-labeled example requests using
                        your real roster. You&apos;ll approve them and watch
                        what happens. Removable afterwards.
                      </p>
                      <Button
                        className="mt-3"
                        size="sm"
                        onClick={handleStartPractice}
                        disabled={practiceBusy || nothingPublished}
                      >
                        {practiceBusy ? "Starting…" : "Start practice mode"}
                      </Button>
                      {practiceError && (
                        <p
                          role="status"
                          className="mt-2 text-sm text-muted-foreground"
                        >
                          {practiceError}
                        </p>
                      )}
                      {practiceNote && (
                        <p
                          role="status"
                          className="mt-2 text-sm text-muted-foreground"
                        >
                          {practiceNote}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {learnDone.allComplete
                          ? "Remove the practice entries to finish."
                          : `Practice in progress — ${learnDone.completedCount} of ${learnDone.total} steps done. Follow the highlighted next step in the sidebar.`}
                      </p>
                      <ul className="mt-4 space-y-3">
                        {learnSteps(practice).map((item) => {
                          const done = learnDone.done[item.key];
                          return (
                            <li
                              key={item.key}
                              className="flex items-start gap-3"
                            >
                              <span
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                  done
                                    ? "bg-primary text-primary-foreground"
                                    : item.key === learnDone.next
                                      ? "border-2 border-primary text-primary ring-2 ring-primary/25"
                                      : "border-2 border-primary/40 text-primary"
                                }`}
                              >
                                {done ? (
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    width="11"
                                    height="11"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="3"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <path d="M20 6 9 17l-5-5" />
                                  </svg>
                                ) : (
                                  item.order
                                )}
                              </span>
                              <div>
                                <Link
                                  href={item.href}
                                  className={`text-sm font-medium underline underline-offset-2 hover:text-primary ${
                                    done
                                      ? "text-muted-foreground line-through"
                                      : ""
                                  }`}
                                >
                                  {item.title} →
                                </Link>
                                <p className="text-xs text-muted-foreground">
                                  {item.blurb}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      {skippedLines(practice).map((line) => (
                        <p
                          key={line}
                          className="mt-3 text-xs text-muted-foreground"
                        >
                          {line}
                        </p>
                      ))}
                      <Button
                        variant="outline"
                        className="mt-4"
                        size="sm"
                        onClick={handleRemovePractice}
                        disabled={practiceBusy}
                      >
                        {practiceBusy
                          ? "Removing…"
                          : "Remove my practice entries"}
                      </Button>
                      {practiceNote && (
                        <p
                          role="status"
                          className="mt-2 text-sm text-muted-foreground"
                        >
                          {practiceNote}
                        </p>
                      )}
                    </>
                  )}
                </div>
                <Button variant="ghost" size="sm" onClick={dismissLearn}>
                  Dismiss
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

      {/* Alert cards */}
      <div
        className={`${showEstimateLine ? "mb-2" : "mb-6"} grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6`}
      >
        <Card className="animate-fade-in" style={{ animationDelay: "0s" }}>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Active Staff
            </p>
            <div className="flex items-end justify-between mt-2">
              <p className="text-3xl font-bold animate-slide-up">
                {data.staffCount}
              </p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                {data.totalFTE.toFixed(1)} total FTE
                <InfoTip label="What does FTE mean?">{TERM_HELP.fte}</InfoTip>
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className="animate-fade-in" style={{ animationDelay: "0.1s" }}>
          <CardContent className="pt-4 flex flex-col items-center">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground self-start mb-2">
              Fill Rate
            </p>
            {hasShifts ? (
              <>
                <DoughnutChart
                  percentage={data.fillRate}
                  size={100}
                  strokeWidth={10}
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  {data.filledSlots}/{data.totalSlots} places filled
                </p>
              </>
            ) : (
              <p className="self-start text-sm text-muted-foreground">
                No shifts yet
              </p>
            )}
          </CardContent>
        </Card>

        <Card
          className={`animate-fade-in ${data.shiftsNeedAttention > 0 ? "border-yellow-400" : ""}`}
          style={{ animationDelay: "0.2s" }}
          data-testid="need-attention-card"
        >
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Shifts that need attention
            </p>
            <p
              className={`mt-2 text-3xl font-bold animate-slide-up ${
                data.shiftsNeedAttention > 0
                  ? "text-yellow-600"
                  : "text-green-600"
              }`}
            >
              {data.shiftsNeedAttention}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              of {countOf(data.totalShifts, "shift")}
              {data.shiftsNeedAttention > 0 &&
                `, ${data.toCome.needAttention} still to come`}
            </p>
            {data.shiftsNeedAttention > 0 && (
              <ul className="mt-1 text-xs text-muted-foreground">
                {gapParts(data).map(([label, n]) => (
                  <li key={label}>
                    {label}: {n}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card
          className={`animate-fade-in ${data.overstaffedShifts > 0 ? "border-blue-400" : ""}`}
          style={{ animationDelay: "0.3s" }}
        >
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Excess Staff Shifts
            </p>
            <div className="flex items-end justify-between mt-2">
              <p
                className={`text-3xl font-bold animate-slide-up ${
                  data.overstaffedShifts > 0
                    ? "text-blue-600"
                    : "text-green-600"
                }`}
              >
                {data.overstaffedShifts}
              </p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.overstaffedShifts > 0
                ? "Flex-home candidates"
                : hasShifts
                  ? "Staffing on target"
                  : "No shifts yet"}
            </p>
          </CardContent>
        </Card>

        <Card
          className={`animate-fade-in ${data.openCallouts > 0 ? "border-red-400" : ""}`}
          style={{ animationDelay: "0.4s" }}
        >
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Open Callouts
            </p>
            <div className="flex items-end justify-between mt-2">
              <p
                className={`text-3xl font-bold animate-slide-up ${
                  data.openCallouts > 0 ? "text-red-600" : "text-green-600"
                }`}
              >
                {data.openCallouts}
              </p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.openCallouts > 0 ? "Needs attention" : "None open"}
            </p>
          </CardContent>
        </Card>

        <Card
          className="animate-fade-in"
          style={{ animationDelay: "0.5s" }}
          data-testid="estimated-cost-card"
        >
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Estimated cost
            </p>
            <p className="mt-2 text-2xl font-bold animate-slide-up">
              <CostFigureText cost={data.laborCost} />
            </p>
            {data.laborCost && costFigure(data.laborCost).kind === "amount" && (
              <>
                {costPeriodText && (
                  <p
                    className="mt-1 text-xs text-muted-foreground"
                    data-testid="estimated-cost-period"
                  >
                    {costPeriodText}
                  </p>
                )}
                {overtimePremiumLine(
                  data.laborCost.overtimePremium,
                  data.laborCost.uncosted?.hours ?? 0,
                ) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {overtimePremiumLine(
                      data.laborCost.overtimePremium,
                      data.laborCost.uncosted?.hours ?? 0,
                    )}
                  </p>
                )}
              </>
            )}
            {(data.laborCost?.uncosted?.staffCount ?? 0) > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                {missingRateNote(
                  data.laborCost?.uncosted?.staffCount ?? 0,
                  data.laborCost?.uncosted?.hours ?? 0,
                )}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      {showEstimateLine && (
        <p
          className="mb-6 text-xs text-muted-foreground"
          data-testid="estimate-line"
        >
          {ESTIMATE_LINE}
        </p>
      )}

      {/* Quick links */}
      <div className="mb-6 grid grid-cols-2 gap-4">
        <Link href="/staff">
          <Card className="cursor-pointer transition-all hover:bg-accent hover:shadow-lg hover:-translate-y-0.5">
            <CardContent className="pt-4">
              <p className="text-base font-semibold">Manage Staff</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {countOf(data.staffCount, "active member")}
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/callouts">
          <Card className="cursor-pointer transition-all hover:bg-accent hover:shadow-lg hover:-translate-y-0.5">
            <CardContent className="pt-4">
              <p className="text-base font-semibold">Callout Management</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {data.openCallouts} open
              </p>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Recent activity */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-primary"
            >
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
            Recent Activity
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.recentAudit.length === 0 ? (
            <p className="text-sm text-muted-foreground">No recent activity.</p>
          ) : (
            <div className="space-y-2">
              {data.recentAudit.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between border-b pb-2 last:border-0"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {entityWords(entry.entityType)}
                    </Badge>
                    <span className="text-sm">{entry.description}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatStamp(entry.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
