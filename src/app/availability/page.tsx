"use client";

import { useEffect, useState, useCallback } from "react";
import { countOf } from "@/lib/text/count";
import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InfoTip, TERM_HELP } from "@/components/ui/info-tip";
import { RecordAvailabilityDialog } from "@/components/prn-availability/record-availability-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchJson } from "@/lib/fetch-json";
import { parseDbTime } from "@/lib/date/db-time";
import { formatDateAs } from "@/lib/date/display";
import { isWeekend as isWeekendDate } from "@/lib/date/week";

interface PRNAvailability {
  id: string;
  staffId: string;
  staffFirstName: string | null;
  staffLastName: string | null;
  scheduleId: string;
  availableDates: string[];
  notes: string | null;
  submittedAt: string | null;
  createdAt: string;
}

interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  employmentType: string;
  role: string;
  homeUnit: string | null;
}

/** Somebody with no date offered from `from` to `to`, counted by the server. */
interface MissingPerson {
  id: string;
  firstName: string;
  lastName: string;
  from: string;
  to: string;
}

export default function AvailabilityPage() {
  const [availability, setAvailability] = useState<PRNAvailability[]>([]);
  const [prnStaff, setPrnStaff] = useState<StaffMember[]>([]);
  const [missingSubmissions, setMissing] = useState<MissingPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Record-availability dialog state (the shared dialog owns the form).
  const [open, setOpen] = useState(false);
  const [preselectedStaffId, setPreselectedStaffId] = useState<
    string | undefined
  >(undefined);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [availData, staffData, missing] = await Promise.all([
        fetchJson<PRNAvailability[]>("/api/prn-availability"),
        fetchJson<StaffMember[]>("/api/staff"),
        fetchJson<MissingPerson[]>("/api/prn-availability/missing"),
      ]);
      setAvailability(availData);
      setMissing(missing);
      setPrnStaff(staffData.filter((s) => s.employmentType === "per_diem"));
    } catch {
      setLoadError(
        "Couldn't load availability. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Open the dialog, optionally pre-selecting a nurse (from a Missing banner
  // chip). The dialog pre-loads any availability they already have on file.
  function openDialog(staffId?: string) {
    setPreselectedStaffId(staffId);
    setOpen(true);
  }

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">
            <span className="inline-flex items-center gap-2">
              PRN Availability
              <InfoTip label="What does PRN mean?">{TERM_HELP.prn}</InfoTip>
            </span>
          </h1>
          <p className="mt-1 text-muted-foreground">
            View availability submitted by per diem (PRN) staff for scheduling
          </p>
        </div>
        <Button onClick={() => openDialog()}>
          <CalendarPlus className="size-4" />
          Record availability
        </Button>
      </div>

      {missingSubmissions.length > 0 && (
        <Card className="mb-6 border-yellow-500">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg text-yellow-600">
              Missing Submissions
            </CardTitle>
            <CardDescription>
              These PRN staff have offered no date for the coming schedule
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {missingSubmissions.map((s) => (
                <Button
                  key={s.id}
                  variant="outline"
                  size="sm"
                  onClick={() => openDialog(s.id)}
                >
                  <CalendarPlus className="size-3.5" />
                  {s.firstName} {s.lastName} ({formatDateAs(s.from, "MMM d")} –{" "}
                  {formatDateAs(s.to, "MMM d")})
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Submitted Availability</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={fetchData}>
                Try again
              </Button>
            </div>
          ) : availability.length === 0 ? (
            <p className="text-muted-foreground">
              No availability submissions yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff Member</TableHead>
                  <TableHead>Available Days</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead>Submitted</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {availability.map((avail) => (
                  <TableRow key={avail.id}>
                    <TableCell className="font-medium">
                      {avail.staffFirstName} {avail.staffLastName}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="secondary">
                          {countOf(avail.availableDates.length, "day")}
                        </Badge>
                        <span className="text-sm text-muted-foreground">
                          {avail.availableDates.slice(0, 3).join(", ")}
                          {avail.availableDates.length > 3 && "..."}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-40 break-words whitespace-normal">
                      {avail.notes || "—"}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {parseDbTime(avail.submittedAt)?.toLocaleDateString() ??
                        "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Availability Calendar</CardTitle>
          <CardDescription>Visual overview of PRN availability</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4">
            {availability.map((avail) => (
              <div key={avail.id} className="border rounded-lg p-4">
                <h4 className="font-medium mb-2">
                  {avail.staffFirstName} {avail.staffLastName}
                </h4>
                <div className="flex flex-wrap gap-1">
                  {avail.availableDates.map((date) => {
                    const isWeekend = isWeekendDate(date);
                    return (
                      <Badge
                        key={date}
                        variant={isWeekend ? "default" : "outline"}
                        className="text-xs"
                      >
                        {formatDateAs(date, "EEE, MMM d")}
                      </Badge>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <RecordAvailabilityDialog
        open={open}
        onOpenChange={setOpen}
        staff={prnStaff}
        preselectedStaffId={preselectedStaffId}
        onSaved={fetchData}
      />
    </div>
  );
}
