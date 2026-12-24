"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { roleLabel } from "@/lib/staffing/labels";
import {
  format,
  startOfMonth,
  endOfMonth,
  addMonths,
  subMonths,
} from "date-fns";
import { Repeat } from "lucide-react";
import { useSession } from "@/lib/auth/use-session";
import { SHIFT_GONE } from "@/lib/swap/shift-gone";
import { SWAP_DAYS_AHEAD } from "@/lib/swap/window-words";
import {
  askedToAgree,
  canWithdraw,
  denialText,
  enteredByManager,
  sidesStillToAgree,
  swapStanding,
} from "@/lib/swap/swap-agreement";
import { WithdrawRequest } from "@/components/swaps/withdraw-request";
import { fetchJson } from "@/lib/fetch-json";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { useToast } from "@/components/ui/toast";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SignedOutCard } from "@/components/nurse/signed-out-card";
import {
  upcomingShifts,
  type NurseDay,
  type NurseShift,
} from "@/lib/nurse/schedule-helpers";

// Enriched swap shape returned by GET /api/swap-requests (raw row + joins).
interface SwapRequest {
  id: string;
  requestingStaffId: string;
  targetStaffId: string | null;
  targetAssignmentId: string | null;
  status: "pending" | "approved" | "denied" | "cancelled";
  notes: string | null;
  validationNotes: string | null;
  denialReason: string | null;
  requestor: { firstName: string; lastName: string } | null;
  target: { firstName: string; lastName: string } | null;
  requestorShiftDate: string | null;
  targetShiftDate: string | null;
  requestorShiftType: string | null;
  targetShiftType: string | null;
  requestorShiftInDraft: boolean;
  targetShiftInDraft: boolean;
  /** Why it can no longer go ahead; null while it can. */
  stopped: string | null;
}

// Colleague + their upcoming shifts, from GET /api/my/swap-options.
interface SwapOptionAssignment {
  assignmentId: string;
  date: string;
  shiftType: string;
  startTime: string;
  endTime: string;
}
interface SwapOptionColleague {
  staffId: string;
  name: string;
  role: string;
  assignments: SwapOptionAssignment[];
}

// Sentinel value for the "Anyone" (open swap) choice in the "Swap with" select.
const ANYONE = "__anyone__";

function fullName(p: { firstName: string; lastName: string } | null): string {
  return p ? `${p.firstName} ${p.lastName}` : "A colleague";
}

function shiftTypeLabel(t: string): string {
  return t === "night" ? "Night" : t === "day" ? "Day" : "Eve";
}

function fmtDate(d: string | null): string {
  return d ? format(new Date(d + "T00:00:00"), "EEE, MMM d") : SHIFT_GONE;
}

const SHIFT_TYPES: Record<string, string> = {
  day: "Day",
  evening: "Evening",
  night: "Night",
  on_call: "On call",
};

/** "Mon, Jan 11 · Night", and whether her calendar does not show it yet. */
function fmtShift(
  date: string | null,
  type: string | null,
  inDraft: boolean,
): string {
  const day =
    date && type
      ? `${fmtDate(date)} · ${SHIFT_TYPES[type] ?? type}`
      : fmtDate(date);
  return inDraft ? `${day} (draft, not yet posted)` : day;
}
const requestorShift = (s: SwapRequest) =>
  fmtShift(s.requestorShiftDate, s.requestorShiftType, s.requestorShiftInDraft);
const targetShift = (s: SwapRequest) =>
  fmtShift(s.targetShiftDate, s.targetShiftType, s.targetShiftInDraft);

/** Label + style for where a swap stands, as this nurse reads it. */
function myRequestStatus(
  s: SwapRequest,
  staffId: string | null,
): { label: string; className: string } {
  const { standing, text: label } = swapStanding(s, "nurse", staffId);
  if (standing === "stopped")
    return { label, className: "bg-muted text-muted-foreground" };
  if (s.status === "approved")
    return {
      label,
      className:
        "bg-green-100 text-green-800 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-700",
    };
  if (s.status === "denied" || s.status === "cancelled")
    return {
      label,
      className:
        "bg-red-100 text-red-800 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700",
    };
  // pending: the manager's turn, or a nurse's
  if (standing === "ready")
    return {
      label,
      className:
        "bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700",
    };
  return {
    label,
    className:
      "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700",
  };
}

