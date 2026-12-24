import { avatarColorClass } from "@/components/ui/avatar";
import { GRID_BORDER } from "@/components/schedule/grid-colors";

const roleDots = [
  { label: "RN", color: avatarColorClass("RN") },
  { label: "LVN", color: avatarColorClass("LVN") },
  { label: "CNA", color: avatarColorClass("CNA") },
  { label: "Agency", color: avatarColorClass("RN", true) },
];

const borders = [
  { label: "Rule broken", border: GRID_BORDER.ruleBroken },
  { label: "Fairness flag", border: GRID_BORDER.fairnessFlag },
  { label: "Extra staff", border: GRID_BORDER.extraStaff },
  { label: "Fully staffed", border: GRID_BORDER.fullyStaffed },
  {
    label: "Short or no charge nurse",
    border: GRID_BORDER.shortOrNoCharge,
  },
  { label: "Empty", border: GRID_BORDER.empty },
];

/** One compact, wrapping key to the colours in the schedule grid. */
export function GridLegend() {
  return (
    <div
      aria-label="Colour key for the schedule grid"
      className="mb-3 flex print:hidden flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {roleDots.map((d) => (
        <span key={d.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`inline-block h-2.5 w-2.5 rounded-full ${d.color}`}
          />
          {d.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-blue-500"
          aria-hidden="true"
        >
          <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
        </svg>
        Charge nurse
      </span>
      {borders.map((b) => (
        <span key={b.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`inline-block h-3 w-3 rounded-sm border-2 bg-card ${b.border}`}
          />
          {b.label}
        </span>
      ))}
    </div>
  );
}
