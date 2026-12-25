"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useOnboarding } from "@/lib/onboarding/use-onboarding";
import {
  getNudge,
  guideForSchedule,
  type NudgePage,
} from "@/lib/onboarding/guide";
import { publishGate } from "@/lib/schedules/publish-gate";

/**
 * How many broken rules lock Publish on each of these schedules, by the check
 * the Publish button asks (1.40.2). One not checked yet, or whose check failed,
 * is not in it: the line then says nothing about publishing.
 */
function useBlocking(ids: string): Record<string, number> {
  const [found, setFound] = useState<Record<string, number>>({});
  useEffect(() => {
    let current = true;
    for (const scheduleId of ids.split(",").filter(Boolean))
      fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((body) => {
          if (!current || !Array.isArray(body?.hardViolations)) return;
          const { blocking } = publishGate(body.hardViolations);
          setFound((f) => ({ ...f, [scheduleId]: blocking.length }));
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [ids]);
  return found;
}

/**
 * One-line contextual "do this next" banner for the first cycle:
 * it reads the derived stage from the onboarding hook and the current page from
 * the router, then resolves the right copy. Renders nothing when the guide is
 * still loading, dismissed, or has nothing to say on this page — so pages just
 * drop <GuideNudge /> in and the banner appears only when it should.
 *
 * The pulsing dot matches the sidebar next-step beacon so users connect the two.
 */
export function GuideNudge({
  optionsShown = true,
  open,
  drafts,
}: {
  /** On the variants page: whether options are on screen (1.38.1). */
  optionsShown?: boolean;
} & NudgePage) {
  const {
    guide: appGuide,
    practice,
    visits,
    markStaffReviewed,
    markLearnStep,
  } = useOnboarding();
  const pathname = usePathname();
  const router = useRouter();

  const guide = appGuide && open ? guideForSchedule(appGuide, open) : appGuide;
  // The list and the variants page do not know what locks Publish; a schedule's
  // own page does (it names no id here).
  const speaks =
    guide && !guide.dismissed && (guide.stage === "S3" || guide.stage === "S4");
  const unchecked = [...(drafts ?? []), ...(open ? [open] : [])].flatMap((s) =>
    speaks && s.id && s.hasAssignments && s.blocking === undefined
      ? [s.id]
      : [],
  );
  const blocking = useBlocking(unchecked.join(","));
  if (!guide || guide.dismissed) return null;

  const nudge = getNudge(
    guide.stage,
    pathname,
    guide.activeScheduleId,
    practice,
    visits,
    optionsShown,
    {
      open: open && {
        ...open,
        blocking: open.blocking ?? blocking[open.id ?? ""],
      },
      drafts: drafts?.map((d) => ({
        ...d,
        blocking: d.blocking ?? blocking[d.id],
      })),
    },
  );
  if (!nudge) return null;

  return (
    <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/20 dark:text-amber-200 animate-fade-in">
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-70 motion-reduce:hidden" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
      </span>
      <span className="font-semibold shrink-0">Next step:</span>
      <span>{nudge.message}</span>
      {nudge.action === "staff-reviewed" && nudge.actionLabel && (
        <Button
          size="sm"
          className="ml-auto shrink-0"
          onClick={() => {
            markStaffReviewed();
            router.push("/schedule");
          }}
        >
          {nudge.actionLabel}
        </Button>
      )}
      {nudge.action === "learn-census-done" && nudge.actionLabel && (
        <Button
          size="sm"
          className="ml-auto shrink-0"
          onClick={() => {
            markLearnStep("census");
            router.push("/audit");
          }}
        >
          {nudge.actionLabel}
        </Button>
      )}
      {nudge.action === "learn-audit-done" && nudge.actionLabel && (
        <Button
          size="sm"
          className="ml-auto shrink-0"
          onClick={() => {
            markLearnStep("audit");
            router.push("/dashboard");
          }}
        >
          {nudge.actionLabel}
        </Button>
      )}
      {nudge.href && nudge.linkLabel && (
        <Link
          href={nudge.href}
          className="ml-auto shrink-0 font-medium underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-100"
        >
          {nudge.linkLabel} →
        </Link>
      )}
    </div>
  );
}
