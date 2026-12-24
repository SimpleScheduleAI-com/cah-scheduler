"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { GuideNudge } from "@/components/ui/guide-nudge";
import { StaffTable } from "@/components/staff/staff-table";
import { StaffFormDialog } from "@/components/staff/staff-form";
import { StaffDetailDialog } from "@/components/staff/staff-detail-dialog";
import { countOf } from "@/lib/text/count";
import { fetchJson } from "@/lib/fetch-json";
import { errorTextFrom } from "@/lib/api-error";

interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  role: string;
  employmentType: string;
  fte: number;
  hourlyRate: number | null;
  hireDate: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  certifications: string[];
  reliabilityRating: number;
  homeUnit: string | null;
  crossTrainedUnits: string[];
  weekendExempt: boolean;
  voluntaryFlexAvailable: boolean;
  isActive: boolean;
  notes: string | null;
}

export default function StaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null);
  // The hospital's units as stored; the form's unit lists come from these.
  const [unitNames, setUnitNames] = useState<string[]>([]);

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setStaff(await fetchJson<StaffMember[]>("/api/staff"));
    } catch {
      setLoadError(
        "Couldn't load the staff list. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStaff();
  }, [fetchStaff]);

  useEffect(() => {
    fetchJson<{ name: string }[]>("/api/units")
      .then((units) => setUnitNames(units.map((u) => u.name)))
      .catch(() => setUnitNames([]));
  }, []);

  // Returns the error to show in the form, or null when the nurse was saved.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function handleSave(data: any): Promise<string | null> {
    try {
      const res = await fetch(
        editingStaff ? `/api/staff/${editingStaff.id}` : "/api/staff",
        {
          method: editingStaff ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        return errorTextFrom(
          body,
          "The staff member could not be saved. Check the details and try again.",
        );
      }
    } catch {
      return "The staff member could not be saved. Check your connection.";
    }
    setDialogOpen(false);
    setEditingStaff(null);
    fetchStaff();
    return null;
  }

  function handleEdit(id: string) {
    const member = staff.find((s) => s.id === id);
    if (member) {
      setEditingStaff(member);
      setDialogOpen(true);
    }
  }

  function handleAdd() {
    setEditingStaff(null);
    setDialogOpen(true);
  }

  function handleNameClick(staffMember: {
    id: string;
    firstName: string;
    lastName: string;
  }) {
    const fullStaff = staff.find((s) => s.id === staffMember.id);
    if (fullStaff) {
      setSelectedStaff(fullStaff);
      setDetailDialogOpen(true);
    }
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Staff Management</h1>
          <p className="mt-1 text-muted-foreground">
            {countOf(staff.length, "staff member")} (
            {staff.filter((s) => s.isActive).length} active)
          </p>
        </div>
        <Button onClick={handleAdd} className="print:hidden">
          Add Staff
        </Button>
      </div>

      <GuideNudge />

      <Card>
        <CardHeader>
          <CardTitle>Nursing Staff</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={fetchStaff}>
                Try again
              </Button>
            </div>
          ) : (
            <StaffTable
              unitNames={unitNames}
              staff={staff}
              onEdit={handleEdit}
              onNameClick={handleNameClick}
            />
          )}
        </CardContent>
      </Card>

      <StaffFormDialog
        // A fresh form each time the dialog opens, for the nurse being edited
        // (or a new one), with the current unit list.
        key={`${editingStaff?.id ?? "new"}-${dialogOpen}-${unitNames.join("|")}`}
        open={dialogOpen}
        unitNames={unitNames}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingStaff(null);
        }}
        initialData={
          editingStaff
            ? {
                id: editingStaff.id,
                firstName: editingStaff.firstName,
                lastName: editingStaff.lastName,
                email: editingStaff.email ?? "",
                phone: editingStaff.phone ?? "",
                role: editingStaff.role,
                employmentType: editingStaff.employmentType,
                fte: editingStaff.fte,
                hourlyRate:
                  editingStaff.hourlyRate === null
                    ? ""
                    : String(editingStaff.hourlyRate),
                hireDate: editingStaff.hireDate,
                icuCompetencyLevel: editingStaff.icuCompetencyLevel,
                isChargeNurseQualified: editingStaff.isChargeNurseQualified,
                reliabilityRating: editingStaff.reliabilityRating,
                homeUnit: editingStaff.homeUnit ?? "",
                crossTrainedUnits: editingStaff.crossTrainedUnits ?? [],
                weekendExempt: editingStaff.weekendExempt ?? false,
                voluntaryFlexAvailable:
                  editingStaff.voluntaryFlexAvailable ?? false,
                isActive: editingStaff.isActive,
                notes: editingStaff.notes ?? "",
              }
            : undefined
        }
        onSave={handleSave}
      />

      <StaffDetailDialog
        open={detailDialogOpen}
        onClose={() => {
          setDetailDialogOpen(false);
          setSelectedStaff(null);
        }}
        staff={selectedStaff}
      />
    </div>
  );
}
