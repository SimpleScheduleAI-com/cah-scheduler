"use client";

import { flagName, flagSentence } from "@/lib/schedules/flag-names";
import { publishGate } from "@/lib/schedules/publish-gate";
import {
  RULES_AND_GAPS,
  shiftIssuesWords,
} from "@/lib/schedules/publish-wording";
import { useHarmlessFocus } from "@/components/schedule/use-harmless-focus";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, AlertCircle } from "lucide-react";
import { formatDay } from "@/lib/date/display";

interface RuleViolation {
  ruleId: string;
  ruleName: string;
  ruleType: "hard" | "soft";
  shiftId: string;
  staffId?: string;
  description: string;
  penaltyScore?: number;
}

interface ShiftData {
  id: string;
  date: string;
  shiftType: string;
  name: string;
  requiredStaffCount: number;
  requiresChargeNurse: boolean;
  actualCensus: number | null;
  acuityLevel?: "blue" | "green" | "yellow" | "red" | null;
}

interface ShiftViolationsModalProps {
  open: boolean;
  onClose: () => void;
  shift: ShiftData | null;
  violations: RuleViolation[];
  published: boolean;
  /** Issues that lock Publish on the whole schedule. */
  locks: number;
}

export function ShiftViolationsModal({
  open,
  onClose,
  shift,
  violations,
  published,
  locks,
}: ShiftViolationsModalProps) {
  const focus = useHarmlessFocus();
  if (!shift) return null;

  const hardViolations = violations.filter((v) => v.ruleType === "hard");
  const words = shiftIssuesWords(publishGate(hardViolations), published, locks);
  // All soft violations — shift-specific (e.g. preference match) and schedule-wide (e.g. overtime,
  // consecutive weekends) are shown together; schedule-wide items carry a "Schedule-wide" badge.
  const softViolations = violations.filter((v) => v.ruleType === "soft");

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        {...focus.content}
        className="max-w-lg max-h-[80vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle
            {...focus.heading}
            className="flex items-center gap-2 outline-none"
          >
            <AlertTriangle
              className={`h-5 w-5 ${hardViolations.length > 0 ? "text-red-500" : "text-yellow-500"}`}
            />
            Shift Issues
          </DialogTitle>
          <p className="text-sm text-muted-foreground">
            {formatDay(shift.date)},{" "}
            {shift.shiftType === "day" ? "Day Shift" : "Night Shift"}
          </p>
        </DialogHeader>

        <div className="space-y-4">
          {/* Hard Rule Violations */}
          {hardViolations.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3">
              <div className="mb-2 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-red-600" />
                <span className="font-medium text-red-800">
                  {RULES_AND_GAPS} ({hardViolations.length})
                </span>
                <Badge variant="destructive" className="ml-auto">
                  {words.badge}
                </Badge>
              </div>
              <p className="mb-2 text-xs text-red-700">{words.text}</p>
              <ul className="space-y-2">
                {hardViolations.map((v, idx) => (
                  <li
                    key={idx}
                    className="rounded bg-white p-2 text-sm shadow-sm"
                  >
                    <div className="font-medium text-red-900">
                      {flagName(v.ruleName)}
                    </div>
                    <div className="text-red-700">
                      {flagSentence(v.description)}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Soft Rule Violations */}
          {softViolations.length > 0 && (
            <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-3">
              <div className="mb-2 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-yellow-600" />
                <span className="font-medium text-yellow-800">
                  Fairness Flags ({softViolations.length})
                </span>
                <Badge
                  variant="outline"
                  className="ml-auto border-yellow-600 text-yellow-700"
                >
                  Preferences
                </Badge>
              </div>
              <p className="mb-2 text-xs text-yellow-700">
                These do not break a rule. They are fairness and preference
                points worth a look.
              </p>
              <ul className="space-y-2">
                {softViolations.map((v, idx) => (
                  <li
                    key={idx}
                    className="rounded bg-white p-2 text-sm shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-yellow-900">
                        {flagName(v.ruleName)}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {!v.shiftId && (
                          <Badge
                            variant="outline"
                            className="text-xs border-yellow-500 text-yellow-700"
                          >
                            Schedule-wide
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="text-yellow-700">
                      {flagSentence(v.description)}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* No violations */}
          {hardViolations.length === 0 && softViolations.length === 0 && (
            <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-center">
              <span className="text-green-800">
                No issues found for this shift.
              </span>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
