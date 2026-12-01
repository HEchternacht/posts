// takes.mjs — scenes rendered as takes (pick one per scene), the final composite + its versions, stills and the contact sheet.
//   take n = seed base + 1000·(n-1) (a new performance); an identical hash is re-picked, never re-rendered; the newest is picked.
//   final = ONE Remotion composite over the cached Blender plates, each scene with its picked take's seed + voice.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cfg } from "../core/config.mjs";
import { rel } from "../core/paths.mjs";
import { ScriptError, loadScript } from "../stage/script.mjs";
import { diskCheck, prepare, sceneHash, sceneRange, subtitleTones } from "../stage/prepare.mjs";
import { renderShots } from "./plates.mjs";
import { makeBundle, renderFrames, renderSheet, renderVideo, sheetFrame, srtText, writeSrt } from "./remotion.mjs";
import { ensureLocal } from "../core/storage.mjs";

// ------------------------------------------------------------------ takes.json / qa.json
const takesFile = (dir) => path.join(dir, "takes.json");
export function loadTakes(dir) {
  try { return fs.existsSync(takesFile(dir)) ? JSON.parse(fs.readFileSync(takesFile(dir), "utf8")) : { scenes: {} }; } catch (e) { throw new Error(`${takesFile(dir)}: ${e.message}`); }
}
export const saveTakes = (dir, t) => fs.writeFileSync(takesFile(dir), JSON.stringify(t, null, 2));
export const qaFile = (dir) => path.join(dir, "qa.json");
export function loadQa(dir) { try { return JSON.parse(fs.readFileSync(qaFile(dir), "utf8")); } catch { return { rounds: [] }; } }
export const langDirs = (d) => (fs.existsSync(path.join(d, "lang")) ? fs.readdirSync(path.join(d, "lang")).map((l) => path.join(d, "lang", l)).filter((x) => fs.statSync(x).isDirectory()) : []);
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
/** the picked takes of the source + every language version, as one fingerprint (QA rounds and versions are tied to it) */
export const picksSig = (d) => sha([d, ...langDirs(d)].map((x) => Object.entries(loadTakes(x).scenes).map(([k, s]) => `${k}:${s.pick}`).join()).join("|"));

// ------------------------------------------------------------------ plates into the timeline
/** render (or reuse) the Blender plates and put them into the timeline. frames = {sceneId: [plate frames]} (sheet / still) */
export async function withShots(p, c, { draft, only = null, frames = null }) {
  const shots = await renderShots(c.plans, p.build, { draft, only, frames });
  for (const s of c.timeline.scenes) {
    const m = shots[s.id];
    if (!m) continue;
    s.plate = { dir: m.dir, frames: m.frames };
    s.geo = m.teacher ? { teacher: m.teacher, face: m.face } : null;
    if (m.board) s.board = m.board;
  }
  subtitleTones(p, c.timeline);
  fs.writeFileSync(path.join(p.build, "timeline.json"), JSON.stringify(c.timeline));
  return c.timeline;
}

