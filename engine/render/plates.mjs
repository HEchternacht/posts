// blender.mjs — render the teacher scenes (Blender, background) with caching: a scene re-renders only when its
// plan, the shot builder, the animation library or the teacher asset changed.
import { cfg, changed, config } from "../core/config.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VIDEO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BUILDER = path.join(VIDEO, "blender", "build_shot.py");
const SET_BUILDER = path.join(VIDEO, "blender", "build_set.py");
const TEACHER = process.env.TEACHER_ASSET ?? path.join(VIDEO, "..", "assets", "characters", "teacher");

export function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const base = "C:\\Program Files\\Blender Foundation";
  const versions = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => d.startsWith("Blender")).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })) : [];
  if (!versions.length) throw new Error("Blender not found: install Blender 5.1+ or set the BLENDER env var to blender.exe");
  return path.join(base, versions.at(-1), "blender.exe");
}

function fingerprint() {
  const h = crypto.createHash("sha1");
  for (const f of [BUILDER, SET_BUILDER, path.join(VIDEO, "blender", "kit.py"), path.join(TEACHER, "animations", "teacher_anim.py")]) h.update(fs.readFileSync(f));
  const st = fs.statSync(path.join(TEACHER, "teacher.blend"));
  h.update(`${st.size}:${st.mtimeMs}`);
  return h.digest("hex");
}

function run(blender, args, label) {
  return new Promise((resolve, reject) => {
    const p = spawn(blender, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, POSTS_CONFIG: JSON.stringify(config()) } });
    let log = "", last = 0;
    p.stdout.on("data", (d) => {
      log += d;
      const m = [...String(d).matchAll(/Fra:(\d+)/g)].at(-1);
      if (m && Date.now() - last > 4000) { last = Date.now(); process.stdout.write(`  ${label}: frame ${m[1]}\n`); }
    });
    p.stderr.on("data", (d) => (log += d));
    p.on("close", (code) => {
      const keep = log.split(/\r?\n/).filter((l) => /SHOT |WARNING|Error|Traceback|^\s+File /.test(l)).join("\n");
      if (code === 0 && !log.includes("Traceback (most recent call last)")) resolve(keep);   // a Python error in --python still exits 0
      else {
        const hint = /cannot save|No space left|Disk full/i.test(log) ? "\nHINT: the disk is probably full — free space or run: node posts.mjs clean <name>"
          : /EXCEPTION_ACCESS_VIOLATION/.test(log) ? "\nHINT: Blender crashed. If it keeps happening: free disk space, close other Blender windows, and delete %LOCALAPPDATA%\\Blender Foundation\\Blender\\Cache\\vk-pipeline-cache (a cache corrupted by a full disk)." : "";
        reject(new Error(`Blender failed on ${label}:\n${keep || log.slice(-3000)}${hint}`));
      }
    });
  });
}

/** plans: {sceneId: plan}. Returns {sceneId: {dir (served path), ...shot.json}} */
// frames = {sceneId: [plate frame numbers]}: a contact sheet needs one frame per beat, not the whole animation.
// A fresh full draft render is reused when it exists; otherwise only those frames render, into shots-sheet/.
export async function renderShots(plans, buildDir, { draft = false, only = null, parallel = 2, frames = null } = {}) {
  const scale = draft ? cfg("render.draft_scale") : 1, samples = draft ? cfg("render.draft_samples") : cfg("render.samples");
  const tweak = changed("render");   // non-default render settings re-render the shots
  const sub = draft ? "shots-draft" : "shots";
  const fp = fingerprint();
  const blender = findBlender();
  const result = {};
  const todo = [];
  for (const [id, plan] of Object.entries(plans)) {
    const isFresh = (d, h) => fs.existsSync(path.join(d, "hash.txt")) && fs.readFileSync(path.join(d, "hash.txt"), "utf8") === h && fs.existsSync(path.join(d, "shot.json"));
    let s = sub, dir = path.join(buildDir, sub, id);
    let hash = crypto.createHash("sha1").update(JSON.stringify([plan, fp, scale, samples, ...(tweak ? [tweak] : [])])).digest("hex");
    let only_frames = null;
    if (frames?.[id] && !isFresh(dir, hash)) {
      only_frames = [...new Set(frames[id])].sort((a, b) => a - b);
      s = "shots-sheet"; dir = path.join(buildDir, s, id);
      hash = crypto.createHash("sha1").update(JSON.stringify([plan, fp, scale, samples, only_frames])).digest("hex");
    }
    const hashFile = path.join(dir, "hash.txt");
    const fresh = isFresh(dir, hash);
    if (!fresh && (!only || only === id)) todo.push({ id, plan, dir, hash, hashFile, frames: only_frames });
    else if (!fresh) continue;   // not requested and stale: leave it out (Remotion falls back to no teacher)
    result[id] = { dir: `${s}/${id}` };
  }
  if (todo.length) console.log(`blender: rendering ${todo.length} 3D scene(s) (${frames ? "sheet frames only" : draft ? "draft" : "final"})...`);
  else console.log("blender: teacher scenes up to date");
  const queue = [...todo];
  const worker = async () => {
    for (let job; (job = queue.shift()); ) {
      if (job.frames) fs.rmSync(job.dir, { recursive: true, force: true });
      fs.mkdirSync(job.dir, { recursive: true });
      fs.rmSync(job.hashFile, { force: true });
      const planFile = path.join(job.dir, "plan.json");
      fs.writeFileSync(planFile, JSON.stringify(job.plan, null, 1));
      const t0 = Date.now();
      const log = await run(blender, ["-b", "--factory-startup", "--python", job.plan.kind === "set" ? SET_BUILDER : BUILDER, "--", planFile, job.dir,
        "--scale", String(scale), "--samples", String(samples), ...(job.frames ? ["--frames", job.frames.join(",")] : [])], job.id);
      for (const l of log.split("\n").filter((l) => /WARNING/.test(l))) console.log("  " + l);
      fs.writeFileSync(job.hashFile, job.hash);
      console.log(`  ${job.id}: done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, worker));
  for (const id of Object.keys(result)) {
    const f = path.join(buildDir, result[id].dir, "shot.json");
    Object.assign(result[id], JSON.parse(fs.readFileSync(f, "utf8")));
  }
  return result;
}
