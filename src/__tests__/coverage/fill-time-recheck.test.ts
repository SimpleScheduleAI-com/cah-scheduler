/**
 * The list a manager looks at can be hours old when "Approve" or "Assign" is
 * pressed: two managers working in parallel is normal at shift change. Every
 * save asks the rules again and refuses with 422 when the answer has changed.
 * Runs on a scratch database (until 1.32.2: on a mocked one). Every single rule
 * is covered in fill-rules.test.ts; this file is about the time gap.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { WRITE_PATHS, day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

describe.each(WRITE_PATHS)("rules asked again at save: %s", (path) => {
  it("the nurse was given an overlapping shift after the list was made", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    const place = w.put("out", day(4));
    const vacancy = w.vacate(path, place);
    w.put("ann", day(4)); // another manager, in the meantime
    const before = w.snapshot();

    const res = await w.fillBy(path, vacancy, "ann");
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/ann Test/);
    expect(w.snapshot()).toEqual(before);
  });

  it("nothing changed in the meantime: the fill goes through", async () => {
    const w = await fillWorld();
    w.person("out");
    w.person("ann");
    const vacancy = w.vacate(path, w.put("out", day(4)));
    expect((await w.fillBy(path, vacancy, "ann")).status).toBe(200);
  });
});