// ------------------------------------------------------------------ still + sheet
/** one frame. Only the 3D scene it shows renders, and only THAT frame of it (a stale other scene never blocks it). */
export async function still(p, { at = null, scene = null, beat = null } = {}) {
  const c = await prepare(p, { quiet: true });
  const tl0 = c.timeline;
  if (scene && !tl0.scenes.some((s) => s.id === scene)) throw new ScriptError(`no scene "${scene}" — scenes: ${tl0.scenes.map((s) => s.id).join(", ")}`);
  let frame;
  if (at != null) frame = Math.round(Number(at) * tl0.fps);
  else if (scene && beat != null) {
    const s = tl0.scenes.find((x) => x.id === scene), b = s.beats[Number(beat) - 1];
    if (!b) throw new ScriptError(`scene "${scene}" has ${s.beats.length} beats`);
    frame = s.from + Math.min(b.to - 1, b.act + 30);
  } else frame = (sceneRange(tl0, scene)?.[0] ?? 0) + 30;
  frame = Math.max(0, Math.min(frame, tl0.frames - 1));
  const s = tl0.scenes.find((x) => frame >= x.from && frame < x.from + x.frames) ?? tl0.scenes[0];
  const tl = await withShots(p, c, { draft: true, only: s.id, frames: c.plans[s.id] ? { [s.id]: [frame - s.from + 1] } : null });
  const [f] = await renderFrames(await makeBundle(p.build), tl, [frame], p.out, 1);
  // its own file per scene/beat (two stills never overwrite each other) + out/<p>.still.png = the latest (studio poster)
  const tag = scene && beat != null ? `${scene}-b${beat}` : `${s.id}-f${frame}`;
  const out = path.join(p.out, "stills", `${tag}.png`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.renameSync(f, out);
  fs.copyFileSync(out, path.join(p.out, `${p.name}.still.png`));
  return { out, frame, seconds: frame / tl.fps, scene: s.id };
}

/** one PNG, a tile per beat. Blender renders only the frames the tiles show. */
export async function sheet(p) {
  diskCheck(p);
  const c = await prepare(p, { quiet: true });
  const frames = Object.fromEntries(c.timeline.scenes.map((s) => [s.id, s.beats.map((b) => sheetFrame(b) + 1)]));
  const tl = await withShots(p, c, { draft: true, frames });
  const out = path.join(p.out, `${p.name}.sheet.png`);
  const n = await renderSheet(await makeBundle(p.build), tl, out);
  return { out, beats: n };
}

// ------------------------------------------------------------------ takes
/** full: a picked draft take rendered again at full res — same performance (seed + voice), same take number, replaced in place */
export async function renderTake(p, sceneId, { draft = false, voice = false, note = "", full = null, keep = false, log = console.log } = {}) {
  for (const d of ["takes", "build/shots", "build/shots-draft"]) ensureLocal(p.dir, d);   // offloaded to the cloud: back first
  diskCheck(p);
  const T = loadTakes(p.dir);
  const base = loadScript(p.file).script.scenes.find((s) => s.id === sceneId);
  if (!base) throw new ScriptError(`no scene "${sceneId}" — scenes: ${loadScript(p.file).script.scenes.map((s) => s.id).join(", ")}`);
  const st = (T.scenes[sceneId] ??= { takes: [], pick: null });
  const n = full ? full.n : st.takes.length + 1;
  const last = st.takes.at(-1);
  const ov = full ? { seed: full.seed, voiceSeed: full.voiceSeed ?? null }
    : { seed: keep && last ? last.seed : base.seed + 1000 * (n - 1), voiceSeed: voice ? Math.floor(Math.random() * 1e9) : last?.voiceSeed ?? null };
  const c = await prepare(p, { overrides: { [sceneId]: ov }, quiet: true });
  const hash = sceneHash(c, sceneId);   // before withShots (it adds render-only fields)
  const same = !full && !voice && st.takes.find((t) => t.hash === hash && t.draft === draft && fs.existsSync(path.join(p.dir, t.file)));
  if (same) { st.pick = same.n; saveTakes(p.dir, T); log(`take ${same.n} of "${sceneId}" is already this exact take — picked, not rendered again`); return same; }
  const tl = await withShots(p, await atDraftFps(p, c, { overrides: { [sceneId]: ov }, draft }), { draft, only: sceneId });
  const range = sceneRange(tl, sceneId);
  const dir = path.join(p.dir, "takes", sceneId);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `take-${n}${draft ? "-draft" : ""}.mp4`);
  await renderVideo(await makeBundle(p.build), tl, out, { scale: draft ? cfg("render.draft_scale") : 1, frameRange: range });
  fs.writeFileSync(out.replace(/\.mp4$/, ".srt"), srtText(tl, range));
  // file: relative to the project folder (v1 stored it relative to the repo root)
  const info = { draft, file: path.relative(p.dir, out).replace(/\\/g, "/"), frames: range[1] - range[0] + 1, fps: tl.fps, hash, at: new Date().toISOString() };
  if (full) { const t = st.takes.find((x) => x.n === n); Object.assign(t, { ...info, draftFile: t.file }); saveTakes(p.dir, T); log(`take ${n} of "${sceneId}" at full res -> ${rel(out)}`); return t; }
  const take = { n, ...ov, ...info, note };
  st.takes.push(take);
  st.pick = n;
  saveTakes(p.dir, T);
  log(`take ${n} of "${sceneId}" -> ${rel(out)}  (picked; choose another: node posts.mjs pick <project> ${sceneId} <n>)`);
  return take;
}

