"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableActionsCell, TableActionsHead } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorTextFrom } from "@/lib/api-error";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";
import {
  ONE_SHIFT_PER_TYPE_NOTE,
  addableShiftTypes,
  defaultCountsTowardStaffing,
  defaultRequiredStaffCount,
  isLastActiveShift,
  type ShiftType,
} from "@/lib/units/shift-rules";

export interface ShiftDef {
  id: string;
  name: string;
  shiftType: ShiftType;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
  requiredStaffCount: number;
  requiresChargeNurse: boolean;
  countsTowardStaffing: boolean;
  isActive: boolean;
}

const TYPE_LABEL: Record<ShiftType, string> = {
  day: "Day",
  night: "Night",
  evening: "Evening",
  on_call: "On-call",
};

const LAST_SHIFT_NOTE = "A unit needs at least one active shift.";

interface ShiftForm {
  name: string;
  shiftType: ShiftType;
  startTime: string;
  endTime: string;
  requiresChargeNurse: boolean;
  countsTowardStaffing: boolean;
  isActive: boolean;
}

const STANDARD_TIMES: Record<"day" | "night", [string, string]> = {
  day: ["07:00", "19:00"],
  night: ["19:00", "07:00"],
};

/** A blank Add Shift form for `shiftType`, with that type's usual times. */
function newShift(shiftType: "day" | "night"): ShiftForm {
  const [startTime, endTime] = STANDARD_TIMES[shiftType];
  return {
    name: "",
    shiftType,
    startTime,
    endTime,
    requiresChargeNurse: true,
    countsTowardStaffing: true,
    isActive: true,
  };
}

