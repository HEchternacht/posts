// render.mjs — Remotion side: bundle once, render the video / a contact sheet / single frames, write .srt.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";

const VIDEO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// One small bundle per process (code only, empty public dir), deleted on exit. build/ (plates, audio, images) is served
// by a local file server instead of being copied into every bundle (that copy used to eat ~400 MB of Temp per render).
let bundled = null, base = null;
const EMPTY = path.join(VIDEO, "public-empty");

function fileServer(dir) {
  return new Promise((resolve) => {
    const root = path.resolve(dir);
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
      const abs = path.resolve(root, rel);
      if (!abs.startsWith(root) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) { res.writeHead(404); return res.end(); }
      const size = fs.statSync(abs).size;
      const type = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4", ".mkv": "video/x-matroska" }[path.extname(abs).toLowerCase()] ?? "application/octet-stream";
      const h = { "content-type": type, "access-control-allow-origin": "*", "accept-ranges": "bytes" };
      const m = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : size - 1;
        res.writeHead(206, { ...h, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
        return fs.createReadStream(abs, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...h, "content-length": size });
      fs.createReadStream(abs).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => { srv.unref(); resolve(`http://127.0.0.1:${srv.address().port}`); });
  });
}

export async function makeBundle(buildDir) {
  base = await fileServer(buildDir);
  if (!bundled) {
    process.stdout.write("remotion: bundling...\n");
    fs.mkdirSync(EMPTY, { recursive: true });
    bundled = await bundle({ entryPoint: path.join(VIDEO, "src", "index.ts"), publicDir: EMPTY,
      // custom/widgets/*.tsx live outside video/: resolve their imports (react, remotion) from video/node_modules
      webpackOverride: (c) => ({ ...c, resolve: { ...c.resolve, modules: [path.join(VIDEO, "node_modules"), "node_modules"] } }) });
    if (!/^https?:/.test(bundled)) {
      const dir = bundled.replace(/^file:\/\//, "");
      process.on("exit", () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
    }
  }
  return bundled;
}
const withBase = (timeline) => ({ ...timeline, assetBase: base });

const progress = (label) => {
  let last = -1;
  return ({ progress: p }) => {
    const pct = Math.floor(p * 10) * 10;
    if (pct !== last) { last = pct; process.stdout.write(`  ${label} ${pct}%\n`); }
  };
};

export async function renderVideo(serveUrl, timeline, out, { scale = 1, frameRange = null } = {}) {
  const inputProps = { timeline: withBase(timeline) };
  const composition = await selectComposition({ serveUrl, id: "Post", inputProps });
  await renderMedia({
    serveUrl, composition, inputProps, codec: "h264", outputLocation: out, scale, imageFormat: "jpeg",
    jpegQuality: scale < 1 ? 80 : 90, frameRange, enforceAudioTrack: true, onProgress: progress("video"),
    chromiumOptions: { gl: "angle" },     // draw on the GPU (default = software GL on the CPU)
    // more browser tabs at once + a faster encoder preset (drafts: veryfast; final: fast, near-identical quality)
    concurrency: Math.max(2, Math.round(os.cpus().length * 0.75)), x264Preset: scale < 1 ? "veryfast" : "fast",
  });
}

export async function renderFrames(serveUrl, timeline, frames, outDir, scale = 0.5) {
  const inputProps = { timeline: withBase(timeline) };
  const composition = await selectComposition({ serveUrl, id: "Post", inputProps });
  const files = [];
  for (const f of frames) {
    const output = path.join(outDir, `frame_${String(f).padStart(5, "0")}.png`);
    await renderStill({ serveUrl, composition, inputProps, frame: Math.min(f, timeline.frames - 1), output, scale });
    files.push(output);
  }
  return files;
}

/** one PNG with a tile per beat (the moment its action lands) — the fastest way to review a whole script */
/** the scene-local frame each contact-sheet tile shows (Blender renders only these for a sheet) */
// late in the beat (text has finished writing, charts have grown) but before the next beat
export const sheetFrame = (b) => Math.min(b.to - 1, Math.max(b.act + 40, Math.round(b.from + (b.to - b.from) * 0.8)));

export async function renderSheet(serveUrl, timeline, out) {
  const tiles = [];
  timeline.scenes.forEach((s, si) => {
    s.beats.forEach((b, bi) => {
      const f = s.from + sheetFrame(b);
      tiles.push({ frame: f, label: `${si + 1}.${bi + 1} ${s.id} · ${(f / timeline.fps).toFixed(1)}s`, say: b.say });
    });
  });
  const inputProps = { timeline: withBase(timeline), tiles };
  const composition = await selectComposition({ serveUrl, id: "Sheet", inputProps });
  await renderStill({ serveUrl, composition, inputProps, frame: 0, output: out });
  return tiles.length;
}

const ts = (frame, fps) => {
  const ms = Math.round((frame / fps) * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** .srt text; range = [first, last] frame -> only cues inside it, times relative to its start (a take) */
export function srtText(timeline, range = null) {
  const [a, b] = range ?? [0, timeline.frames - 1];
  const cues = timeline.subtitles.cues.filter((c) => c.from >= a && c.from <= b);
  return cues.map((c, i) => `${i + 1}\n${ts(c.from - a, timeline.fps)} --> ${ts(Math.min(c.to, b + 1) - a, timeline.fps)}\n${c.words.map((w) => w.text.replace(/\$/g, "")).join(" ")}\n`).join("\n");
}

export function writeSrt(timeline, out) {
  fs.writeFileSync(out, srtText(timeline), "utf8");
}
