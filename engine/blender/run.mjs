// run.mjs — find Blender and run one engine/blender/<script>.py with a JSON job. A run that exits 0 but printed a
// Traceback is a failure (v1 rule). The error carries the full traceback lines (verbose errors, always).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "../core/config.mjs";
import { ENGINE } from "../core/paths.mjs";

export function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const base = "C:\\Program Files\\Blender Foundation";
  const versions = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => d.startsWith("Blender")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
  if (!versions.length) throw new Error(`Blender not found in ${base}: install Blender 5.1+ or set BLENDER=<path to blender.exe>`);
  return path.join(base, versions.at(-1), "blender.exe");
}

export const SCRIPT = (name) => path.join(ENGINE, "blender", name);

/** run engine/blender/<script> with job (JSON file arg). onLine(line) gets stdout lines. Resolves the log. */
export function runBlender(script, job, { label = script, env = {}, args = [], onLine } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "posts-"));
  const jobFile = path.join(tmp, "job.json");
  fs.writeFileSync(jobFile, JSON.stringify(job));
  return new Promise((resolve, reject) => {
    const p = spawn(findBlender(), ["-b", ...args, "--factory-startup", "--python", SCRIPT(script), "--", jobFile],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, POSTS_CONFIG: JSON.stringify(config()), ...env } });
    let log = "", buf = "";
    p.stdout.on("data", (d) => {
      log += d; buf += d;
      const lines = buf.split(/\r?\n/); buf = lines.pop();
      if (onLine) for (const l of lines) onLine(l);
    });
    p.stderr.on("data", (d) => (log += d));
    p.on("error", (er) => { fs.rmSync(tmp, { recursive: true, force: true }); reject(new Error(`Blender could not start (${findBlender()}): ${er.message}`, { cause: er })); });
    p.on("close", (code) => {
      fs.rmSync(tmp, { recursive: true, force: true });
      if (code === 0 && !/Traceback/.test(log)) return resolve(log);
      const tb = log.split(/\r?\n/).filter((l) => /Error|Traceback|^\s+File |line \d+|SystemExit/.test(l)).join("\n");
      reject(new Error(`Blender failed (${label}, exit ${code}):\n${tb || log.slice(-4000)}\n--- last output ---\n${log.slice(-1500)}`));
    });
  });
}
