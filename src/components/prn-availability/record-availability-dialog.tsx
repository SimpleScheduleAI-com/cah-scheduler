"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { PresetChips } from "@/components/prn-availability/preset-chips";
import { useToast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { StaffPicker } from "@/components/staff/staff-picker";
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

interface StaffOption {
  id: string;
  firstName: string;
  lastName: string;
  role?: string | null;
  homeUnit?: string | null;
}

interface ExistingAvailability {
  staffId: string;
  availableDates: string[];
  notes: string | null;
}

interface RecordAvailabilityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** PRN staff selectable in the dialog (a single entry pins the dropdown). */
  staff: StaffOption[];
  /** Pre-select this nurse when the dialog opens (e.g. from a Missing chip). */
  preselectedStaffId?: string;
  /** Called after a successful save, so consumers can refresh their views. */
  onSaved?: () => void | Promise<void>;
}

// Availability window: today through +90 days.
function availabilityBounds(): { from: Date; to: Date } {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + 90);
  return { from, to };
}

/**
 * Manager-side "Record availability" dialog, shared by the PRN Availability
 * page and the staff detail dialog. Owns the calendar + preset chips + notes
 * and the POST to /api/prn-availability (saving replaces the nurse's current
 * availability — same contract as before extraction). Fetches existing
 * availability on open so switching nurses pre-loads their current dates
 * instead of blanking them.
 */
export function RecordAvailabilityDialog({
  open,
  onOpenChange,
  staff,
  preselectedStaffId,
  onSaved,
}: RecordAvailabilityDialogProps) {
  const { addToast } = useToast();

  const [selectedStaffId, setSelectedStaffId] = useState<string>("");
  const [selectedDates, setSelectedDates] = useState<Date[]>([]);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [daysPutBack, setDaysPutBack] = useState(false);
  const [availabilityByStaff, setAvailabilityByStaff] = useState<
    Map<string, ExistingAvailability>
  >(new Map());

  const [load, setLoad] = useState<AvailabilityLoad>("loading");

  // The nurse chosen now, so a load that ends later fills in her days, even if
  // the manager switched while it ran.
  const selectedStaffIdRef = useRef("");
  // Only the latest load may answer (the dialog can be closed and opened).
  const loadIdRef = useRef(0);

  const { from, to } = useMemo(availabilityBounds, []);

  function clearRefusal() {
    setRefused(null);
    setDaysPutBack(false);
  }

  function applyStaffRecord(
    staffId: string,
    map: Map<string, ExistingAvailability>,
  ) {
    const current = staffId ? map.get(staffId) : undefined;
    setSelectedDates(
      (current?.availableDates ?? []).map((d) => new Date(d + "T00:00:00")),
    );
    setNotes(current?.notes ?? "");
  }

  const loadRecords = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    setLoad("loading");
    try {
      const rows = await loadAvailabilityRows<ExistingAvailability>();
      if (loadId !== loadIdRef.current) return;
      const map = new Map(rows.map((row) => [row.staffId, row]));
      setAvailabilityByStaff(map);
      applyStaffRecord(selectedStaffIdRef.current, map);
      setLoad("loaded");
    } catch {
      if (loadId === loadIdRef.current) setLoad("failed");
    }
  }, []);

  // On open: reset to the preselected nurse (if any) and fetch existing
  // availability so an edit replaces rather than blanks their record.
  useEffect(() => {
    if (!open) return;
    const targetId = preselectedStaffId ?? "";
    selectedStaffIdRef.current = targetId;
    setSelectedStaffId(targetId);
    setSelectedDates([]);
    setNotes("");
    clearRefusal();
    void loadRecords();
  }, [open, preselectedStaffId, loadRecords]);

  // When the manager picks a different nurse mid-dialog, reload that nurse's
  // existing dates/notes.
  function onStaffChange(staffId: string) {
    selectedStaffIdRef.current = staffId;
    setSelectedStaffId(staffId);
    clearRefusal();
    applyStaffRecord(staffId, availabilityByStaff);
  }

  const selectedIso = useMemo(
    () => serializeAvailableDates(selectedDates.map(toIsoDate)),
    [selectedDates],
  );

  const canSubmit = maySaveAvailability({
    load,
    staffId: selectedStaffId,
    submitting,
  });

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    clearRefusal();
    try {
      const res = await fetch("/api/prn-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: selectedStaffId,
          availableDates: selectedIso,
          notes: notes.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setRefused(err.error ?? "Please try again.");
        // Days with a shift cannot be removed: mark them again and keep the
        // other choices, so the next save goes through.
        if (Array.isArray(err.scheduledDates)) {
          setSelectedDates((days) =>
            withDatesSelected(days, err.scheduledDates),
          );
          setDaysPutBack(true);
        }
        return;
      }
      const staffName = staff.find((s) => s.id === selectedStaffId);
      addToast({
        title: "Availability recorded",
        description: staffName
          ? `${staffName.firstName} ${staffName.lastName}: ${selectedIso.length} day${selectedIso.length === 1 ? "" : "s"}.`
          : `${selectedIso.length} day${selectedIso.length === 1 ? "" : "s"} recorded.`,
        variant: "success",
      });
      onOpenChange(false);
      await onSaved?.();
    } catch {
      setRefused("Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record availability</DialogTitle>
          <DialogDescription>
            Enter the days a PRN nurse told you they can work. Saving replaces
            their current availability.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="prn-staff">PRN staff</Label>
            <StaffPicker
              id="prn-staff"
              label="PRN staff"
              staff={staff}
              value={selectedStaffId}
              onChange={onStaffChange}
              placeholder="Select a PRN nurse"
            />
          </div>

          {load === "failed" && <LoadFailedNote onRetry={loadRecords} />}
          {load === "loading" && (
            <div className="h-72 animate-pulse rounded-md bg-muted" />
          )}
          {load === "loaded" && (
            <>
              <div className="space-y-1.5">
                <Label>Available days</Label>
                <PresetChips
                  selected={selectedDates}
                  onChange={setSelectedDates}
                  from={from}
                  to={to}
                />
                <div className="flex justify-center rounded-md border">
                  <Calendar
                    mode="multiple"
                    selected={selectedDates}
                    onSelect={(days) => setSelectedDates(days ?? [])}
                    disabled={{ before: from, after: to }}
                    startMonth={from}
                    endMonth={to}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {selectedIso.length} day{selectedIso.length === 1 ? "" : "s"}{" "}
                  selected
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prn-notes">Notes (optional)</Label>
                <Textarea
                  id="prn-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Anything worth noting about this availability"
                  rows={2}
                />
              </div>
            </>
          )}
        </div>

        <SaveRefusedNote message={refused} daysPutBack={daysPutBack} />

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {submitting ? "Saving…" : "Save availability"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
