"use client";

import { patientsText } from "@/lib/units/words";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { TableCell } from "@/components/ui/table";
import { errorTextFrom } from "@/lib/api-error";

/** A census band as the API returns it. Night numbers: null = same as day. */
export interface CensusBand {
  id: string;
  name: string;
  unit: string;
  color: "blue" | "green" | "yellow" | "red";
  minPatients: number;
  maxPatients: number;
  requiredRNs: number;
  requiredLPNs: number;
  requiredCNAs: number;
  requiredRNsNight: number | null;
  requiredLPNsNight: number | null;
  requiredCNAsNight: number | null;
  requiredChargeNurses: number;
  patientToNurseRatio: string;
  isActive: boolean;
}

export const CENSUS_TIER_DOT: Record<string, string> = {
  blue: "bg-blue-500",
  green: "bg-green-500",
  yellow: "bg-yellow-500",
  red: "bg-red-500",
};

export const CENSUS_TIER_LABEL: Record<string, string> = {
  blue: "Blue — Low Census",
  green: "Green — Normal",
  yellow: "Yellow — Elevated",
  red: "Red — Critical",
};

export function BandTierLabel({ band }: { band: CensusBand }) {
  return (
    <span className="flex items-center gap-2">
      <span
        className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
          CENSUS_TIER_DOT[band.color] ?? "bg-gray-400"
        }`}
      />
      {CENSUS_TIER_LABEL[band.color] ?? band.name}
    </span>
  );
}

/**
 * The one band edit form's state: which band is open, its draft, saving, and
 * the API's error when a save is rejected (the form stays open). Saves go
 * through PUT /api/census-bands with the band's id only, so a band of one
 * unit can never change another unit's.
 */
export function useBandEditor(onSaved: () => void) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<CensusBand> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function start(band: CensusBand) {
    setEditingId(band.id);
    setDraft({ ...band });
    setError(null);
  }

  function cancel() {
    setEditingId(null);
    setDraft(null);
    setError(null);
  }

  async function save() {
    if (!draft || !editingId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/census-bands", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editingId, ...draft }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(
          errorTextFrom(
            body,
            "The band could not be saved. Check the numbers and try again.",
          ),
        );
        return;
      }
      setEditingId(null);
      setDraft(null);
      onSaved();
    } catch {
      setError("The band could not be saved. Check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return { editingId, draft, setDraft, saving, error, start, cancel, save };
}

type BandDraftSetter = React.Dispatch<
  React.SetStateAction<Partial<CensusBand> | null>
>;

type DayField = "requiredRNs" | "requiredLPNs" | "requiredCNAs";
const DAY_TO_NIGHT = {
  requiredRNs: "requiredRNsNight",
  requiredLPNs: "requiredLPNsNight",
  requiredCNAs: "requiredCNAsNight",
} as const;

/**
 * The edit cells of one band row: patient range, day RN / LVN / CNA, night
 * RN / LVN / CNA (blank = same as day), and, when `showExtras`, charge nurses
 * and ratio. Shared by Rules → Census Bands and the Units page.
 */
export function BandEditCells({
  band,
  draft,
  setDraft,
  showExtras,
}: {
  band: CensusBand;
  draft: Partial<CensusBand> | null;
  setDraft: BandDraftSetter;
  showExtras: boolean;
}) {
  return (
    <>
      <TableCell className="px-1">
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min={0}
            className="w-13 h-7 px-1.5 text-sm"
            value={draft?.minPatients ?? band.minPatients}
            onChange={(e) =>
              setDraft((d) => ({ ...d, minPatients: Number(e.target.value) }))
            }
          />
          <span className="text-muted-foreground">–</span>
          <Input
            type="number"
            min={0}
            className="w-13 h-7 px-1.5 text-sm"
            value={draft?.maxPatients ?? band.maxPatients}
            onChange={(e) =>
              setDraft((d) => ({ ...d, maxPatients: Number(e.target.value) }))
            }
          />
        </div>
      </TableCell>
      {(Object.keys(DAY_TO_NIGHT) as DayField[]).map((field) => (
        <TableCell key={field} className="px-1">
          <Input
            type="number"
            step={1}
            min={0}
            className="w-13 h-7 px-1.5 text-sm"
            value={draft?.[field] ?? band[field]}
            onChange={(e) =>
              setDraft((d) => ({ ...d, [field]: Number(e.target.value) }))
            }
          />
        </TableCell>
      ))}
      {(Object.keys(DAY_TO_NIGHT) as DayField[]).map((field) => {
        const nightField = DAY_TO_NIGHT[field];
        return (
          <TableCell key={nightField} className="px-1">
            <Input
              type="number"
              step={1}
              min={0}
              className="w-13 h-7 px-1.5 text-sm"
              placeholder={String(draft?.[field] ?? band[field])}
              value={draft?.[nightField] ?? ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  [nightField]:
                    e.target.value === "" ? null : Number(e.target.value),
                }))
              }
            />
          </TableCell>
        );
      })}
      {showExtras && (
        <>
          <TableCell className="px-1">
            <Input
              type="number"
              min={0}
              className="w-13 h-7 px-1.5 text-sm"
              value={draft?.requiredChargeNurses ?? band.requiredChargeNurses}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  requiredChargeNurses: Number(e.target.value),
                }))
              }
            />
          </TableCell>
          <TableCell className="px-1">
            <Input
              type="text"
              className="w-13 h-7 px-1.5 text-sm"
              value={draft?.patientToNurseRatio ?? band.patientToNurseRatio}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  patientToNurseRatio: e.target.value,
                }))
              }
            />
          </TableCell>
        </>
      )}
    </>
  );
}

/**
 * The read-only cells of one band row, in the same columns as BandEditCells.
 * A blank night number is shown as the day number in muted text.
 */
export function BandViewCells({ band }: { band: CensusBand }) {
  return (
    <>
      <TableCell>{patientsText(band.minPatients, band.maxPatients)}</TableCell>
      <TableCell>{band.requiredRNs}</TableCell>
      <TableCell>{band.requiredLPNs}</TableCell>
      <TableCell>{band.requiredCNAs}</TableCell>
      {(
        [
          [band.requiredRNsNight, band.requiredRNs],
          [band.requiredLPNsNight, band.requiredLPNs],
          [band.requiredCNAsNight, band.requiredCNAs],
        ] as const
      ).map(([night, day], i) => (
        <TableCell
          key={i}
          className={night === null ? "text-muted-foreground" : undefined}
        >
          {night ?? day}
        </TableCell>
      ))}
    </>
  );
}
