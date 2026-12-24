"use client";

import { Badge } from "@/components/ui/badge";
import { roleLabel } from "@/lib/staffing/labels";
import { InfoTip, TERM_HELP } from "@/components/ui/info-tip";
import { staffLevelColor } from "@/lib/utils";
import {
  isUnschedulable,
  UNSCHEDULABLE_TOOLTIP,
} from "@/lib/staffing/unit-qualification";
import { Button } from "@/components/ui/button";
import {
  ListBody,
  ListCell,
  ListHead,
  ListHeader,
  ListRow,
  ListTable,
  StatusCell,
  TwoLines,
} from "@/components/ui/list-table";

interface Staff {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  fte: number;
  hourlyRate: number | null;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  homeUnit: string | null;
  crossTrainedUnits: string[];
  weekendExempt: boolean;
  voluntaryFlexAvailable: boolean;
  isActive: boolean;
  // Optional fields for compatibility with StaffMember
  email?: string | null;
  phone?: string | null;
  hireDate?: string;
  certifications?: string[];
  notes?: string | null;
}

const employmentLabels: Record<string, string> = {
  full_time: "Full Time",
  part_time: "Part Time",
  per_diem: "Per Diem",
  float: "Float",
  agency: "Agency",
};

export function StaffTable({
  staff,
  unitNames,
  onEdit,
  onNameClick,
}: {
  staff: Staff[];
  /** The hospital's units as stored; a home unit that names none counts as no home unit. */
  unitNames?: string[];
  onEdit: (id: string) => void;
  onNameClick?: (staff: {
    id: string;
    firstName: string;
    lastName: string;
  }) => void;
}) {
  if (staff.length === 0) {
    return (
      <div className="py-12 text-center">
        <p className="text-muted-foreground">No staff members found.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Import your staff roster from{" "}
          <a
            href="/setup"
            className="text-primary underline underline-offset-4"
          >
            Import / Export
          </a>{" "}
          to get started, or add staff manually using the button above.
        </p>
      </div>
    );
  }

  return (
    <ListTable>
      <ListHeader>
        <ListHead className="w-[24%] lg:w-[21%]">Name</ListHead>
        <ListHead>Home Unit</ListHead>
        <ListHead wide className="w-[15%]">
          Employment
        </ListHead>
        <ListHead className="w-[17%] lg:w-[15%]">
          <span className="inline-flex items-center gap-1">
            Level
            <InfoTip label="What do ICU competency levels mean?">
              {TERM_HELP.competency}
            </InfoTip>
          </span>
        </ListHead>
        <ListHead className="w-[24%]">Status</ListHead>
        <ListHead className="w-14">
          <span className="sr-only">Actions</span>
        </ListHead>
      </ListHeader>
      <ListBody>
        {staff.map((s) => (
          <ListRow key={s.id}>
            <ListCell on="who">
              <TwoLines
                main={
                  onNameClick ? (
                    <button
                      onClick={() => onNameClick(s)}
                      className="text-left hover:text-primary hover:underline"
                    >
                      {s.firstName} {s.lastName}
                    </button>
                  ) : (
                    <span>
                      {s.firstName} {s.lastName}
                    </span>
                  )
                }
                sub={roleLabel(s.role)}
                subOnCard={false}
              />
            </ListCell>
            <ListCell on="what">
              <TwoLines
                main={
                  <>
                    <span className="md:hidden">{roleLabel(s.role)}, </span>
                    {s.homeUnit || "—"}
                  </>
                }
                sub={
                  s.crossTrainedUnits?.length > 0 &&
                  `+${s.crossTrainedUnits.join(", ")}`
                }
              />
            </ListCell>
            <ListCell on="detail" wide>
              <TwoLines
                main={employmentLabels[s.employmentType] || s.employmentType}
                sub={`FTE ${s.fte}`}
              />
            </ListCell>
            <ListCell on="note" className="max-md:col-span-2 max-md:pr-16">
              <TwoLines
                main={
                  <span className="flex items-center gap-1">
                    <span className="md:hidden">Level</span>
                    {s.icuCompetencyLevel}/5
                    <span
                      className="inline-block h-2 rounded-full"
                      style={{
                        width: `${(s.icuCompetencyLevel / 5) * 32}px`,
                        backgroundColor: staffLevelColor(s.icuCompetencyLevel),
                      }}
                    />
                  </span>
                }
                sub={
                  s.isChargeNurseQualified && (
                    <span className="font-medium text-green-600">Charge</span>
                  )
                }
              />
            </ListCell>
            <StatusCell
              label={s.isActive ? "Active" : "Inactive"}
              variant={s.isActive ? "default" : "secondary"}
            >
              {s.isActive && isUnschedulable(s, unitNames) && (
                <Badge
                  variant="outline"
                  title={UNSCHEDULABLE_TOOLTIP}
                  className="border-amber-600 px-1 py-0 text-[10px] text-amber-700"
                >
                  No unit
                </Badge>
              )}
              {s.isActive && s.hourlyRate === null && (
                <Badge
                  variant="outline"
                  title="No hourly rate is set, so this person's hours are left out of labor cost."
                  className="border-amber-600 px-1 py-0 text-[10px] text-amber-700"
                >
                  No rate
                </Badge>
              )}
              {s.weekendExempt && (
                <Badge variant="outline" className="px-1 py-0 text-[10px]">
                  WE
                </Badge>
              )}
              {s.voluntaryFlexAvailable && (
                <Badge
                  variant="outline"
                  className="border-green-600 px-1 py-0 text-[10px] text-green-600"
                >
                  VTO
                </Badge>
              )}
            </StatusCell>
            <ListCell on="actions">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 print:hidden"
                onClick={() => onEdit(s.id)}
              >
                Edit
              </Button>
            </ListCell>
          </ListRow>
        ))}
      </ListBody>
    </ListTable>
  );
}
