"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { CalendarCheck } from "lucide-react";
import { useSession } from "@/lib/auth/use-session";
import { useToast } from "@/components/ui/toast";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { SignedOutCard } from "@/components/nurse/signed-out-card";
import { PresetChips } from "@/components/prn-availability/preset-chips";
import { LoadFailedNote } from "@/components/prn-availability/load-failed-note";
import { SaveRefusedNote } from "@/components/prn-availability/save-refused-note";
import {
  loadAvailabilityRows,
  maySaveAvailability,
  type AvailabilityLoad,
} from "@/lib/prn-availability-load";
import {
  serializeAvailableDates,
  toIsoDate,
  withDatesSelected,
} from "@/lib/prn-availability";

interface PRNAvailability {
  id: string;
  staffId: string;
  availableDates: string[];
  notes: string | null;
  submittedAt: string | null;
}

// Availability window: today through +90 days, matching the manager dialog.
function availabilityBounds(): { from: Date; to: Date } {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + 90);
  return { from, to };
}

export default function MyAvailabilityPage() {
  const { user, loading: sessionLoading } = useSession();
  const { addToast } = useToast();

  const [existing, setExisting] = useState<PRNAvailability | null>(null);
  const [selected, setSelected] = useState<Date[]>([]);
  const [load, setLoad] = useState<AvailabilityLoad>("loading");
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [daysPutBack, setDaysPutBack] = useState(false);

  const staffId = user?.staffId ?? null;
  const { from, to } = useMemo(availabilityBounds, []);

  const fetchAvailability = useCallback(async () => {
    if (!staffId) return;
    setLoad("loading");
    try {
      // The server scopes a nurse to their own rows via x-staff-id; the
      // staffId param is a harmless hint (ignored for nurse callers).
      const rows = await loadAvailabilityRows<PRNAvailability>(staffId);
      const mine = rows.find((r) => r.staffId === staffId) ?? null;
      setExisting(mine);
      setSelected(
        (mine?.availableDates ?? []).map((d) => new Date(d + "T00:00:00")),
      );
      setLoad("loaded");
    } catch {
      setLoad("failed");
    }
  }, [staffId]);

  useEffect(() => {
    if (staffId) fetchAvailability();
  }, [staffId, fetchAvailability]);

  const selectedIso = useMemo(
    () => serializeAvailableDates(selected.map(toIsoDate)),
    [selected],
  );

  const canSave = maySaveAvailability({ load, staffId, submitting });

  async function save() {
    if (!canSave) return;
    setSubmitting(true);
    setRefused(null);
    setDaysPutBack(false);
    try {
      const res = await fetch("/api/prn-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // Server stamps staffId from the session for nurse callers; sending it
          // keeps the manager/off-auth path working too. scheduleId is defaulted
          // server-side to the shared PRN template anchor.
          staffId,
          availableDates: selectedIso,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setRefused(err.error ?? "Please try again.");
        // Days with a shift cannot be removed: mark them again and keep the
        // other choices, so the next save goes through.
        if (Array.isArray(err.scheduledDates)) {
          setSelected((days) => withDatesSelected(days, err.scheduledDates));
          setDaysPutBack(true);
        }
        return;
      }
      addToast({
        title: "Availability saved",
        description: `${selectedIso.length} day${selectedIso.length === 1 ? "" : "s"} marked available.`,
        variant: "success",
      });
      await fetchAvailability();
    } catch {
      setRefused("Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-10 animate-pulse rounded-lg bg-muted" />
        <div className="h-72 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  if (!user) return <SignedOutCard />;

  // Guard: only per_diem nurses have availability to submit. Full-time nurses
  // never see the tab, but a direct visit lands here — explain rather than 404.
  if (user.employmentType !== "per_diem") {
    return (
      <Card>
        <CardContent className="p-6 text-center text-sm text-muted-foreground">
          Availability is only for per diem (PRN) staff. Your schedule is
          managed directly by your manager.
        </CardContent>
      </Card>
    );
  }

  const nextDates = existing?.availableDates?.slice(0, 5) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1
          className="text-xl font-semibold"
          style={{ fontFamily: "var(--font-fraunces)" }}
        >
          My availability
        </h1>
        <CalendarCheck className="size-5 text-muted-foreground" />
      </div>

      {load === "failed" ? (
        <LoadFailedNote onRetry={fetchAvailability} />
      ) : load === "loading" ? (
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
      ) : existing && existing.availableDates.length > 0 ? (
        <Card>
          <CardContent className="space-y-2 p-4">
            <div className="flex items-center gap-2">
              <Badge variant="secondary">
                {existing.availableDates.length} day
                {existing.availableDates.length === 1 ? "" : "s"} marked
              </Badge>
              {existing.submittedAt && (
                <span className="text-xs text-muted-foreground">
                  Updated{" "}
                  {format(new Date(existing.submittedAt), "MMM d, yyyy")}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {nextDates.map((d) => (
                <Badge key={d} variant="outline" className="text-xs">
                  {format(new Date(d + "T00:00:00"), "EEE MMM d")}
                </Badge>
              ))}
              {existing.availableDates.length > nextDates.length && (
                <span className="text-xs text-muted-foreground">
                  +{existing.availableDates.length - nextDates.length} more
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            You haven&apos;t marked any days yet. Tap the days you can work
            below, then save.
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-col items-center gap-4 p-4">
          {load === "loaded" && (
            <>
              <PresetChips
                selected={selected}
                onChange={setSelected}
                from={from}
                to={to}
              />
              <Calendar
                mode="multiple"
                selected={selected}
                onSelect={(days) => setSelected(days ?? [])}
                disabled={{ before: from, after: to }}
                startMonth={from}
                endMonth={to}
                className="w-full"
              />
            </>
          )}
          <p className="w-full rounded-md bg-accent/60 p-2 text-xs text-muted-foreground">
            Your manager can only schedule you on days you mark available.
          </p>
          <SaveRefusedNote message={refused} daysPutBack={daysPutBack} />
          <Button onClick={save} disabled={!canSave} className="w-full">
            {submitting
              ? "Saving…"
              : load === "loaded"
                ? `Save availability (${selectedIso.length} day${selectedIso.length === 1 ? "" : "s"})`
                : "Save availability"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
