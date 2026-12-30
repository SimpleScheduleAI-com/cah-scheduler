/**
 * A generation run can be seen from outside while it goes (1.41.10). The
 * builds are synchronous work in the web server's own process; between them the
 * job used to give the event loop one turn, and no answer over the network fits
 * in one turn: every status poll, and the page itself, waited for the whole run.
 *
 * So the polls here go over a real connection to a server in this process, as
 * in the app: a mocked answer would hide exactly this.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  TODAY,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 600_000 });
useScratchDatabase();

const TWO_WEEKS = { start: "2026-11-23", end: "2026-12-06" };
const EIGHT_WEEKS = { start: "2026-11-23", end: "2027-01-17" };

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** The two routes the page uses, behind a real connection. */
async function serve(): Promise<string> {
  const generate = await import("@/app/api/scenarios/generate/route");
  const status = await import("@/app/api/scenarios/generate/status/route");
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const url = `http://localhost${req.url}`;
    const answer =
      req.method === "POST"
        ? await generate.POST(new Request(url, { method: "POST", body }))
        : await status.GET(new Request(url));
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(await answer.text());
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

it("asked which run is under way: the one at work, else the next in line, else none", async () => {
  await importWorkbook(buildSampleWorkbook(TODAY));
  const { db } = await import("@/db");
  const { generationJob } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { createGroupJobs } = await import("@/lib/engine/scheduler/group");
  const { GET } = await import("@/app/api/scenarios/generate/status/route");
  const ask = async () =>
    (await (await GET(new Request("http://localhost/x?active=1"))).json()).run;
  const set = (jobId: string, status: "running" | "completed") =>
    db
      .update(generationJob)
      .set({ status, startedAt: new Date().toISOString() })
      .where(eq(generationJob.id, jobId))
      .run();
  expect(await ask()).toBeNull();
  // Left by a server that stopped: nobody works on it.
  const icu = await createScheduleForUnit("ICU", TWO_WEEKS);
  db.insert(generationJob)
    .values({
      scheduleId: icu,
      status: "running",
      startedAt: "2026-01-01T00:00:00.000Z",
    })
    .run();
  expect(await ask()).toBeNull();

  const medSurg = await createScheduleForUnit("Med-Surg", TWO_WEEKS);
  const [first, second] = createGroupJobs([medSurg, icu]);
  expect(await ask()).toEqual(first);
  set(second.jobId, "running");
  expect(await ask()).toEqual(second);
  set(second.jobId, "completed");
  set(first.jobId, "completed");
  expect(await ask()).toBeNull();
});

describe("a run while it goes", () => {
  it("the click is answered before the first build, and every build is seen", async () => {
    await importWorkbook(buildSampleWorkbook(TODAY));
    const scheduleId = await createScheduleForUnit("ICU", TWO_WEEKS);
    const at = await serve();

    const posted = await fetch(`${at}/api/scenarios/generate`, {
      method: "POST",
      body: JSON.stringify({ scheduleId }),
    });
    const { jobId } = await posted.json();
    const look = async () =>
      (
        await fetch(`${at}/api/scenarios/generate/status?jobId=${jobId}`)
      ).json();

    const first = await look();
    expect(first.status).toBe("running");
    expect(["Reading staff and shifts", "Building schedule 1 of 5"]).toContain(
      first.currentPhase,
    );

    const seen = new Set<string>([first.currentPhase]);
    let last = first;
    while (last.status === "running") {
      last = await look();
      seen.add(last.currentPhase);
      expect(last.runningSeconds).toBeGreaterThanOrEqual(0);
    }
    expect(last).toMatchObject({ status: "completed", progress: 100 });
    for (const n of [1, 2, 3, 4, 5])
      expect([...seen]).toContain(`Building schedule ${n} of 5`);
  });
});

it("an 8-week schedule: the same seed gives the same schedule, whatever is asked of the server meanwhile", async () => {
  const body = await importWorkbook(buildSampleWorkbook(TODAY));
  const { sqlite } = await import("@/db");
  const made = (scheduleId: string) => ({
    people: sqlite
      .prepare(
        "SELECT shift_id, staff_id, is_charge_nurse, is_overtime FROM assignment WHERE schedule_id = ? ORDER BY shift_id, staff_id",
      )
      .all(scheduleId),
    options: sqlite
      .prepare(
        "SELECT name, assignment_snapshot, overall_score FROM scenario WHERE schedule_id = ? ORDER BY name",
      )
      .all(scheduleId),
  });
  const { scheduleId } = await generateForUnit("ICU", 5, EIGHT_WEEKS, body);
  const first = made(scheduleId);
  expect(first.people.length).toBeGreaterThan(100);

  const { GET } = await import("@/app/api/scenarios/generate/group/route");
  let asked = 0;
  const meanwhile = setInterval(() => {
    asked++;
    void GET(new Request(`http://localhost/x?scheduleId=${scheduleId}`));
  }, 5);
  await generateForUnit("ICU", 5, EIGHT_WEEKS, body, scheduleId);
  clearInterval(meanwhile);
  expect(asked).toBeGreaterThan(4);
  expect(made(scheduleId)).toEqual(first);
});
