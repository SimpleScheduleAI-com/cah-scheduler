/**
 * Everything the app holds and shows of one schedule, for comparing it before and
 * after an option is applied. Left out, because applying is itself an event: row ids,
 * times of writing, the source of a row ("generated" or "option applied"), the
 * dashboard's list of recent changes, and "draft" against "rejected" on the option
 * that is not applied.
 */

/** A route's answer, without going through a server. */
async function read(
  route: { GET: (...args: never[]) => Promise<Response> | Response },
  path: string,
  id?: string,
) {
  const res = await (
    route.GET as (
      r: Request,
      p: { params: Promise<{ id: string }> },
    ) => Promise<Response>
  )(new Request(`http://localhost/api/${path}`), {
    params: Promise.resolve({ id: id ?? "" }),
  });
  if (res.status !== 200) throw new Error(`${path}: ${res.status}`);
  return res;
}

const WRITTEN_ANEW = new Set([
  "createdAt",
  "updatedAt",
  "assignmentSource",
  "recentAudit",
]);

export async function wholeState(scheduleId: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const rows = db
    .select()
    .from(s.assignment)
    .where(eq(s.assignment.scheduleId, scheduleId))
    .all();
  // An assignment's id is new each time: "shift nurse" in its place.
  const nameOf = new Map(rows.map((r) => [r.id, `${r.shiftId} ${r.staffId}`]));
  const plain = <T>(value: T): T =>
    JSON.parse(
      JSON.stringify(value, (key, v) =>
        WRITTEN_ANEW.has(key)
          ? undefined
          : typeof v === "string"
            ? (nameOf.get(v) ?? v)
            : v,
      ),
    );

  const json = async (
    route: Parameters<typeof read>[0],
    path: string,
    id?: string,
  ) => (await read(route, path, id)).json();
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const XLSX = await import("xlsx");
  const book = XLSX.read(
    Buffer.from(
      await (
        await read(
          await import("@/app/api/schedules/[id]/export/route"),
          "export",
          scheduleId,
        )
      ).arrayBuffer(),
    ),
    { type: "buffer" },
  );
  const { loadLeaderSummary } = await import("@/lib/leader/leader-summary");
  const dates = db
    .select()
    .from(s.schedule)
    .where(eq(s.schedule.id, scheduleId))
    .get()!;
  const nurses = [...new Set(rows.map((r) => r.staffId))].sort();
  const calendars: Record<string, unknown> = {};
  for (const id of nurses)
    calendars[id] = await json(
      await import("@/app/api/staff/[id]/schedule/route"),
      `staff?startDate=${dates.startDate}&endDate=${dates.endDate}`,
      id,
    );
  const cards = await json(
    await import("@/app/api/scenarios/route"),
    `scenarios?scheduleId=${scheduleId}`,
  );
  return plain({
    rows,
    flags: evaluateSchedule(scheduleId),
    page: await json(
      await import("@/app/api/schedules/[id]/route"),
      "schedule",
      scheduleId,
    ),
    dollars: await json(
      await import("@/app/api/schedules/[id]/cost/route"),
      "cost",
      scheduleId,
    ),
    cards: cards.map((c: { status: string }) => ({
      ...c,
      status: c.status === "selected" ? "selected" : "not selected",
    })),
    analytics: await json(
      await import("@/app/api/analytics/route"),
      `analytics?scheduleId=${scheduleId}`,
    ),
    leader: loadLeaderSummary().periods.map((p) => loadLeaderSummary(p.key)),
    dashboard: await json(await import("@/app/api/dashboard/route"), "dash"),
    toDo: await json(await import("@/app/api/queue/route"), "queue"),
    excel: Object.fromEntries(
      book.SheetNames.map((n) => [
        n,
        XLSX.utils.sheet_to_json(book.Sheets[n], { header: 1 }),
      ]),
    ),
    calendars,
    holidayLedger: db
      .select()
      .from(s.staffHolidayAssignment)
      .all()
      .map(({ staffId, holidayName, year, shiftId, assignmentId }) => ({
        staffId,
        holidayName,
        year,
        shiftId,
        assignmentId,
      }))
      // A set, one row per nurse, holiday and year; no page reads its order.
      .sort((a, b) =>
        `${a.staffId} ${a.holidayName} ${a.year}` <
        `${b.staffId} ${b.holidayName} ${b.year}`
          ? -1
          : 1,
      ),
  });
}

export type WholeState = Awaited<ReturnType<typeof wholeState>>;

/** Every place where two states differ: "rows.3.isFloat: true -> false". */
export function differences(
  before: unknown,
  after: unknown,
  at = "",
): string[] {
  if (
    before &&
    after &&
    typeof before === "object" &&
    typeof after === "object"
  )
    return [
      ...new Set([...Object.keys(before), ...Object.keys(after)]),
    ].flatMap((k) =>
      differences(
        (before as Record<string, unknown>)[k],
        (after as Record<string, unknown>)[k],
        at ? `${at}.${k}` : k,
      ),
    );
  return before === after
    ? []
    : [`${at}: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`];
}

/** Applies an option through the real route. */
export async function applyOption(option: { id: string }, reason?: string) {
  const { PUT } = await import("@/app/api/scenarios/[id]/route");
  const res = await PUT(
    new Request(`http://localhost/api/scenarios/${option.id}`, {
      method: "PUT",
      body: JSON.stringify({ action: "apply", reason }),
    }),
    { params: Promise.resolve({ id: option.id }) },
  );
  const body = await res.json();
  if (res.status !== 200) throw new Error(JSON.stringify(body));
  return body as { complianceIssues: number | null };
}
