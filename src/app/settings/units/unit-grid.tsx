"use client";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableActionsCell,
  TableActionsHead,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BandEditCells,
  BandTierLabel,
  BandViewCells,
  useBandEditor,
  type CensusBand,
} from "@/components/census/band-editor";
import { roleLabel } from "@/lib/staffing/labels";

/** The Staffing grid section of a unit card: the unit's census bands. */
export function UnitGrid({
  bands,
  onChanged,
}: {
  bands: CensusBand[];
  onChanged: () => void;
}) {
  const editor = useBandEditor(onChanged);
  const sorted = bands.slice().sort((a, b) => a.minPatients - b.minPatients);

  return (
    <div className="border-t pt-4 mt-4">
      <h3 className="mb-1 font-medium">Staffing grid</h3>
      <p className="mb-2 text-xs text-muted-foreground">
        How many staff each shift needs at each patient count. Night: blank =
        same as day.
      </p>
      {sorted.length === 0 ? (
        <p className="text-sm text-destructive">
          No staffing grid yet for this unit.
        </p>
      ) : (
        <>
          {editor.error && (
            <p role="alert" className="mb-2 text-sm text-destructive">
              {editor.error}
            </p>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead rowSpan={2}>Tier</TableHead>
                <TableHead rowSpan={2}>Patients</TableHead>
                <TableHead colSpan={3} className="text-center">
                  Day
                </TableHead>
                <TableHead colSpan={3} className="text-center">
                  Night
                </TableHead>
                <TableActionsHead rowSpan={2} />
              </TableRow>
              <TableRow>
                <TableHead>RN</TableHead>
                <TableHead>{roleLabel("LPN")}</TableHead>
                <TableHead>CNA</TableHead>
                <TableHead>RN</TableHead>
                <TableHead>{roleLabel("LPN")}</TableHead>
                <TableHead>CNA</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((b) => {
                const isEditing = editor.editingId === b.id;
                return (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">
                      <BandTierLabel band={b} />
                    </TableCell>
                    {isEditing ? (
                      <>
                        <BandEditCells
                          band={b}
                          draft={editor.draft}
                          setDraft={editor.setDraft}
                          showExtras={false}
                        />
                        <TableActionsCell>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              onClick={editor.save}
                              disabled={editor.saving}
                            >
                              {editor.saving ? "Saving…" : "Save"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={editor.cancel}
                            >
                              Cancel
                            </Button>
                          </div>
                        </TableActionsCell>
                      </>
                    ) : (
                      <>
                        <BandViewCells band={b} />
                        <TableActionsCell>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => editor.start(b)}
                            disabled={editor.editingId !== null}
                          >
                            Edit
                          </Button>
                        </TableActionsCell>
                      </>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </>
      )}
    </div>
  );
}
