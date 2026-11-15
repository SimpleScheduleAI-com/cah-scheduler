/**
 * /api/shift-definitions: hours always come from the two times (a typed value
 * is ignored), equal start and end is a 400, and a change of times on an
 * update recomputes the hours. One active day and one active night shift per
 * unit, no new evening or on-call rows without allowOtherTypes, and a shift
 * that schedules use cannot be changed or deleted under them. Scratch database through DATABASE_PATH, same
 * pattern as src/__tests__/import/census-bands-api.test.ts.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "units-api-test-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(
      `drizzle-kit push failed for template DB: ${push.stdout}\n${push.stderr}`,
    );
  }
}, 60_000);

beforeEach(() => {
  scratchDbPath = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratchDbPath);
  process.env.DATABASE_PATH = scratchDbPath;
});

afterEach(() => {
  for (const handle of openHandles) {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
  openHandles = [];
  process.env = { ...ORIGINAL_ENV };
});

afterAll(() => {
  fs.rmSync(baseDir, { recursive: true, force: true });
});

async function routes() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  // A shift's unit must name a stored unit.
  dbMod.db
    .insert(dbMod.schema.unit)
    .values([{ name: "ICU" }, { name: "ER" }])
    .run();
  const list = await import("@/app/api/shift-definitions/route");
  const one = await import("@/app/api/shift-definitions/[id]/route");
  return { list, one, db: dbMod.db, schema: dbMod.schema };
}

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/shift-definitions", {
    method,
    body: JSON.stringify(body),
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const SHIFT = {
  name: "Day Shift",
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  unit: "ICU",
};

describe("/api/shift-definitions hours", () => {
  it("POST computes durationHours from the times and ignores a typed value", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, durationHours: 99 }));
    expect(res.status).toBe(201);
    expect((await res.json()).durationHours).toBe(12);

    // another unit, since a unit has one active day shift
    const half = await list.POST(
      json("POST", {
        ...SHIFT,
        unit: "ER",
        endTime: "15:30",
        durationHours: 1,
      }),
    );
    expect((await half.json()).durationHours).toBe(8.5);

    const night = await list.POST(
      json("POST", {
        ...SHIFT,
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
      }),
    );
    expect((await night.json()).durationHours).toBe(12);
  });

  it("POST with equal start and end is a 400 and stores nothing", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, endTime: "07:00" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Start and end time cannot be the same.",
    );
    expect((await (await list.GET()).json()).length).toBe(0);
  });

  it("POST with a malformed time is a 400", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, startTime: "7am" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Enter times as HH:MM.");
  });

  it("PUT with new times recomputes durationHours, even when only one time is sent", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const changed = await one.PUT(
      json("PUT", { endTime: "15:30", durationHours: 3 }) as never,
      ctx(created.id),
    );
    const row = await changed.json();
    expect(row.startTime).toBe("07:00");
    expect(row.endTime).toBe("15:30");
    expect(row.durationHours).toBe(8.5);
  });

  it("PUT that does not touch the times leaves the hours alone, and ignores a typed value", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const renamed = await (
      await one.PUT(
        json("PUT", { name: "Early", durationHours: 3 }) as never,
        ctx(created.id),
      )
    ).json();
    expect(renamed.name).toBe("Early");
    expect(renamed.durationHours).toBe(12);
  });

  it("PUT that makes start equal end is a 400 and changes nothing", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const res = await one.PUT(
      json("PUT", { endTime: "07:00" }) as never,
      ctx(created.id),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Start and end time cannot be the same.",
    );
    const after = await (
      await one.GET(
        new Request("http://localhost/api/shift-definitions/x"),
        ctx(created.id),
      )
    ).json();
    expect(after.endTime).toBe("19:00");
    expect(after.durationHours).toBe(12);
  });
});

const ONE_PER_TYPE =
  "A unit has one day shift and one night shift. To change times, turn a shift off and add a new one.";
const NIGHT = {
  ...SHIFT,
  name: "Night Shift",
  shiftType: "night",
  startTime: "19:00",
  endTime: "07:00",
};

describe("/api/shift-definitions one day and one night shift per unit", () => {
  it("POST refuses a second active day or night shift for a unit with 409", async () => {
    const { list } = await routes();
    expect((await list.POST(json("POST", SHIFT))).status).toBe(201);
    const second = await list.POST(
      json("POST", { ...SHIFT, name: "Early", startTime: "06:00" }),
    );
    expect(second.status).toBe(409);
    expect((await second.json()).error).toBe(ONE_PER_TYPE);
    expect((await list.POST(json("POST", NIGHT))).status).toBe(201);
    const secondNight = await list.POST(
      json("POST", { ...NIGHT, name: "Late" }),
    );
    expect(secondNight.status).toBe(409);
    expect((await (await list.GET()).json()).length).toBe(2);
  });

  it("POST allows a new day shift once the old one is turned off, and in another unit", async () => {
    const { list, one } = await routes();
    const first = await (await list.POST(json("POST", SHIFT))).json();
    await one.PUT(json("PUT", { isActive: false }) as never, ctx(first.id));
    expect(
      (await list.POST(json("POST", { ...SHIFT, name: "New day" }))).status,
    ).toBe(201);
    expect(
      (await list.POST(json("POST", { ...SHIFT, unit: "ER" }))).status,
    ).toBe(201);
  });

  it("PUT refuses to turn on a shift while another of its type is active, and to change a shift to that type", async () => {
    const { list, one } = await routes();
    const old = await (await list.POST(json("POST", SHIFT))).json();
    await one.PUT(json("PUT", { isActive: false }) as never, ctx(old.id));
    await list.POST(json("POST", { ...SHIFT, name: "New day" }));
    const night = await (await list.POST(json("POST", NIGHT))).json();

    const turnOn = await one.PUT(
      json("PUT", { isActive: true }) as never,
      ctx(old.id),
    );
    expect(turnOn.status).toBe(409);
    expect((await turnOn.json()).error).toBe(ONE_PER_TYPE);

    const toDay = await one.PUT(
      json("PUT", { shiftType: "day" }) as never,
      ctx(night.id),
    );
    expect(toDay.status).toBe(409);
    expect((await toDay.json()).error).toBe(ONE_PER_TYPE);
  });

  it("PUT that leaves type and active alone is not refused", async () => {
    const { list, one } = await routes();
    const day = await (await list.POST(json("POST", SHIFT))).json();
    const res = await one.PUT(
      json("PUT", {
        name: "Renamed",
        isActive: true,
        shiftType: "day",
      }) as never,
      ctx(day.id),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).name).toBe("Renamed");
  });
});

describe("/api/shift-definitions evening and on-call", () => {
  const ON_CALL = {
    name: "On call",
    shiftType: "on_call",
    startTime: "07:00",
    endTime: "08:00",
    unit: "ICU",
  };

  it("POST refuses evening and on-call unless the request says allowOtherTypes", async () => {
    const { list } = await routes();
    const refused = await list.POST(json("POST", ON_CALL));
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe(
      "Choose Day or Night for this shift.",
    );
    const evening = await list.POST(
      json("POST", { ...ON_CALL, name: "Eve", shiftType: "evening" }),
    );
    expect(evening.status).toBe(400);
    expect((await (await list.GET()).json()).length).toBe(0);

    const allowed = await list.POST(
      json("POST", { ...ON_CALL, allowOtherTypes: true }),
    );
    expect(allowed.status).toBe(201);
    expect((await allowed.json()).shiftType).toBe("on_call");
  });

  it("POST with no shiftType, or an unknown one, is a 400", async () => {
    const { list } = await routes();
    for (const shiftType of [undefined, "swing"]) {
      const res = await list.POST(json("POST", { ...SHIFT, shiftType }));
      expect(res.status).toBe(400);
    }
  });

  it("POST with no unit is a 400 and stores nothing (no ICU fallback)", async () => {
    const { list } = await routes();
    for (const unit of [undefined, "", "   "]) {
      const res = await list.POST(json("POST", { ...SHIFT, unit }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Choose a unit for this shift.");
    }
    expect((await (await list.GET()).json()).length).toBe(0);
  });
});

describe("/api/shift-definitions shifts that schedules use", () => {
  /** A shift definition used by `n` schedules (two shift rows in the first). */
  async function usedShift(n: number) {
    const m = await routes();
    const def = await (await m.list.POST(json("POST", SHIFT))).json();
    for (let i = 0; i < n; i++) {
      const sched = m.db
        .insert(m.schema.schedule)
        .values({
          name: `S${i}`,
          startDate: "2026-12-07",
          endDate: "2026-12-13",
          unit: "ICU",
        })
        .returning()
        .get();
      for (const date of ["2026-12-07", "2026-12-08"]) {
        m.db
          .insert(m.schema.shift)
          .values({ scheduleId: sched.id, shiftDefinitionId: def.id, date })
          .run();
      }
    }
    return { ...m, def };
  }

  it("PUT refuses a change of times or type, counting distinct schedules", async () => {
    const { one, def } = await usedShift(2);
    const message =
      "This shift is used by 2 schedule(s), so its times and type cannot be changed. Turn it off and add a new shift with the new times.";
    for (const change of [
      { startTime: "08:00" },
      { endTime: "20:00" },
      { shiftType: "night" },
    ]) {
      const res = await one.PUT(json("PUT", change) as never, ctx(def.id));
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(message);
    }
  });

  it("PUT still allows name, charge flag, counts-toward-staffing and active, and unchanged times", async () => {
    const { one, def } = await usedShift(1);
    const res = await one.PUT(
      json("PUT", {
        name: "Renamed",
        requiresChargeNurse: false,
        countsTowardStaffing: false,
        isActive: false,
        startTime: "07:00",
        endTime: "19:00",
        shiftType: "day",
      }) as never,
      ctx(def.id),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: "Renamed",
      requiresChargeNurse: false,
      countsTowardStaffing: false,
      isActive: false,
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
    });
  });

  it("PUT may change the times of a shift no schedule uses", async () => {
    const { list, one } = await routes();
    const def = await (await list.POST(json("POST", SHIFT))).json();
    const res = await one.PUT(
      json("PUT", { startTime: "08:00", shiftType: "night" }) as never,
      ctx(def.id),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      startTime: "08:00",
      shiftType: "night",
      durationHours: 11,
    });
  });

  it("PUT with a null or malformed time is a 400, not a 500", async () => {
    const { one, def } = await usedShift(1);
    for (const change of [
      { startTime: null },
      { endTime: null },
      { startTime: "7am" },
      { endTime: 1900 },
    ]) {
      const res = await one.PUT(json("PUT", change) as never, ctx(def.id));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Enter times as HH:MM.");
    }
  });

  it("DELETE refuses a shift in use and keeps it; an unused one is deleted", async () => {
    const { list, one, def } = await usedShift(3);
    const res = await one.DELETE(
      new Request("http://localhost/api/shift-definitions/x"),
      ctx(def.id),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      "This shift is used by 3 schedule(s) and cannot be deleted. Turn it off instead.",
    );
    expect((await (await list.GET()).json()).length).toBe(1);

    const free = await (
      await list.POST(json("POST", { ...NIGHT, unit: "ER" }))
    ).json();
    const ok = await one.DELETE(
      new Request("http://localhost/api/shift-definitions/x"),
      ctx(free.id),
    );
    expect(ok.status).toBe(200);
    expect((await (await list.GET()).json()).length).toBe(1);
  });
});

describe("/api/shift-definitions stores the unit under the unit's own name", () => {
  it("POST of icu for a unit named ICU stores ICU", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, unit: " icu " }));
    expect(res.status).toBe(201);
    expect((await res.json()).unit).toBe("ICU");
  });

  it('POST for a unit that does not exist is a 400 `No unit named "X".` and stores nothing', async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, unit: "PACU" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'No unit named "PACU".' });
    expect((await (await list.GET()).json()).length).toBe(0);
  });

  it("PUT resolves the unit the same way, refuses an unknown one, and accepts the unit it already has", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const moved = await one.PUT(
      json("PUT", { unit: "er" }) as never,
      ctx(created.id),
    );
    expect(moved.status).toBe(200);
    expect((await moved.json()).unit).toBe("ER");

    const unknown = await one.PUT(
      json("PUT", { unit: "PACU" }) as never,
      ctx(created.id),
    );
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: 'No unit named "PACU".' });

    const same = await one.PUT(
      json("PUT", { unit: "ER", name: "Renamed" }) as never,
      ctx(created.id),
    );
    expect(same.status).toBe(200);
    expect((await same.json()).unit).toBe("ER");
  });
});