/** Who wants which shift, in a request this nurse is asked to agree to. */
function SwapToAnswer({
  swap,
  staffId,
}: {
  swap: SwapRequest;
  staffId: string | null;
}) {
  // The manager can enter one with her as the first nurse.
  const isFirst = swap.requestingStaffId === staffId;
  const byManager = isFirst || enteredByManager(swap);
  const shifts = [requestorShift(swap), targetShift(swap)];
  if (isFirst) shifts.reverse();
  return (
    <>
      <div className="text-sm">
        {byManager && "Your manager entered a swap with "}
        <span className="font-medium">
          {fullName(isFirst ? swap.target : swap.requestor)}
        </span>
        {byManager ? "." : " wants to swap."}
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        {["Their shift", "Your shift"].map((label, i) => (
          <div key={label} className="rounded-md bg-muted/60 p-2">
            <div className="text-[11px] text-muted-foreground">{label}</div>
            <div className="font-medium">{shifts[i]}</div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function SwapsPage() {
  const { user, loading: sessionLoading } = useSession();
  const { addToast } = useToast();

  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [myShifts, setMyShifts] = useState<NurseShift[]>([]);
  const [open, setOpen] = useState(false);
  const [chosenAssignment, setChosenAssignment] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  // Directed-swap dialog state (step 2 + step 3).
  const [colleagues, setColleagues] = useState<SwapOptionColleague[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsFailed, setOptionsFailed] = useState(false);
  // "" until a shift is picked; then ANYONE (open) or a colleague's staffId.
  const [swapWith, setSwapWith] = useState<string>(ANYONE);
  const [chosenTargetAssignment, setChosenTargetAssignment] = useState("");

  const staffId = user?.staffId ?? null;
  const todayStr = format(new Date(), "yyyy-MM-dd");

  const fetchSwaps = useCallback(async () => {
    if (!staffId) return;
    setLoading(true);
    try {
      // Server scopes a nurse to swaps they are a party to; the param is a hint.
      const res = await fetch(`/api/swap-requests?staffId=${staffId}`);
      const data = await res.json();
      setSwaps(Array.isArray(data) ? data : []);
    } catch {
      setSwaps([]);
    }
    setLoading(false);
  }, [staffId]);

  // Load my own upcoming published assignments to offer in the "Ask for a swap"
  // dialog (a 2-month forward window is plenty for a swap request).
  const readMyShifts = useCallback(async (): Promise<NurseShift[]> => {
    const rangeStart = format(
      startOfMonth(subMonths(new Date(), 0)),
      "yyyy-MM-dd",
    );
    const rangeEnd = format(endOfMonth(addMonths(new Date(), 2)), "yyyy-MM-dd");
    const { days } = await fetchJson<{ days?: NurseDay[] }>(
      `/api/staff/${staffId}/schedule?startDate=${rangeStart}&endDate=${rangeEnd}`,
    );
    return upcomingShifts(days ?? [], todayStr).filter((s) => s.canSwap);
  }, [staffId, todayStr]);

  const fetchMyShifts = useCallback(async () => {
    if (!staffId) return;
    try {
      setMyShifts(await readMyShifts());
    } catch {
      setMyShifts([]);
    }
  }, [staffId, readMyShifts]);

  useAutoRefresh({
    load: () =>
      Promise.all([
        fetchJson<SwapRequest[]>(`/api/swap-requests?staffId=${staffId}`),
        readMyShifts(),
      ]),
    apply: ([requests, shifts]) => {
      setSwaps(requests);
      setMyShifts(shifts);
    },
    busy: !staffId || loading || submitting || actingId !== null,
  });

  useEffect(() => {
    if (staffId) {
      fetchSwaps();
      fetchMyShifts();
    }
  }, [staffId, fetchSwaps, fetchMyShifts]);

  // When the nurse picks one of their shifts, load same-role colleagues (and
  // their upcoming shifts) so they can optionally direct the swap at a person.
  useEffect(() => {
    if (!chosenAssignment) {
      setColleagues([]);
      return;
    }
    let cancelled = false;
    setOptionsLoading(true);
    setOptionsFailed(false);
    (async () => {
      try {
        const res = await fetch(
          `/api/my/swap-options?assignmentId=${chosenAssignment}`,
        );
        const data = await res.json();
        if (cancelled) return;
        setColleagues(Array.isArray(data) ? data : []);
        setOptionsFailed(!Array.isArray(data));
      } catch {
        if (cancelled) return;
        setColleagues([]);
        setOptionsFailed(true);
      } finally {
        if (!cancelled) setOptionsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chosenAssignment]);

  const selectedColleague = useMemo(
    () => colleagues.find((c) => c.staffId === swapWith) ?? null,
    [colleagues, swapWith],
  );

  // Waiting requests that ask for her agreement: not answered, and agreed. One
  // that can no longer go ahead asks nothing of her; if it is her own request
  // she can still withdraw it.
  const { needsResponse, agreed, stopped } = useMemo(() => {
    const stopped = swaps.filter(
      (s) => s.stopped && s.requestingStaffId !== staffId,
    );
    const asked = swaps.flatMap((s) => {
      const mine =
        staffId && s.status === "pending" && !s.stopped
          ? askedToAgree(s, staffId)
          : null;
      return mine ? [{ swap: s, agreed: mine.agreed }] : [];
    });
    return {
      needsResponse: asked.filter((a) => !a.agreed).map((a) => a.swap),
      agreed: asked.filter((a) => a.agreed).map((a) => a.swap),
      stopped,
    };
  }, [swaps, staffId]);
  const myRequests = useMemo(
    () =>
      swaps.filter(
        (s) =>
          s.requestingStaffId === staffId &&
          !needsResponse.includes(s) &&
          !agreed.includes(s),
      ),
    [swaps, staffId, needsResponse, agreed],
  );

  async function respond(
    swapId: string,
    action: "accept" | "decline" | "withdraw",
  ) {
    setActingId(swapId);
    try {
      const res = await fetch(`/api/swap-requests/${swapId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        addToast({
          title: "Could not update swap",
          description: data.error ?? "Please try again.",
          variant: "error",
        });
        // Somebody may have decided it meanwhile: show where it stands now.
        await fetchSwaps();
        return;
      }
      const saved: SwapRequest | null = await res.json().catch(() => null);
      addToast(
        action === "accept"
          ? {
              title: "Swap accepted",
              description:
                saved && sidesStillToAgree(saved).length > 0
                  ? "Your manager can approve it once your colleague agrees too."
                  : "Sent to your manager for final approval.",
              variant: "success",
            }
          : {
              title:
                action === "withdraw" ? "Request withdrawn" : "Swap declined",
              variant: "default",
            },
      );
      await fetchSwaps();
    } catch {
      addToast({
        title: "Could not update swap",
        description: "Please try again.",
        variant: "error",
      });
    } finally {
      setWithdrawingId(null);
      setActingId(null);
    }
  }

  function resetDialog() {
    setChosenAssignment("");
    setNote("");
    setSwapWith(ANYONE);
    setChosenTargetAssignment("");
    setColleagues([]);
  }

  const directed = swapWith !== ANYONE;
  const canSubmit =
    !!chosenAssignment &&
    !submitting &&
    (!directed || !!chosenTargetAssignment);

  async function submitSwap() {
    if (!chosenAssignment || !staffId) return;
    if (directed && !chosenTargetAssignment) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/swap-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // Server stamps requestingStaffId from the session; the nurse cannot
          // spoof the requesting side. Target fields are legitimate input.
          requestingAssignmentId: chosenAssignment,
          targetStaffId: directed ? swapWith : null,
          targetAssignmentId: directed ? chosenTargetAssignment : null,
          notes: note.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        addToast({
          title: "Could not request swap",
          description: data.error ?? "Please try again.",
          variant: "error",
        });
        return;
      }
      addToast({
        title: "Swap requested",
        description: directed
          ? `${selectedColleague?.name ?? "Your colleague"} will be asked to accept.`
          : "Your manager will find a match.",
        variant: "success",
      });
      setOpen(false);
      resetDialog();
      await fetchSwaps();
    } catch {
      addToast({
        title: "Could not request swap",
        description: "Please try again.",
        variant: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-10 animate-pulse rounded-lg bg-muted" />
        <div className="h-40 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  if (!user) return <SignedOutCard />;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1
          className="text-xl font-semibold"
          style={{ fontFamily: "var(--font-fraunces)" }}
        >
          Shift swaps
        </h1>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Repeat className="size-4" />
          Ask for a swap
        </Button>
      </div>

      {loading ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" />
      ) : (
        <>
          {/* Needs your response */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-muted-foreground">
              Needs your response
            </h2>
            {needsResponse.length === 0 ? (
              <Card>
                <CardContent className="p-4 text-sm text-muted-foreground">
                  Nothing waiting on you right now.
                </CardContent>
              </Card>
            ) : (
              needsResponse.map((s) => (
                <Card key={s.id}>
                  <CardContent className="space-y-3 p-4">
                    <SwapToAnswer swap={s} staffId={staffId} />
                    {s.notes && (
                      <p className="text-xs text-muted-foreground">{s.notes}</p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        className="flex-1"
                        disabled={actingId === s.id}
                        onClick={() => respond(s.id, "accept")}
                      >
                        Accept
                      </Button>
                      <Button
                        variant="outline"
                        className="flex-1"
                        disabled={actingId === s.id}
                        onClick={() => respond(s.id, "decline")}
                      >
                        Decline
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </section>

          {/* She agreed; the other nurse or the manager is next */}
          {agreed.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-muted-foreground">
                You agreed
              </h2>
              {agreed.map((s) => {
                const meta = myRequestStatus(s, staffId);
                return (
                  <Card key={s.id}>
                    <CardContent className="space-y-3 p-4">
                      <SwapToAnswer swap={s} staffId={staffId} />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          className={`shrink rounded-xl text-left whitespace-normal ${meta.className}`}
                          variant="outline"
                        >
                          {meta.label}
                        </Badge>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={actingId === s.id}
                          onClick={() => respond(s.id, "decline")}
                        >
                          Decline after all
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </section>
          )}

          {/* Asked of her, and no longer possible: nothing to answer */}
          {stopped.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-muted-foreground">
                No answer needed
              </h2>
              {stopped.map((s) => {
                const meta = myRequestStatus(s, staffId);
                return (
                  <Card key={s.id}>
                    <CardContent className="space-y-3 p-4">
                      <SwapToAnswer swap={s} staffId={staffId} />
                      <Badge className={meta.className} variant="outline">
                        {meta.label}
                      </Badge>
                      <p className="text-xs text-muted-foreground">
                        {s.stopped}
                      </p>
                    </CardContent>
                  </Card>
                );
              })}
            </section>
          )}

          {/* My requests */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-muted-foreground">
              My requests
            </h2>
            {staffId && myRequests.some((s) => canWithdraw(s, staffId)) && (
              <p className="text-sm text-muted-foreground">
                A request that is still waiting cannot be changed. Withdraw it
                and ask again.
              </p>
            )}
            {myRequests.length === 0 ? (
              <Card>
                <CardContent className="p-4 text-sm text-muted-foreground">
                  You haven&apos;t asked for any swaps yet.
                </CardContent>
              </Card>
            ) : (
              myRequests.map((s) => {
                const meta = myRequestStatus(s, staffId);
                return (
                  <Card key={s.id}>
                    <CardContent className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 p-4">
                      <div className="space-y-0.5">
                        <div className="font-medium">{requestorShift(s)}</div>
                        <div className="text-sm text-muted-foreground">
                          {s.targetStaffId
                            ? `Swap with ${fullName(s.target)}${s.targetShiftDate ? `, ${targetShift(s)}` : ""}`
                            : "Open swap — manager will find a match"}
                        </div>
                        {s.stopped && (
                          <div className="text-xs text-muted-foreground">
                            {s.stopped}
                          </div>
                        )}
                        {!meta.label.endsWith(" declined") && denialText(s) && (
                          <div className="text-xs text-muted-foreground">
                            {denialText(s)}
                          </div>
                        )}
                      </div>
                      <Badge
                        className={`shrink rounded-xl text-left whitespace-normal ${meta.className}`}
                        variant="outline"
                      >
                        {meta.label}
                      </Badge>
                      {staffId && canWithdraw(s, staffId) && (
                        <div className="w-full">
                          <WithdrawRequest
                            colleague={
                              s.targetStaffId ? fullName(s.target) : null
                            }
                            confirming={withdrawingId === s.id}
                            saving={actingId === s.id}
                            onAsk={() => setWithdrawingId(s.id)}
                            onCancel={() => setWithdrawingId(null)}
                            onConfirm={() => respond(s.id, "withdraw")}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })
            )}
          </section>
        </>
      )}

      {/* Ask for a swap dialog */}
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) resetDialog();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ask for a swap</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {/* Step 1 — pick MY shift */}
            <div className="space-y-1.5">
              <Label htmlFor="swap-shift">Which of your shifts?</Label>
              {myShifts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  You have no upcoming published shifts to swap.
                </p>
              ) : (
                <Select
                  value={chosenAssignment}
                  onValueChange={(v) => {
                    setChosenAssignment(v);
                    // A new shift means fresh options — reset step 2/3.
                    setSwapWith(ANYONE);
                    setChosenTargetAssignment("");
                  }}
                >
                  <SelectTrigger id="swap-shift" className="w-full">
                    <SelectValue placeholder="Pick one of your shifts" />
                  </SelectTrigger>
                  <SelectContent>
                    {myShifts.map((s) => (
                      <SelectItem key={s.assignmentId} value={s.assignmentId}>
                        {format(new Date(s.date + "T00:00:00"), "EEE, MMM d")} ·{" "}
                        {shiftTypeLabel(s.shiftType)} {s.startTime}–{s.endTime}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Step 2 — swap with anyone, or a specific colleague */}
            {chosenAssignment && (
              <div className="space-y-1.5">
                <Label htmlFor="swap-with">Swap with</Label>
                <p className="text-sm text-muted-foreground">
                  {`You can ask for a colleague's shift in the next ${SWAP_DAYS_AHEAD} days.`}
                </p>
                <Select
                  value={swapWith}
                  onValueChange={(v) => {
                    setSwapWith(v);
                    setChosenTargetAssignment("");
                  }}
                >
                  <SelectTrigger id="swap-with" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANYONE}>
                      Anyone — let my manager find cover
                    </SelectItem>
                    {colleagues.map((c) => (
                      <SelectItem key={c.staffId} value={c.staffId}>
                        {c.name} ({roleLabel(c.role)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {optionsLoading && (
                  <p className="text-xs text-muted-foreground">
                    Loading colleagues…
                  </p>
                )}
                {!optionsLoading && colleagues.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {optionsFailed
                      ? "The list of colleagues could not be loaded. Choose your shift again."
                      : "No colleague has a shift you could swap this one for without breaking a rule. You can still ask your manager to find cover."}
                  </p>
                )}
              </div>
            )}

            {/* Step 3 — which of THEIR shifts you'd take (directed only) */}
            {directed && selectedColleague && (
              <div className="space-y-1.5">
                <Label htmlFor="swap-their-shift">
                  Which of their shifts would you take?
                </Label>
                {selectedColleague.assignments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {selectedColleague.name} has no upcoming shifts to trade.
                  </p>
                ) : (
                  <Select
                    value={chosenTargetAssignment}
                    onValueChange={setChosenTargetAssignment}
                  >
                    <SelectTrigger id="swap-their-shift" className="w-full">
                      <SelectValue placeholder="Pick one of their shifts" />
                    </SelectTrigger>
                    <SelectContent>
                      {selectedColleague.assignments.map((a) => (
                        <SelectItem key={a.assignmentId} value={a.assignmentId}>
                          {format(new Date(a.date + "T00:00:00"), "EEE, MMM d")}{" "}
                          · {shiftTypeLabel(a.shiftType)} {a.startTime}–
                          {a.endTime}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="swap-note">Note (optional)</Label>
              <Textarea
                id="swap-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Anything your manager should know"
                rows={2}
              />
            </div>

            <p className="rounded-md bg-accent/60 p-2 text-xs text-muted-foreground">
              {directed && selectedColleague
                ? `${selectedColleague.name.split(" ")[0]} will be asked to accept, then your manager gives final approval.`
                : "Your manager will find a match or a colleague can take it."}
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setOpen(false);
                resetDialog();
              }}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button onClick={submitSwap} disabled={!canSubmit}>
              {submitting ? "Sending…" : "Request swap"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
