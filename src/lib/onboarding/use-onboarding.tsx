"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import {
  deriveGuide,
  type Guide,
  type GuideFlags,
  type OnboardingCounts,
  type PracticeStatus,
  type LearnVisitFlags,
} from "@/lib/onboarding/guide";

/**
 * First-Cycle Guide provider + hook.
 *
 * One place fetches /api/notifications and holds the onboarding counts; every
 * surface (sidebar beacon, Generate/Publish dots, nudges, celebration, dashboard
 * checklist) derives from the same counts + local flags. This avoids the old
 * pattern where each component re-fetched and re-implemented the "next step"
 * logic and they drifted out of sync.
 *
 * Refresh triggers are deliberate: milestone actions dispatch "onboarding-refresh"
 * (import done, generated, published), cross-tab flag writes fire "storage", and
 * returning to a stale tab re-fetches. Route changes do NOT refetch — the counts
 * only move on real actions, so navigation stays cheap.
 */

const FLAG_KEYS = {
  staffReviewed: "fcg:staffReviewed",
  celebrated: "fcg:celebrated",
  dismissed: "fcg:dismissed",
} as const;

// What the manager said with a button in the S6 practice loop: moved on from an
// example that is still open, or done with the census or the audit trail.
const LEARN_VISIT_KEYS = {
  callouts: "fcg:learn:callouts",
  openShifts: "fcg:learn:open-shifts",
  swaps: "fcg:learn:swaps",
  census: "fcg:learn:census",
  audit: "fcg:learn:audit",
} as const;

// Legacy dashboard/learn flags cleared on reset so a re-import truly starts over.
// The fcg:learn:* practice visit flags are cleared explicitly on reset too.
const LEGACY_KEYS = [
  "gettingStartedDismissed",
  "learnDailyOpsDismissed",
  "learnVisited",
];

const CACHE_STALE_MS = 10_000;

function readFlags(): GuideFlags {
  if (typeof window === "undefined") {
    return { staffReviewed: false, celebrated: false, dismissed: false };
  }
  return {
    staffReviewed: localStorage.getItem(FLAG_KEYS.staffReviewed) === "true",
    celebrated: localStorage.getItem(FLAG_KEYS.celebrated) === "true",
    dismissed: localStorage.getItem(FLAG_KEYS.dismissed) === "true",
  };
}

function readVisits(): LearnVisitFlags {
  if (typeof window === "undefined") {
    return { callouts: false, openShifts: false, census: false, audit: false };
  }
  return {
    callouts: localStorage.getItem(LEARN_VISIT_KEYS.callouts) === "true",
    openShifts: localStorage.getItem(LEARN_VISIT_KEYS.openShifts) === "true",
    swaps: localStorage.getItem(LEARN_VISIT_KEYS.swaps) === "true",
    census: localStorage.getItem(LEARN_VISIT_KEYS.census) === "true",
    audit: localStorage.getItem(LEARN_VISIT_KEYS.audit) === "true",
  };
}

interface OnboardingContextValue {
  guide: Guide | null;
  counts: OnboardingCounts | null;
  flags: GuideFlags;
  practice: PracticeStatus | null;
  visits: LearnVisitFlags;
  markStaffReviewed: () => void;
  markCelebrated: () => void;
  dismiss: () => void;
  refresh: () => void;
  /** Seed the practice chain then refresh. Returns the API error message on 4xx (e.g. 422). */
  startPractice: () => Promise<string | null>;
  /** Tear down the practice chain then refresh. Returns what could not be put back,
   *  a sentence each; null when nothing was removed (`practiceRemovedMessage`). */
  removePractice: () => Promise<string[] | null>;
  /** The manager is done with a learn step, or moves on from it: the buttons of the
   *  banner. Writes fcg:learn:<key> and updates state. */
  markLearnStep: (key: keyof LearnVisitFlags) => void;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function OnboardingProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [counts, setCounts] = useState<OnboardingCounts | null>(null);
  const [practice, setPractice] = useState<PracticeStatus | null>(null);
  const [flags, setFlags] = useState<GuideFlags>(() => ({
    staffReviewed: false,
    celebrated: false,
    dismissed: false,
  }));
  const [visits, setVisits] = useState<LearnVisitFlags>(() => ({
    callouts: false,
    openShifts: false,
    census: false,
    audit: false,
  }));
  const lastFetchRef = useRef(0);

  // The nurse portal (/my*) is a separate, non-manager surface. Its endpoints
  // (/api/notifications, /api/practice-examples) are manager-only — a nurse
  // session 403s them at the middleware. Gate all onboarding fetching to
  // non-/my paths so the provider never spams manager endpoints (on mount,
  // route change, or tab-refocus) while a nurse is using their portal. The ref
  // keeps refresh() dependency-free while still seeing the live path; it is
  // written in an effect (never during render).
  const isNursePortalRef = useRef(false);
  useEffect(() => {
    isNursePortalRef.current =
      pathname === "/my" || pathname.startsWith("/my/");
  }, [pathname]);

  const refresh = useCallback(() => {
    if (isNursePortalRef.current) return;
    lastFetchRef.current = Date.now();
    fetch("/api/notifications")
      .then((r) => r.json())
      .then((j) => setCounts(j.onboarding ?? null))
      .catch(() => {
        /* fail closed — leave counts as-is so guide stays null until we succeed */
      });
    // Practice status rides the same refresh triggers as the counts.
    fetch("/api/practice-examples")
      .then((r) => r.json())
      .then((j) => setPractice(j ?? null))
      .catch(() => {
        /* fail closed — leave practice as-is */
      });
  }, []);