function hoursText(hours: number): string {
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The Shifts section of a unit card: list, Edit, Delete and Add. */
export function UnitShifts({
  unitName,
  shifts,
  onChanged,
}: {
  unitName: string;
  shifts: ShiftDef[];
  onChanged: () => void;
}) {
  // editingId: a shift id, "new", or null (form closed)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ShiftForm>(newShift("day"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sorted = shifts
    .slice()
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const editingLast =
    editingId !== null &&
    editingId !== "new" &&
    isLastActiveShift(editingId, shifts);
  const editingShift =
    editingId !== null && editingId !== "new"
      ? (shifts.find((s) => s.id === editingId) ?? null)
      : null;
  // One active day shift and one active night shift per unit: the schedule
  // grid shows no more.
  const addable = addableShiftTypes(shifts);
  // Types the form's Type list offers: for a new shift the ones still free;
  // for an existing one its own type plus the ones free for it.
  const typeChoices: ShiftType[] = editingShift
    ? [
        editingShift.shiftType,
        ...addableShiftTypes(shifts, editingShift.id).filter(
          (t) => t !== editingShift.shiftType,
        ),
      ]
    : addable;

  function startAdd() {
    if (addable.length === 0) return;
    setEditingId("new");
    setForm(newShift(addable[0]));
    setError(null);
  }

  function startEdit(s: ShiftDef) {
    setEditingId(s.id);
    setForm({
      name: s.name,
      shiftType: s.shiftType,
      startTime: s.startTime,
      endTime: s.endTime,
      requiresChargeNurse: s.requiresChargeNurse,
      countsTowardStaffing: s.countsTowardStaffing,
      isActive: s.isActive,
    });
    setError(null);
  }

  function close() {
    setEditingId(null);
    setError(null);
  }

  async function save() {
    if (editingId === null) return;
    if (form.name.trim() === "") {
      setError("Give the shift a name.");
      return;
    }
    const timeError = validateShiftTimes(form.startTime, form.endTime);
    if (timeError) {
      setError(timeError);
      return;
    }
    const isNew = editingId === "new";
    // Adding a shift, changing a shift's type, or turning one back on needs
    // the unit to have no other active shift of that type.
    const takesASlot =
      form.isActive &&
      (form.shiftType === "day" || form.shiftType === "night") &&
      (isNew ||
        editingShift === null ||
        form.shiftType !== editingShift.shiftType ||
        !editingShift.isActive);
    if (
      takesASlot &&
      !addableShiftTypes(shifts, isNew ? undefined : editingId).includes(
        form.shiftType as "day" | "night",
      )
    ) {
      setError(ONE_SHIFT_PER_TYPE_NOTE);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        isNew
          ? "/api/shift-definitions"
          : `/api/shift-definitions/${editingId}`,
        {
          method: isNew ? "POST" : "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name.trim(),
            unit: unitName,
            requiresChargeNurse: form.requiresChargeNurse,
            countsTowardStaffing: form.countsTowardStaffing,
            isActive: form.isActive,
            // A shift that schedules use cannot have its times or type
            // changed, so an edit sends them only when they changed.
            ...(isNew || editingShift === null
              ? {
                  shiftType: form.shiftType,
                  startTime: form.startTime,
                  endTime: form.endTime,
                  // The staffing grid decides staffing; new rows get the same
                  // value the default shifts use.
                  requiredStaffCount: defaultRequiredStaffCount(form.shiftType),
                }
              : {
                  ...(form.shiftType !== editingShift.shiftType
                    ? { shiftType: form.shiftType }
                    : {}),
                  ...(form.startTime !== editingShift.startTime
                    ? { startTime: form.startTime }
                    : {}),
                  ...(form.endTime !== editingShift.endTime
                    ? { endTime: form.endTime }
                    : {}),
                }),
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(
          errorTextFrom(
            body,
            "The shift could not be saved. Check the details and try again.",
          ),
        );
        return;
      }
      setEditingId(null);
      onChanged();
    } catch {
      setError("The shift could not be saved. Check your connection.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(s: ShiftDef) {
    if (!confirm(`Delete the shift "${s.name}"?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/shift-definitions/${s.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(errorTextFrom(body, "The shift could not be deleted."));
        return;
      }
      onChanged();
    } catch {
      setError("The shift could not be deleted. Check your connection.");
    }
  }

  const hours = shiftHours(form.startTime, form.endTime);
  const endsNextDay = form.endTime !== "" && form.endTime < form.startTime;

  return (
    <div className="border-t pt-4 mt-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-medium">Shifts</h3>
        <Button
          size="sm"
          variant="outline"
          onClick={startAdd}
          disabled={editingId !== null || addable.length === 0}
          title={addable.length === 0 ? ONE_SHIFT_PER_TYPE_NOTE : undefined}
        >
          Add Shift
        </Button>
      </div>
      {addable.length === 0 && (
        <p className="mb-2 text-xs text-muted-foreground">
          {ONE_SHIFT_PER_TYPE_NOTE}
        </p>
      )}

      {sorted.length === 0 ? (
        <p className="text-sm text-destructive">
          No shifts yet. A schedule cannot be created for this unit until you
          add one.
        </p>
      ) : (
        <div className="relative isolate overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3 font-normal">Shift</th>
                <th className="py-1 pr-3 font-normal">Start</th>
                <th className="py-1 pr-3 font-normal">End</th>
                <th className="py-1 pr-3 font-normal">Hours</th>
                <th className="py-1 pr-3 font-normal">Charge nurse</th>
                <th className="py-1 pr-3 font-normal">Status</th>
                <TableActionsHead className="h-auto" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((s) => {
                const last = isLastActiveShift(s.id, shifts);
                return (
                  <tr key={s.id} className="border-t align-top">
                    <td className="py-2 pr-3 font-medium">
                      {s.name}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {TYPE_LABEL[s.shiftType]}
                        {s.countsTowardStaffing
                          ? ""
                          : " · not counted in staffing"}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{s.startTime}</td>
                    <td className="py-2 pr-3">{s.endTime}</td>
                    <td className="py-2 pr-3">{s.durationHours}</td>
                    <td className="py-2 pr-3">
                      {s.requiresChargeNurse ? "Required" : "Not required"}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={s.isActive ? "default" : "secondary"}>
                        {s.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </td>
                    <TableActionsCell className="align-top whitespace-normal">
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => startEdit(s)}
                          disabled={editingId !== null}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => remove(s)}
                          disabled={last || editingId !== null}
                          title={last ? LAST_SHIFT_NOTE : undefined}
                        >
                          Delete
                        </Button>
                      </div>
                      {last && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {LAST_SHIFT_NOTE}
                        </p>
                      )}
                    </TableActionsCell>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {error && editingId === null && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {editingId !== null && (
        <div className="mt-3 space-y-3 rounded-md border bg-muted/30 p-3">
          <h4 className="text-sm font-medium">
            {editingId === "new" ? "Add shift" : "Edit shift"}
          </h4>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div>
              <Label>Name</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g., Day Shift"
              />
            </div>
            <div>
              <Label>Type</Label>
              <Select
                value={form.shiftType}
                onValueChange={(v) => {
                  const next = v as ShiftType;
                  const swapTimes =
                    editingId === "new" &&
                    (next === "day" || next === "night") &&
                    (form.shiftType === "day" || form.shiftType === "night") &&
                    form.startTime === STANDARD_TIMES[form.shiftType][0] &&
                    form.endTime === STANDARD_TIMES[form.shiftType][1];
                  setForm({
                    ...form,
                    shiftType: next,
                    // A new shift of the other type starts with that type's
                    // usual times, unless the times were already changed.
                    ...(swapTimes
                      ? {
                          startTime: STANDARD_TIMES[next as "day" | "night"][0],
                          endTime: STANDARD_TIMES[next as "day" | "night"][1],
                        }
                      : {}),
                    ...(editingId === "new"
                      ? {
                          countsTowardStaffing:
                            defaultCountsTowardStaffing(next),
                        }
                      : {}),
                  });
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {typeChoices.map((t) => (
                    <SelectItem key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Start</Label>
              <Input
                type="time"
                value={form.startTime}
                onChange={(e) =>
                  setForm({ ...form, startTime: e.target.value })
                }
              />
            </div>
            <div>
              <Label>End</Label>
              <Input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
              />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {Number.isFinite(hours) && hours > 0
              ? `${hoursText(hours)}${endsNextDay ? " (ends the next day)" : ""}`
              : "Hours are worked out from the start and end times."}
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.requiresChargeNurse}
                onChange={(e) =>
                  setForm({ ...form, requiresChargeNurse: e.target.checked })
                }
              />
              Charge nurse required
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.countsTowardStaffing}
                onChange={(e) =>
                  setForm({ ...form, countsTowardStaffing: e.target.checked })
                }
              />
              Counts toward staffing
            </label>
            {editingId !== "new" && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  disabled={editingLast}
                  onChange={(e) =>
                    setForm({ ...form, isActive: e.target.checked })
                  }
                />
                Active
                {editingLast && (
                  <span className="text-xs text-muted-foreground">
                    {LAST_SHIFT_NOTE}
                  </span>
                )}
              </label>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
