"use client";

import { useState } from "react";
import { hospitalToday } from "@/lib/date/hospital-time";
import { roleLabel } from "@/lib/staffing/labels";
import { defaultHomeUnit, matchUnitName } from "@/lib/units/names";
import {
  isUnschedulable,
  UNSCHEDULABLE_MESSAGE,
} from "@/lib/staffing/unit-qualification";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface StaffFormData {
  id?: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: string;
  employmentType: string;
  fte: number;
  /** Dollars an hour as typed; blank means unknown. */
  hourlyRate: string;
  hireDate: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  homeUnit: string;
  crossTrainedUnits: string[];
  weekendExempt: boolean;
  voluntaryFlexAvailable: boolean;
  isActive: boolean;
  notes: string;
}

const COMPETENCY_DESCRIPTIONS: Record<number, string> = {
  1: "Novice/Orientee - Requires preceptor",
  2: "Advanced Beginner - No ICU/ER alone",
  3: "Competent - Standard ICU/ER load",
  4: "Proficient - Trauma Ready, TNCC",
  5: "Expert - Charge/Preceptor qualified",
};

/** The Home Unit choice that stores no home unit (a float-pool nurse). */
const NO_HOME_UNIT = "__none__";

const defaultData: StaffFormData = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  role: "RN",
  employmentType: "full_time",
  fte: 1.0,
  hourlyRate: "",
  hireDate: hospitalToday(),
  icuCompetencyLevel: 1,
  isChargeNurseQualified: false,
  reliabilityRating: 3,
  homeUnit: "",
  crossTrainedUnits: [],
  weekendExempt: false,
  voluntaryFlexAvailable: false,
  isActive: true,
  notes: "",
};