/** a draft renders at render.draft_fps (the take hash stays the full-rate one, so a draft is never "outdated" for its fps) */
async function atDraftFps(p, c, { overrides, draft }) {
  const fps = cfg("render.draft_fps");
  return draft && fps && fps !== c.timeline.fps ? prepare(p, { overrides, quiet: true, fps }) : c;
}

/** {sceneId: {state: "ok"|"none"|"outdated", take}} for the current script */
export async function takeStates(p) {
  const T = loadTakes(p.dir);
  const { script } = loadScript(p.file);
  const out = {};
  let base = null;    // most picks use the scene's default seed + voice: one shared compile serves them all
  for (const s of script.scenes) {
    const st = T.scenes[s.id];
    const pk = st?.takes.find((t) => t.n === st.pick);
    if (!pk) { out[s.id] = { state: "none" }; continue; }
    const plain = pk.seed === s.seed && pk.voiceSeed == null;
    const c = plain ? (base ??= await prepare(p, { quiet: true })) : await prepare(p, { overrides: { [s.id]: { seed: pk.seed, voiceSeed: pk.voiceSeed } }, quiet: true });
    out[s.id] = { state: sceneHash(c, s.id) === pk.hash ? "ok" : "outdated", take: pk };
  }
  return out;
}

/** every scene without an up-to-date take (again: all of them, new performances) */
export async function takeAll(p, { draft = false, voice = false, again = false, log = console.log } = {}) {
  let ids = loadScript(p.file).script.scenes.map((s) => s.id);
  if (!again) {
    const st = await takeStates(p);
    const skip = ids.filter((id) => st[id]?.state === "ok" && (draft || !st[id].take.draft));
    if (skip.length) log(`up to date, kept: ${skip.join(", ")}  (take them again: --again, or retake <scene>)`);
    ids = ids.filter((id) => !skip.includes(id));
  }
  const made = [];
  for (const id of ids) made.push(await renderTake(p, id, { draft, voice, keep: !again, log }));   // an outdated scene keeps its performance (seed)
  return made;
}

export function pick(p, id, n) {
  const T = loadTakes(p.dir);
  if (!T.scenes[id]?.takes.some((t) => t.n === Number(n))) throw new ScriptError(`scene "${id}" has takes: ${(T.scenes[id]?.takes ?? []).map((t) => t.n).join(", ") || "none"}`);
  T.scenes[id].pick = Number(n);
  saveTakes(p.dir, T);
}

/** the checker's answer on one take ("OK" or the problems), kept on that take in takes.json */
export function verdict(p, id, n, text) {
  const T = loadTakes(p.dir), t = T.scenes[id]?.takes.find((x) => x.n === Number(n));
  if (!t) throw new ScriptError(`scene "${id}" has takes: ${(T.scenes[id]?.takes ?? []).map((x) => x.n).join(", ") || "none"}`);
  const s = String(text ?? "").trim();
  if (!s) throw new ScriptError(`verdict ${id}/take-${n}: say OK or the problems`);
  t.check = { ok: /^ok\b/i.test(s), text: s, at: new Date().toISOString() };
  saveTakes(p.dir, T);
  return t.check;
}
/** picked takes without a checker OK → [{scene, take, why}] (a phase cannot end while one is open) */
export function unchecked(p, ids = loadScript(p.file).script.scenes.map((s) => s.id)) {
  const T = loadTakes(p.dir);
  return ids.flatMap((id) => {
    const s = T.scenes[id], t = s?.takes.find((x) => x.n === s.pick);
    if (!t) return [{ scene: id, take: null, why: "no take" }];
    if (!t.check) return [{ scene: id, take: t.n, why: "never checked" }];
    return t.check.ok ? [] : [{ scene: id, take: t.n, why: `checker: ${t.check.text}` }];
  });
}

