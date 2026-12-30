"use client";

import { formatDateRange } from "@/lib/date/display";
import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GuideNudge } from "@/components/ui/guide-nudge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SkeletonCard } from "@/components/ui/skeleton";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";
import { earliestPeriodEnd, periodEndError } from "@/lib/date/period";
import { hospitalToday } from "@/lib/date/hospital-time";
import { exampleScheduleName } from "@/lib/schedules/example-name";

interface Schedule {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  unit: string;
  status: string;
  createdAt: string;
  /** Somebody works on it: it is generated, or filled by hand. */
  hasAssignments: boolean;
  /** Why this schedule does not count for cover or history; null when it does. */
  notCounted: string | null;
}

interface Unit {
  id: string;
  name: string;
  staffCount: number;
}

// The Unit picker's first choice when the hospital has more than one unit.
const ALL_UNITS = "__all_units__";

// What "All units" did: how many schedules were created, which units were
// skipped because they already had a schedule for these exact dates, and any
// overlap warnings.
interface GroupResult {
  createdCount: number;
  skipped: { unit: string; existingScheduleId: string; existingName: string }[];
  warnings: string[];
}

export default function SchedulePage() {
  const router = useRouter();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the new schedule overlaps another of the same unit: the dialog
  // stays open to show the warning before the manager goes on to the schedule.
  const [created, setCreated] = useState<{
    id: string;
    warning: string;
  } | null>(null);
  // Set after "All units" created schedules: the dialog stays open to say what
  // was created and skipped; the list refreshes when it is closed.
  const [groupResult, setGroupResult] = useState<GroupResult | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedUnit, setSelectedUnit] = useState("");

  const fetchSchedules = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [schedulesData, unitsData] = await Promise.all([
        fetchJson<Schedule[]>("/api/schedules"),
        fetchJson<Unit[]>("/api/units"),
      ]);
      setSchedules(schedulesData);
      setUnits(unitsData);
    } catch {
      setLoadError(
        "Couldn't load schedules. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSchedules();
  }, [fetchSchedules]);

  function openDialog() {
    setName("");
    setStartDate("");
    setEndDate("");
    // Default to unit from most recent non-archived schedule; with no schedules
    // yet, prefer the unit with the most active staff (alphabetical order made
    // ER — 0 staff — the default on a fresh import, guaranteeing a dead end).
    const lastUnit = schedules
      .filter((s) => s.status !== "archived")
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0]?.unit;
    const busiestUnit = units
      .slice()
      .sort((a, b) => b.staffCount - a.staffCount)[0]?.name;
    setSelectedUnit(lastUnit ?? busiestUnit ?? units[0]?.name ?? "");
    setError(null);
    setCreated(null);
    setGroupResult(null);
    setDialogOpen(true);
  }

  async function handleCreate() {
    if (!name.trim() || !startDate || !endDate || !selectedUnit) {
      setError("All fields are required.");
      return;
    }
    const dateError = periodEndError(startDate, endDate);
    if (dateError) {
      setError(dateError);
      return;
    }

    setCreating(true);
    setError(null);

    const allUnits = selectedUnit === ALL_UNITS;
    const res = await fetch("/api/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        startDate,
        endDate,
        ...(allUnits ? { allUnits: true } : { unit: selectedUnit }),
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(
        errorTextFrom(body, "Failed to create schedule. Please try again."),
      );
      setCreating(false);
      return;
    }

    const createdSchedule = await res.json();
    setCreating(false);
    // New schedule period created — refresh the onboarding counts before navigating.
    window.dispatchEvent(new Event("onboarding-refresh"));
    if (allUnits) {
      setGroupResult({
        createdCount: createdSchedule.schedules.length,
        skipped: createdSchedule.skipped ?? [],
        warnings: createdSchedule.warnings ?? [],
      });
      return;
    }
    if (typeof createdSchedule.warning === "string") {
      setCreated({ id: createdSchedule.id, warning: createdSchedule.warning });
      return;
    }
    setDialogOpen(false);
    router.push(`/schedule/${createdSchedule.id}`);
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <SkeletonCard />
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3 py-12">
        <p className="text-sm text-destructive">{loadError}</p>
        <Button variant="outline" size="sm" onClick={fetchSchedules}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Schedule</h1>
          <p className="mt-1 text-muted-foreground">
            {schedules.length} schedule period
            {schedules.length !== 1 ? "s" : ""}
          </p>
        </div>
        <Button onClick={openDialog}>New Schedule</Button>
      </div>

      <GuideNudge drafts={schedules.filter((s) => s.status === "draft")} />

      {schedules.length === 0 ? (
        <div className="rounded-lg border-2 border-dashed border-muted p-16 text-center">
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
              <path d="M8 2v4" />
              <path d="M16 2v4" />
              <rect width="18" height="18" x="3" y="4" rx="2" />
              <path d="M3 10h18" />
            </svg>
          </div>
          <p className="text-lg font-medium">No schedule periods yet</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Get started by creating your first schedule period
          </p>
          <Button onClick={openDialog} className="mt-4">
            New Schedule
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {schedules.map((s, index) => (
            <Link key={s.id} href={`/schedule/${s.id}`}>
              <Card
                className="cursor-pointer transition-all hover:bg-accent hover:shadow-lg hover:-translate-y-0.5 animate-fade-in"
                style={{ animationDelay: `${index * 0.1}s` }}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{s.name}</CardTitle>
                    <Badge
                      variant={
                        s.status === "published"
                          ? "default"
                          : s.status === "draft"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      {s.status}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    {formatDateRange(s.startDate, s.endDate)}
                  </p>
                  <p className="text-sm text-muted-foreground">{s.unit}</p>
                  {s.notCounted && (
                    <p className="mt-2 text-xs text-yellow-700 dark:text-yellow-500">
                      {s.notCounted}
                    </p>
                  )}
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setError(null);
            // Closing after "All units" shows the new schedules in the list.
            if (groupResult) {
              setGroupResult(null);
              fetchSchedules();
              return;
            }
            // Closing after a created-with-warning schedule still lists it.
            if (created) {
              const id = created.id;
              setCreated(null);
              router.push(`/schedule/${id}`);
            }
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Schedule Period</DialogTitle>
          </DialogHeader>

          {groupResult ? (
            <div role="status" className="space-y-2 py-2 text-sm">
              <p className="font-medium text-foreground">
                {groupResult.createdCount === 1
                  ? "1 schedule was created."
                  : `${groupResult.createdCount} schedules were created.`}
              </p>
              {groupResult.skipped.length > 0 && (
                <p className="text-yellow-700 dark:text-yellow-500">
                  Skipped, because they already have a schedule for these dates:{" "}
                  {groupResult.skipped
                    .map((k) => `${k.unit} (${k.existingName})`)
                    .join(", ")}
                  .
                </p>
              )}
              {groupResult.warnings.map((w) => (
                <p key={w} className="text-yellow-700 dark:text-yellow-500">
                  {w}
                </p>
              ))}
            </div>
          ) : created ? (
            <div
              role="status"
              className="space-y-2 py-2 text-sm text-yellow-700 dark:text-yellow-500"
            >
              <p className="font-medium text-foreground">
                The schedule was created.
              </p>
              <p>{created.warning}</p>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="space-y-1">
                <Label htmlFor="sched-name">Schedule Name</Label>
                <Input
                  id="sched-name"
                  placeholder={`e.g. ${exampleScheduleName(
                    selectedUnit === ALL_UNITS ? null : selectedUnit || null,
                    startDate,
                    endDate,
                    hospitalToday(),
                  )}`}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="sched-start">Start Date</Label>
                  <Input
                    id="sched-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      const newStart = e.target.value;
                      setStartDate(newStart);
                      // An end date that is no longer after the new start
                      // would be invalid: make the manager pick it again.
                      if (periodEndError(newStart, endDate)) setEndDate("");
                      setError(null);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sched-end">End Date</Label>
                  <Input
                    id="sched-end"
                    type="date"
                    value={endDate}
                    min={earliestPeriodEnd(startDate)}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setError(null);
                    }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label>Unit</Label>
                <Select
                  value={selectedUnit}
                  onValueChange={(v) => {
                    setSelectedUnit(v);
                    setError(null);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a unit" />
                  </SelectTrigger>
                  <SelectContent>
                    {units.length > 1 && (
                      <SelectItem value={ALL_UNITS}>All units</SelectItem>
                    )}
                    {units.map((u) => (
                      <SelectItem key={u.id} value={u.name}>
                        <span className="flex items-center justify-between gap-4 w-full">
                          <span>{u.name}</span>
                          <span
                            className={`text-xs ${u.staffCount === 0 ? "text-destructive" : "text-muted-foreground"}`}
                          >
                            {u.staffCount} staff
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedUnit === ALL_UNITS && (
                  <p className="text-xs text-muted-foreground">
                    Creates one schedule for each unit:{" "}
                    {units.map((u) => u.name).join(", ")}.
                  </p>
                )}
                {units.length === 0 && (
                  <p className="text-xs text-destructive">
                    No units found. Import your data first via the Setup page.
                  </p>
                )}
                {(() => {
                  const selected = units.find((u) => u.name === selectedUnit);
                  if (!selected) return null;
                  if (selected.staffCount === 0) {
                    return (
                      <p className="text-xs text-destructive">
                        No active staff are assigned to {selected.name}. A
                        schedule cannot be generated without staff. Go to{" "}
                        <a href="/setup" className="underline">
                          Import / Export
                        </a>{" "}
                        to load your roster first.
                      </p>
                    );
                  }
                  if (selected.staffCount < 5) {
                    return (
                      <p className="text-xs text-yellow-600">
                        Only {selected.staffCount} staff assigned to{" "}
                        {selected.name}. The generated schedule may be
                        significantly understaffed.
                      </p>
                    );
                  }
                  return null;
                })()}
              </div>

              {error ? (
                <p className="text-sm text-destructive">{error}</p>
              ) : (
                periodEndError(startDate, endDate) && (
                  <p className="text-sm text-destructive">
                    {periodEndError(startDate, endDate)}
                  </p>
                )
              )}
            </div>
          )}

          <DialogFooter>
            {groupResult ? (
              <Button
                onClick={() => {
                  setGroupResult(null);
                  setDialogOpen(false);
                  fetchSchedules();
                }}
              >
                Done
              </Button>
            ) : created ? (
              <Button
                onClick={() => {
                  const id = created.id;
                  setCreated(null);
                  setDialogOpen(false);
                  router.push(`/schedule/${id}`);
                }}
              >
                Open schedule
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={handleCreate}
                  disabled={
                    creating ||
                    periodEndError(startDate, endDate) !== null ||
                    units.length === 0 ||
                    (units.find((u) => u.name === selectedUnit)?.staffCount ??
                      1) === 0
                  }
                >
                  {creating ? "Creating…" : "Create Schedule"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