export function StaffFormDialog({
  open,
  onOpenChange,
  initialData,
  unitNames,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialData?: StaffFormData;
  /** The hospital's units, as stored (from GET /api/units). */
  unitNames: string[];
  /** Resolves to an error message to show, or null when saved. */
  onSave: (data: StaffFormData) => Promise<string | null>;
}) {
  // homeUnit: a unit's name, NO_HOME_UNIT (float pool), or "" (not chosen yet).
  // A new nurse starts on the hospital's only unit, or on no choice at all.
  const [form, setForm] = useState<StaffFormData>(
    initialData
      ? {
          ...initialData,
          homeUnit:
            initialData.homeUnit === "" ? NO_HOME_UNIT : initialData.homeUnit,
        }
      : { ...defaultData, homeUnit: defaultHomeUnit(unitNames) ?? "" },
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isEditing = !!initialData?.id;

  // A stored unit name that is not a current unit still shows, marked, so
  // editing the nurse does not silently change it.
  const isCurrentUnit = (name: string) =>
    matchUnitName(name, unitNames) !== null;
  const homeIsStale =
    form.homeUnit !== "" &&
    form.homeUnit !== NO_HOME_UNIT &&
    !isCurrentUnit(form.homeUnit);
  const crossOptions = [
    ...unitNames,
    ...form.crossTrainedUnits.filter((u) => !isCurrentUnit(u)),
  ].filter((u) => u !== form.homeUnit);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.homeUnit === "" && unitNames.length > 0) {
      setError(
        "Choose a home unit, or No home unit (float pool) for a nurse who belongs to none.",
      );
      return;
    }
    const home = form.homeUnit === NO_HOME_UNIT ? "" : form.homeUnit;
    const crossTrained = form.crossTrainedUnits.filter((u) => u !== home);
    // A float-pool nurse (no home unit) with no cross-trained unit can work no
    // shift at all, so she cannot be saved (agency staff are exempt) unless the
    // edit leaves her inactive. Units that name no current unit do not count.
    if (
      form.isActive &&
      isUnschedulable(
        {
          employmentType: form.employmentType,
          homeUnit: home,
          crossTrainedUnits: crossTrained,
        },
        unitNames,
      )
    ) {
      setError(UNSCHEDULABLE_MESSAGE);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const message = await onSave({
        ...form,
        homeUnit: home,
        crossTrainedUnits: crossTrained,
      });
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEditing ? "Edit Staff" : "Add Staff"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="firstName">First Name</Label>
              <Input
                id="firstName"
                value={form.firstName}
                onChange={(e) =>
                  setForm({ ...form, firstName: e.target.value })
                }
                required
              />
            </div>
            <div>
              <Label htmlFor="lastName">Last Name</Label>
              <Input
                id="lastName"
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Role</Label>
              <Select
                value={form.role}
                onValueChange={(v) => setForm({ ...form, role: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="RN">RN</SelectItem>
                  <SelectItem value="LPN">{roleLabel("LPN")}</SelectItem>
                  <SelectItem value="CNA">CNA</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Employment Type</Label>
              <Select
                value={form.employmentType}
                onValueChange={(v) => setForm({ ...form, employmentType: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="full_time">Full Time</SelectItem>
                  <SelectItem value="part_time">Part Time</SelectItem>
                  <SelectItem value="per_diem">Per Diem</SelectItem>
                  <SelectItem value="float">Float</SelectItem>
                  <SelectItem value="agency">Agency</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="fte">FTE</Label>
              <Input
                id="fte"
                type="number"
                step="0.1"
                min="0"
                max="1"
                value={form.fte}
                onChange={(e) =>
                  setForm({ ...form, fte: parseFloat(e.target.value) })
                }
              />
            </div>
            <div>
              <Label htmlFor="hourlyRate">Hourly rate ($)</Label>
              <Input
                id="hourlyRate"
                type="text"
                inputMode="decimal"
                value={form.hourlyRate}
                onChange={(e) =>
                  setForm({ ...form, hourlyRate: e.target.value })
                }
              />
              <p className="mt-1 text-xs text-muted-foreground">
                For agency staff, the hourly rate the agency bills.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="hireDate">Hire Date</Label>
              <Input
                id="hireDate"
                type="date"
                value={form.hireDate}
                onChange={(e) => setForm({ ...form, hireDate: e.target.value })}
                required
              />
            </div>
            <div>
              <Label>Home Unit</Label>
              <Select
                value={form.homeUnit}
                onValueChange={(v) => setForm({ ...form, homeUnit: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a unit" />
                </SelectTrigger>
                <SelectContent>
                  {unitNames.map((unit) => (
                    <SelectItem key={unit} value={unit}>
                      {unit}
                    </SelectItem>
                  ))}
                  {homeIsStale && (
                    <SelectItem value={form.homeUnit}>
                      {form.homeUnit} (not a current unit)
                    </SelectItem>
                  )}
                  <SelectItem value={NO_HOME_UNIT}>
                    No home unit (float pool)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div>
            <Label>ICU Competency Level</Label>
            <Select
              value={form.icuCompetencyLevel.toString()}
              onValueChange={(v) =>
                setForm({ ...form, icuCompetencyLevel: parseInt(v) })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5].map((level) => (
                  <SelectItem key={level} value={level.toString()}>
                    Level {level}: {COMPETENCY_DESCRIPTIONS[level]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label>Cross-Trained Units</Label>
            <div className="mt-1 flex flex-wrap gap-2">
              {crossOptions.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No other units. Add units under Units first.
                </p>
              )}
              {crossOptions.map((unit) => (
                <label key={unit} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={form.crossTrainedUnits.includes(unit)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setForm({
                          ...form,
                          crossTrainedUnits: [...form.crossTrainedUnits, unit],
                        });
                      } else {
                        setForm({
                          ...form,
                          crossTrainedUnits: form.crossTrainedUnits.filter(
                            (u) => u !== unit,
                          ),
                        });
                      }
                    }}
                    className="h-4 w-4"
                  />
                  {unit}
                  {isCurrentUnit(unit) ? "" : " (not a current unit)"}
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="reliability">Reliability (1-5)</Label>
              <Input
                id="reliability"
                type="number"
                min="1"
                max="5"
                value={form.reliabilityRating}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reliabilityRating: parseInt(e.target.value),
                  })
                }
              />
            </div>
            <div className="flex flex-col gap-2 pt-6">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isChargeNurseQualified}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      isChargeNurseQualified: e.target.checked,
                    })
                  }
                  className="h-4 w-4"
                />
                <span className="text-sm">Charge Nurse Qualified</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.weekendExempt}
                  onChange={(e) =>
                    setForm({ ...form, weekendExempt: e.target.checked })
                  }
                  className="h-4 w-4"
                />
                <span className="text-sm">Weekend Exempt (Admin only)</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.voluntaryFlexAvailable}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      voluntaryFlexAvailable: e.target.checked,
                    })
                  }
                  className="h-4 w-4"
                />
                <span className="text-sm">Available for VTO (Low Census)</span>
              </label>
            </div>
          </div>

          {isEditing && (
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) =>
                    setForm({ ...form, isActive: e.target.checked })
                  }
                  className="h-4 w-4"
                />
                <span className="text-sm">Active</span>
              </label>
            </div>
          )}

          <div>
            <Label htmlFor="notes">Notes</Label>
            <Input
              id="notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {isEditing ? "Save Changes" : "Add Staff"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