// ------------------------------------------------------------------ final + versions
export async function stageFinal(p, { draft = false, log = console.log } = {}) {
  ensureLocal(p.dir, "build/shots");
  const T = loadTakes(p.dir), overrides = {};
  for (const [id, s] of Object.entries(T.scenes ?? {})) { const pk = s.takes.find((t) => t.n === s.pick); if (pk) overrides[id] = { seed: pk.seed, voiceSeed: pk.voiceSeed ?? null }; }
  diskCheck(p);
  const c = await prepare(p, { overrides });
  const tl = await withShots(p, await atDraftFps(p, c, { overrides, draft }), { draft });
  const out = path.join(p.out, `${p.name}${draft ? ".draft" : ""}.mp4`);
  await renderVideo(await makeBundle(p.build), tl, out, { scale: draft ? cfg("render.draft_scale") : 1 });
  writeSrt(tl, out.replace(/\.mp4$/, ".srt"));
  fs.writeFileSync(path.join(p.build, "final.sig"), sha(JSON.stringify([tl, c.plans])));
  log(`final -> ${rel(out)}  (${(tl.frames / tl.fps).toFixed(1)}s, one composite)  + ${rel(out.replace(/\.mp4$/, ".srt"))}`);
  return { out, seconds: tl.frames / tl.fps };
}

/** keep every final: out/versions/vN/ (videos + .srt of every language) + version.json (picks, QA, note). Same takes = same version. */
export function archiveFinal(p, { draft = false, note = "", log = console.log } = {}) {
  const sigF = path.join(p.build, "final.sig"), root = path.join(p.out, "versions");
  const sig = (fs.existsSync(sigF) ? fs.readFileSync(sigF, "utf8") : picksSig(p.dir)) + (draft ? ":draft" : "");
  const esc = p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const files = fs.readdirSync(p.out).filter((f) => new RegExp(`^${esc}(\\.[a-z]{2})?${draft ? "\\.draft" : ""}\\.(mp4|srt)$`).test(f));
  const vs = fs.existsSync(root) ? fs.readdirSync(root).filter((v) => /^v\d+$/.test(v)).map((v) => +v.slice(1)).sort((a, b) => a - b) : [];
  const last = vs.length ? JSON.parse(fs.readFileSync(path.join(root, `v${vs.at(-1)}`, "version.json"), "utf8")) : null;
  if (last?.picks === sig) { log(`version: same as v${last.n} (kept)`); return last; }
  const n = (vs.at(-1) ?? 0) + 1, dir = path.join(root, `v${n}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(p.out, f), path.join(dir, f));
  const qa = loadQa(p.dir).rounds.at(-1);
  const v = { n, at: new Date().toISOString(), draft, picks: sig, note, files,
    languages: [p.spec.language, ...files.map((f) => f.slice(p.name.length + 1).match(/^([a-z]{2})\./)?.[1]).filter((l) => l && l !== "dr")].filter((l, i, a) => a.indexOf(l) === i),
    qa: qa ? { round: qa.n, passed: qa.passed, issues: qa.issues, current: qa.picks === picksSig(p.dir) } : null };
  fs.writeFileSync(path.join(dir, "version.json"), JSON.stringify(v, null, 1));
  log(`version v${n} kept -> ${rel(dir)}/`);
  return v;
}
