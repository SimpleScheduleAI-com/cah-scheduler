/**
 * scripts/start.mjs, the process Railway runs. It is copied next to a stand-in
 * drizzle-kit and next, so nothing real is pushed or served.
 *
 * Railway calls a deployment "crashed" when its process ends non-zero, and it
 * stops the old one with SIGTERM at every deploy: a requested stop must end 0,
 * anything else must keep its own code.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const repo = process.cwd();
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-launcher-"));
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.copyFileSync(
    path.join(repo, "scripts/start.mjs"),
    path.join(dir, "scripts/start.mjs"),
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const script = (file: string, body: string) => {
  const full = path.join(dir, "node_modules", file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
};
const push = (body = "") =>
  script(
    "drizzle-kit/bin.cjs",
    `console.log("push " + process.argv.slice(2)); ${body}`,
  );
const next = (body: string) =>
  script(
    "next/dist/bin/next",
    `console.log("next " + process.argv.slice(2) + " pid=" + process.pid + ";"); ${body}`,
  );
const RUN = "setInterval(() => {}, 1000);";

/** Runs the launcher; `onOutput` sees all output so far, each time it grows. */
function launch(
  onOutput: (out: string, kill: (s: NodeJS.Signals) => void) => void = () => {},
  args: string[] = [],
) {
  return new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    out: string;
  }>((resolve) => {
    // Another folder as cwd: the launcher must find the project itself.
    const p = spawn(
      process.execPath,
      [path.join(dir, "scripts/start.mjs"), ...args],
      { cwd: os.tmpdir() },
    );
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
      onOutput(out, (s) => p.kill(s));
    });
    p.on("close", (code, signal) => resolve({ code, signal, out }));
  });
}
const once = (text: string, act: (out: string) => void) => {
  let done = false;
  return (out: string) => {
    if (!done && out.includes(text)) {
      done = true;
      act(out);
    }
  };
};
const stopWhen = (text: string, signal: NodeJS.Signals) => {
  let kill: (s: NodeJS.Signals) => void = () => {};
  const watch = once(text, () => kill(signal));
  return (out: string, k: typeof kill) => {
    kill = k;
    watch(out);
  };
};

describe("scripts/start.mjs", () => {
  it("pushes the schema, then starts next, passing its arguments on", async () => {
    push();
    next("process.exit(0)");
    const r = await launch(undefined, ["-p", "4000"]);
    expect(r.out).toMatch(/^push push\nnext start,-p,4000 pid=/);
    expect(r.code).toBe(0);
  });

  it("a failed push ends with its code and next never starts", async () => {
    push("process.exit(3)");
    next(RUN);
    const r = await launch();
    expect(r.code).toBe(3);
    expect(r.out).not.toContain("next");
  });

  it.each(["SIGTERM", "SIGINT"] as const)(
    "%s is passed on, and the requested stop ends 0",
    async (signal) => {
      push();
      next(
        `process.on("${signal}", () => { console.log("closed"); process.exit(0); }); console.log("ready"); ${RUN}`,
      );
      const r = await launch(stopWhen("ready", signal));
      expect(r.out).toContain("closed");
      expect(r).toMatchObject({ code: 0, signal: null });
    },
  );

  it("a child that dies of the forwarded signal is still a requested stop", async () => {
    push();
    next(RUN);
    const r = await launch(stopWhen("next start", "SIGTERM"));
    expect(r).toMatchObject({ code: 0, signal: null });
  });

  it("a stop during the push ends 0 and next never starts", async () => {
    push(RUN);
    next(RUN);
    const r = await launch(stopWhen("push push", "SIGTERM"));
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("next");
  });

  it("a crash keeps its own code, also when it follows a stop", async () => {
    push();
    next("process.exit(7)");
    expect((await launch()).code).toBe(7);
    next(
      `process.on("SIGTERM", () => process.exit(7)); console.log("ready"); ${RUN}`,
    );
    expect((await launch(stopWhen("ready", "SIGTERM"))).code).toBe(7);
  });

  it("a child killed from outside ends non-zero", async () => {
    push();
    next(RUN);
    const r = await launch(
      once(";", (out) =>
        process.kill(Number(/pid=(\d+);/.exec(out)![1]), "SIGKILL"),
      ),
    );
    expect(r.code).toBe(137);
  });
});

describe("deploy settings in the repo", () => {
  const readJson = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(repo, file), "utf8"));

  it("Railway and `npm start` both run the launcher, and only the start command is set", () => {
    expect(readJson("railpack.json")).toEqual({
      $schema: "https://schema.railpack.com",
      deploy: { startCommand: "node scripts/start.mjs" },
    });
    const { scripts } = readJson("package.json");
    expect(scripts.start).toBe("node scripts/start.mjs");
    expect(scripts.prestart).toBeUndefined();
  });

  it("no source file loads a font from Google at build time", () => {
    const files = fs
      .readdirSync(path.join(repo, "src"), { recursive: true })
      .map(String)
      .filter((f) => /\.(tsx?|css)$/.test(f) && !f.includes("__tests__"));
    const offenders = files.filter((f) =>
      /(from|import\()\s*["']next\/font\/google|fonts\.(googleapis|gstatic)\.com/.test(
        fs.readFileSync(path.join(repo, "src", f), "utf8"),
      ),
    );
    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
