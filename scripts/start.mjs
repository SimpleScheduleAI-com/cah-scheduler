#!/usr/bin/env node
// Starts the production app: applies the database schema, then runs
// `next start`. Railway runs this file with `node` (railpack.json), not
// through npm.
//
// Why: at every deploy Railway stops the old container with SIGTERM. npm
// reports that stop as "npm error signal SIGTERM" and exits non-zero, so
// Railway called each replaced deployment "crashed" and emailed an alert.
// This launcher passes the signal on and exits 0 when the stop was asked for.
// Any other end keeps the child's own exit code, so a real crash still shows.
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The project root, as under npm: DATABASE_PATH's fallback is relative to it.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (...parts) => path.join(root, "node_modules", ...parts);

/** The stop signal we were sent, once there is one. */
let stopSignal = null;
let child = null;

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopSignal ??= signal;
    child?.kill(signal);
  });
}

/** Runs a Node script to its end; resolves to the code to exit with. */
function run(script, args) {
  return new Promise((resolve) => {
    child = spawn(process.execPath, [script, ...args], {
      cwd: root,
      stdio: "inherit",
    });
    child.on("error", (err) => {
      console.error(`[start] could not run ${script}:`, err);
      resolve(1);
    });
    child.on("exit", (code, signal) => {
      const signalCode = (s) => 128 + os.constants.signals[s];
      const stoppedAsAsked =
        stopSignal !== null &&
        (code === 0 ||
          code === signalCode(stopSignal) ||
          signal === stopSignal);
      if (stoppedAsAsked) resolve(0);
      else resolve(signal ? signalCode(signal) : (code ?? 1));
    });
  });
}

const pushCode = await run(bin("drizzle-kit", "bin.cjs"), ["push"]);
// A failed push must not start the app; neither must a stop sent during it.
if (pushCode !== 0 || stopSignal) process.exit(pushCode);

process.exit(
  await run(bin("next", "dist", "bin", "next"), [
    "start",
    ...process.argv.slice(2),
  ]),
);