  // Initial fetch + hydrate flags from localStorage (client-only).
  useEffect(() => {
    setFlags(readFlags());
    setVisits(readVisits());
    refresh();
  }, [refresh]);

  // Milestone actions dispatch this after import/generate/publish.
  useEffect(() => {
    const onRefresh = () => refresh();
    window.addEventListener("onboarding-refresh", onRefresh);
    return () => window.removeEventListener("onboarding-refresh", onRefresh);
  }, [refresh]);

  // Cross-tab flag changes: re-derive (no network needed). fcg:learn:* keys feed
  // the visit flags; the other fcg:* keys feed the stage flags.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith("fcg:learn:")) {
        setVisits(readVisits());
      } else if (e.key && e.key.startsWith("fcg:")) {
        setFlags(readFlags());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Returning to a stale tab refetches; a fresh tab does not thrash the API.
  useEffect(() => {
    const onVisibility = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchRef.current > CACHE_STALE_MS
      ) {
        refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [refresh]);

  // Full reset: setup page dispatches this on a successful import so a re-import
  // starts the first cycle over. Clears the new namespace + legacy keys.
  useEffect(() => {
    const onReset = () => {
      // Blank the counts FIRST (synchronously) so the derived guide goes null
      // this render — no surface (especially the celebration modal) can act on
      // pre-reset counts while we clear flags and refetch.
      setCounts(null);
      setPractice(null);
      Object.values(FLAG_KEYS).forEach((k) => localStorage.removeItem(k));
      Object.values(LEARN_VISIT_KEYS).forEach((k) =>
        localStorage.removeItem(k),
      );
      LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
      setFlags(readFlags());
      setVisits(readVisits());
      refresh();
    };
    window.addEventListener("onboarding-reset", onReset);
    return () => window.removeEventListener("onboarding-reset", onReset);
  }, [refresh]);

  // Same-tab localStorage writes don't fire "storage", so flag mutators update
  // React state immediately (and persist).
  const writeFlag = useCallback((key: keyof typeof FLAG_KEYS) => {
    localStorage.setItem(FLAG_KEYS[key], "true");
    setFlags((prev) => ({ ...prev, [key]: true }));
  }, []);

  const markStaffReviewed = useCallback(
    () => writeFlag("staffReviewed"),
    [writeFlag],
  );
  const markCelebrated = useCallback(
    () => writeFlag("celebrated"),
    [writeFlag],
  );
  const dismiss = useCallback(() => writeFlag("dismissed"), [writeFlag]);

  /** No step is behind the manager: a run starts, or is over. */
  const clearVisits = useCallback(() => {
    Object.values(LEARN_VISIT_KEYS).forEach((k) => localStorage.removeItem(k));
    setVisits(readVisits());
  }, []);

  // Seed the practice chain. Returns null on success, or the API error message
  // (e.g. the 422 "publish a schedule first" copy) so the Learn card can show it.
  const startPractice = useCallback(async (): Promise<string | null> => {
    try {
      const res = await fetch("/api/practice-examples", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return data.error ?? "Could not start practice mode.";
      }
      clearVisits();
      refresh();
      return null;
    } catch {
      return "Could not start practice mode.";
    }
  }, [clearVisits, refresh]);

  // Tear down the practice chain and clear the local visit flags so a future
  // practice run starts clean.
  const removePractice = useCallback(async (): Promise<string[] | null> => {
    let kept: string[];
    try {
      const res = await fetch("/api/practice-examples", { method: "DELETE" });
      if (!res.ok) return null;
      kept = (await res.json()).kept ?? [];
    } catch {
      return null;
    }
    clearVisits();
    refresh();
    return kept;
  }, [clearVisits, refresh]);

  // The only way a flag is set: a step is never done because its page was opened.
  // Same-tab writes don't fire "storage", so the state is updated directly.
  const markLearnStep = useCallback((key: keyof LearnVisitFlags) => {
    localStorage.setItem(LEARN_VISIT_KEYS[key], "true");
    setVisits(readVisits());
  }, []);

  // Route changes don't refetch on their own, but stale counts strand a surface
  // on a milestone that already advanced. On each pathname change, refetch when
  // the last fetch is older than the staleness window.
  useEffect(() => {
    if (Date.now() - lastFetchRef.current > CACHE_STALE_MS) {
      refresh();
    }
  }, [pathname, refresh]);

  // guide is null while counts are still loading — surfaces fail closed. The
  // S6 beacon reads practice + visits to point at the next incomplete step.
  const guide = useMemo(
    () => (counts ? deriveGuide(counts, flags, practice, visits) : null),
    [counts, flags, practice, visits],
  );

  const value = useMemo<OnboardingContextValue>(
    () => ({
      guide,
      counts,
      flags,
      practice,
      visits,
      markStaffReviewed,
      markCelebrated,
      dismiss,
      refresh,
      startPractice,
      removePractice,
      markLearnStep,
    }),
    [
      guide,
      counts,
      flags,
      practice,
      visits,
      markStaffReviewed,
      markCelebrated,
      dismiss,
      refresh,
      startPractice,
      removePractice,
      markLearnStep,
    ],
  );

  return (
    <OnboardingContext.Provider value={value}>
      {children}
    </OnboardingContext.Provider>
  );
}

export function useOnboarding(): OnboardingContextValue {
  const ctx = useContext(OnboardingContext);
  if (!ctx) {
    throw new Error("useOnboarding must be used within an OnboardingProvider");
  }
  return ctx;
}
