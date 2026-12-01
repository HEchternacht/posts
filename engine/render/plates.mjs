// plates.mjs — render the 3D scenes (Blender, background) with caching: a scene re-renders only when its plan, the
// builders (kit, teacher_anim, character.py), the teacher asset, its motion files or its imported models changed.
// Everything outside the plan (music, sfx, subtitles, widgets, pictures) never re-renders Blender.
import { cfg, changed, config } from "../core/config.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { need } from "../catalog/catalog.mjs";

const BL = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "blender");
const BUILDER = path.join(BL, "build_shot.py");
const SET_BUILDER = path.join(BL, "build_set.py");
/** the teacher (board / presenter scenes): TEACHER_ASSET, else the catalog's teacher (project pin) */
const teacherDir = () => process.env.TEACHER_ASSET ?? need("character", "teacher", { pin: true }).dir;

export function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const base = "C:\\Program Files\\Blender Foundation";
  const versions = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => d.startsWith("Blender")).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })) : [];
  if (!versions.length) throw new Error("Blender not found: install Blender 5.1+ or set the BLENDER env var to blender.exe");
  return path.join(base, versions.at(-1), "blender.exe");
}

function fingerprint(teacher) {
  const h = crypto.createHash("sha1");
  for (const f of ["build_shot.py", "build_set.py", "kit.py", "teacher_anim.py", "character.py"]) h.update(fs.readFileSync(path.join(BL, f)));
  const st = fs.statSync(path.join(teacher, "teacher.blend"));
  h.update(`${st.size}:${st.mtimeMs}`);
  return h.digest("hex");
}

/** what a plan depends on outside its JSON: the motion files it runs and the model files its props import (v1 missed both) */
function planDeps(plan) {
  const h = crypto.createHash("sha1");
  for (const f of Object.values(plan.motion_files ?? {}).sort()) h.update(fs.existsSync(f) ? fs.readFileSync(f) : `missing ${f}`);
  const models = [...(plan.props ?? []).map((p) => p.recipe?.model), plan.traffic?.recipe?.model, ...(plan.set?.items ?? []).map((i) => i.recipe?.model)].filter(Boolean);
  for (const m of [...new Set(models)].sort()) { const st = fs.existsSync(m) ? fs.statSync(m) : null; h.update(`${m}:${st ? `${st.size}:${st.mtimeMs}` : "missing"}`); }
  return h.digest("hex");
}

function run(blender, args, label, teacher) {
  return new Promise((resolve, reject) => {
    const p = spawn(blender, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, POSTS_CONFIG: JSON.stringify(config()), TEACHER_ASSET: teacher } });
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
export async function renderShots(plans, buildDir, { draft = false, only = null, parallel = cfg("render.blender_parallel"), frames = null } = {}) {
  const scale = draft ? cfg("render.draft_scale") : 1, samples = draft ? cfg("render.draft_samples") : cfg("render.samples");
  const tweak = changed("render");   // non-default render settings re-render the shots
  const sub = draft ? "shots-draft" : "shots";
  const teacher = teacherDir();
  const fp = fingerprint(teacher);
  const blender = findBlender();
  const result = {};
  const todo = [];
  for (const [id, plan] of Object.entries(plans)) {
    const isFresh = (d, h) => fs.existsSync(path.join(d, "hash.txt")) && fs.readFileSync(path.join(d, "hash.txt"), "utf8") === h && fs.existsSync(path.join(d, "shot.json"));
    let s = sub, dir = path.join(buildDir, sub, id);
    const deps = planDeps(plan);
    let hash = crypto.createHash("sha1").update(JSON.stringify([plan, fp, deps, scale, samples, ...(tweak ? [tweak] : [])])).digest("hex");
    let only_frames = null;
    if (frames?.[id] && !isFresh(dir, hash)) {
      only_frames = [...new Set(frames[id])].sort((a, b) => a - b);
      s = "shots-sheet"; dir = path.join(buildDir, s, id);
      hash = crypto.createHash("sha1").update(JSON.stringify([plan, fp, deps, scale, samples, only_frames, ...(tweak ? [tweak] : [])])).digest("hex");
    }
    const hashFile = path.join(dir, "hash.txt");
    const fresh = isFresh(dir, hash);
    if (!fresh && (!only || only === id)) todo.push({ id, plan, dir, hash, hashFile, frames: only_frames });
    else if (!fresh) continue;   // not requested and stale: leave it out (Remotion falls back to no teacher)
    result[id] = { dir: `${s}/${id}` };
  }
  if (todo.length) console.log(`blender: rendering ${todo.length} 3D scene(s) (${frames ? "sheet frames only" : draft ? "draft" : "final"})...`);
  else console.log("blender: 3D scenes up to date");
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
        "--scale", String(scale), "--samples", String(samples), ...(job.frames ? ["--frames", job.frames.join(",")] : [])], job.id, teacher);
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
