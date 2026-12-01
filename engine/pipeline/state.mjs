// state.mjs — projects/<p>/state.json: what the pipeline did. {done: {phase: ISO}, approved, running: {pid, phase, started, run},
// model, effort, last: {phase, ok, error, at}}. Read fresh every time (the UI, the CLI and a running director all touch it).
import fs from "node:fs";
import path from "node:path";
import { existingProject } from "../core/paths.mjs";

export const PHASES = ["story", "build", "qa", "final"];

const file = (p) => path.join(existingProject(p), "state.json");
export function readState(p) {
  const f = file(p);
  if (!fs.existsSync(f)) return { done: {} };
  try { const s = JSON.parse(fs.readFileSync(f, "utf8")); s.done ??= {}; return s; }
  catch (er) { throw new Error(`${f}: invalid JSON: ${er.message}`); }
}
export function writeState(p, s) { fs.writeFileSync(file(p), JSON.stringify(s, null, 2)); return s; }
/** read → change → write (fn mutates or returns a new object) */
export function updateState(p, fn) { const s = readState(p); return writeState(p, fn(s) ?? s); }

/** is the recorded runner still alive? */
export function alive(pid) { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (er) { return er.code === "EPERM"; } }
/** the running info, or null (a stale pid is cleared) */
export function running(p) {
  const s = readState(p);
  if (!s.running) return null;
  if (alive(s.running.pid)) return s.running;
  updateState(p, (x) => { delete x.running; });
  return null;
}

/** first phase not done (null = all done) */
export const nextPhase = (s) => PHASES.find((ph) => !s.done[ph]) ?? null;

/** --redo <phase>: forget that phase and every later one (+ the approval) */
export function redo(p, phase) {
  if (!PHASES.includes(phase)) throw new Error(`unknown phase "${phase}" (phases: ${PHASES.join(", ")})`);
  return updateState(p, (s) => { for (const ph of PHASES.slice(PHASES.indexOf(phase))) delete s.done[ph]; delete s.approved; });
}
