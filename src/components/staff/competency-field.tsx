import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LEVEL_HELP } from "@/lib/staffing/competency-level";

const DESCRIPTIONS: Record<number, string> = {
  1: "Novice/Orientee - Requires preceptor",
  2: "Advanced Beginner - No ICU/ER alone",
  3: "Competent - Standard ICU/ER load",
  4: "Proficient - Trauma Ready, TNCC",
  5: "Expert - Charge/Preceptor qualified",
};

/** The level in the staff form; nothing is chosen for a new staff member. */
export function CompetencyField({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (level: number) => void;
}) {
  return (
    <div>
      <Label htmlFor="competency">ICU Competency Level</Label>
      <Select
        value={value === null ? "" : String(value)}
        onValueChange={(v) => onChange(parseInt(v))}
      >
        <SelectTrigger id="competency" aria-describedby="competency-help">
          <SelectValue placeholder="Choose a level" />
        </SelectTrigger>
        <SelectContent>
          {[1, 2, 3, 4, 5].map((level) => (
            <SelectItem key={level} value={String(level)}>
              Level {level}: {DESCRIPTIONS[level]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id="competency-help" className="mt-1 text-xs text-muted-foreground">
        {LEVEL_HELP}
      </p>
    </div>
  );
}
