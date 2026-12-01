// research.mjs — stage 2: the real-world media a video shows (movie clips, posters, newspaper pages, photos...).
//
// projects/<name>/research.yaml
//   notes: |            facts, dates, quotes found while researching (free text, for the script writer)
//   media:
//     poster:  { file: media/poster.jpg, source: "https://...", credit: "Universal Pictures" }
//     trinity: { file: media/trinity.mp4, from: 12, to: 18.5, credit: "Oppenheimer (2023)" }
//
// Scripts use the ids: `- media: poster` (full screen), `show: { image: poster }`, `show: { video: trinity }`.
// `node posts.mjs fetch <name> <url> --id x` downloads a file (direct link, or any page yt-dlp understands) into
// media/ and adds it here. Files are probed (duration, size) and cached in build/media.json.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"];
export const VIDEO_EXT = [".mp4", ".webm", ".mov", ".mkv", ".m4v"];
export const AUDIO_EXT = [".mp3", ".ogg", ".oga", ".wav", ".m4a", ".flac"];
export const MEDIA_KEYS = ["file", "url", "source", "credit", "note", "from", "to"];

export class ResearchError extends Error {}
export const researchFile = (dir, extra = false) => path.join(dir, extra ? "media.yaml" : "research.yaml");
// the media gathering (stage "media", after the script): media.yaml + media/extra/ — merged into the research media below
export const extraFile = (dir) => researchFile(dir, true);
export const kindOf = (f) => {
  const e = path.extname(f).toLowerCase();
  return IMAGE_EXT.includes(e) ? "image" : VIDEO_EXT.includes(e) ? "video" : AUDIO_EXT.includes(e) ? "audio" : null;
};

export const RESEARCH_TEMPLATE = (name, idea = "") => `# ${name} — research: facts with sources, and media: (pictures, clips, sounds)
# media entries are written by: node posts.mjs media grab | fetch | reuse (one flow line each, with its credit)
notes: |
  ${String(idea || "Facts, dates, names and quotes to use in the script.").replace(/\n/g, "\n  ")}
media: {}
#  poster:  { file: media/poster.jpg, source: "https://...", credit: "Studio, 2023" }
#  clip:    { file: media/clip.mp4, from: 12, to: 18.5, credit: "Film (2023)", note: "the explosion" }
`;

export function bin(name) {
  const env = process.env[name.toUpperCase()];
  if (env) return env;
  const r = spawnSync(name, ["-version"], { encoding: "utf8" });
  if (!r.error) return name;
  return path.join(ROOT, "node_modules", "@remotion", "compositor-win32-x64-msvc", `${name}.exe`);
}

/** {duration (s, videos), width, height, audio} — cached by mtime + size */
export function probe(file, cacheFile) {
  const st = fs.statSync(file);
  const key = `${file}|${st.mtimeMs}|${st.size}`;
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch {}
  if (cache[key]) return cache[key];
  const r = spawnSync(bin("ffprobe"), ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file], { encoding: "utf8" });
  if (r.status !== 0) throw new ResearchError(`cannot read ${path.basename(file)} — is it a real image/video? (${(r.stderr || r.error?.message || "").trim().slice(0, 200)})`);
  const j = JSON.parse(r.stdout);
  const v = (j.streams ?? []).find((s) => s.codec_type === "video") ?? {};
  const info = { duration: Number(j.format?.duration) || 0, width: v.width ?? 0, height: v.height ?? 0, audio: (j.streams ?? []).some((s) => s.codec_type === "audio") };
  if (kindOf(file) === "image") info.duration = 0;
  cache[key] = info;
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  return info;
}

/** -> {media: {id: {...entry, file (abs), kind, duration, width, height, audio, len}}, notes, errors, warnings, exists} */
export function loadResearch(dir) {
  const f = researchFile(dir);
  const out = { media: {}, notes: "", errors: [], warnings: [], exists: fs.existsSync(f) };
  if (!out.exists) return out;
  let y;
  try { y = YAML.parse(fs.readFileSync(f, "utf8")) ?? {}; } catch (e) { out.errors.push(`research.yaml: YAML error — ${e.message.split("\n")[0]}`); return out; }
  for (const k of Object.keys(y)) if (!["notes", "media", "facts", "surprising", "joke_material", "language", "researched_on", "note", "topic", "sources"].includes(k)) out.errors.push(`research.yaml: unknown key "${k}" (notes, media, facts, surprising, joke_material)`);     // facts…: the researcher subagent writes these
  out.notes = String(y.notes ?? "");
  let x = {};
  if (fs.existsSync(extraFile(dir))) {
    try { x = YAML.parse(fs.readFileSync(extraFile(dir), "utf8")) ?? {}; } catch (e) { out.errors.push(`media.yaml: YAML error — ${e.message.split("\n")[0]}`); }
    for (const k of Object.keys(x)) if (!["media", "data"].includes(k)) out.errors.push(`media.yaml: unknown key "${k}" (media, data)`);
    out.data = String(x.data ?? "");    // raw numbers for charts / tables, with their sources (media step) — the refine step turns them into charts
  }
  const all = [...Object.entries(y.media ?? {}).map(([id, r]) => [id, r, "research.yaml"]), ...Object.entries(x.media ?? {}).map(([id, r]) => [id, r, "media.yaml"])];
  for (const [id, raw, src] of all) {
    const e = typeof raw === "string" ? { file: raw } : { ...(raw ?? {}) };
    const w = `${src} media.${id}`;
    if (out.media[id]) { out.errors.push(`${w}: the id "${id}" is already used in research.yaml — pick another`); continue; }
    if (!/^[a-z0-9_]+$/i.test(id)) out.errors.push(`${w}: ids are letters, digits and _ (scripts write "image: ${id}")`);
    for (const k of Object.keys(e)) if (!MEDIA_KEYS.includes(k)) out.errors.push(`${w}: unknown key "${k}" (${MEDIA_KEYS.join(", ")})`);
    if (!e.file) { out.errors.push(`${w}: needs file: (or download it: node posts.mjs fetch <name> <url> --id ${id})`); continue; }
    const abs = path.resolve(dir, String(e.file));
    if (!fs.existsSync(abs)) { out.errors.push(`${w}: file not found: ${e.file}${e.url ? ` — download it: node posts.mjs fetch <name> "${e.url}" --id ${id}` : ""}`); continue; }
    const kind = kindOf(abs);
    if (!kind) { out.errors.push(`${w}: ${path.extname(abs)} is not an image (${IMAGE_EXT.join(" ")}), video (${VIDEO_EXT.join(" ")}) or audio/music (${AUDIO_EXT.join(" ")})`); continue; }
    let info;
    try { info = probe(abs, path.join(dir, "build", "media.json")); } catch (er) { out.errors.push(`${w}: ${er.message}`); continue; }
    const from = Number(e.from ?? 0), to = e.to != null ? Number(e.to) : info.duration;
    if (kind === "video" || kind === "audio") {
      if (!(from >= 0) || !(to > from)) out.errors.push(`${w}: from/to must be seconds with from < to`);
      else if (to > info.duration + 0.05) out.errors.push(`${w}: to ${to}s is past the end of the video (${info.duration.toFixed(1)}s)`);
    } else if (e.from != null || e.to != null) out.warnings.push(`${w}: from/to only apply to videos`);
    if (!e.credit) out.warnings.push(`${w}: no credit: — say where it comes from (shown on screen as "Fonte: ...")`);
    out.media[id] = { ...e, id, file: abs, rel: String(e.file), kind, ...info, from, to, len: kind !== "image" ? Math.max(0, to - from) : 0 };
  }
  return out;
}

export function researchSummary(r) {
  const lines = Object.values(r.media).map((m) => `  ${m.kind.padEnd(6)} ${m.id.padEnd(14)} ${m.kind !== "image" ? `${m.len.toFixed(1)}s${m.audio ? " +sound" : ""}`.padEnd(12) : `${m.width}x${m.height}`.padEnd(12)} ${m.credit ?? ""}`);
  return lines.length ? lines.join("\n") : "  (no media — a pure animation; that is fine)";
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) posts-video-tool";
const EXT_OF = { "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "application/ogg": ".ogg", "audio/wav": ".wav", "audio/x-wav": ".wav", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov" };

/** download url into media/<id>.<ext> and add it to research.yaml -> the entry */
export async function fetchMedia(dir, url, { id, from, to, credit, extra = false } = {}) {
  if (!/^https?:\/\//i.test(url)) throw new ResearchError(`fetch needs an http(s) URL (got "${url}")`);
  id = id ?? (path.basename(new URL(url).pathname).replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "media");
  if (!/^[a-z0-9_]+$/i.test(id)) throw new ResearchError(`--id: letters, digits and _ only`);
  const mdir = path.join(dir, "media", ...(extra ? ["extra"] : []));
  fs.mkdirSync(mdir, { recursive: true });
  let file = null;
  // 1) a direct image/video link
  let res = null;
  try { res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow" }); } catch (e) { throw new ResearchError(`cannot reach ${url}: ${e.message}`); }
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (res.ok && EXT_OF[type]) {
    file = path.join(mdir, id + EXT_OF[type]);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  } else {
    // 2) a page: let yt-dlp find the video (YouTube, Vimeo, news sites, ...)
    try { await res.body?.cancel(); } catch {}
    const ytdlp = process.env.YTDLP ?? "yt-dlp";
    const args = ["--no-playlist", "-f", "bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b", "--merge-output-format", "mp4",
      "-o", path.join(mdir, `${id}.%(ext)s`), ...(path.isAbsolute(bin("ffmpeg")) ? ["--ffmpeg-location", bin("ffmpeg")] : [])];
    if (from != null || to != null) args.push("--download-sections", `*${from ?? 0}-${to ?? "inf"}`, "--force-keyframes-at-cuts");
    const r = spawnSync(ytdlp, [...args, url], { encoding: "utf8", maxBuffer: 1 << 26 });
    if (r.error) throw new ResearchError(`${url} is a web page (${type || "unknown type"}), not an image/video file, and yt-dlp is not installed (pip install yt-dlp). Use a direct file link (right-click the image > copy image address) or save the file into media/ yourself.`);
    if (r.status !== 0) throw new ResearchError(`yt-dlp could not get a video from ${url}:\n${(r.stderr || "").trim().split("\n").slice(-3).join("\n")}\nFor an image, use the direct image link.`);
    file = fs.readdirSync(mdir).map((f) => path.join(mdir, f)).find((f) => path.basename(f).startsWith(id + ".") && kindOf(f));
    if (!file) throw new ResearchError(`yt-dlp finished but no media file named ${id}.* appeared in media/`);
    if (from != null || to != null) { from = undefined; to = undefined; }   // already trimmed
  }
  // add to research.yaml (keeps comments)
  const f = researchFile(dir, extra);
  if (!fs.existsSync(f)) fs.writeFileSync(f, extra ? "# complementary media found after the script (stage extra) — same format as research.yaml media\nmedia: {}\n" : RESEARCH_TEMPLATE(path.basename(dir)));
  const doc = YAML.parseDocument(fs.readFileSync(f, "utf8"));
  if (!doc.get("media") || !YAML.isMap(doc.get("media"))) doc.set("media", doc.createNode({}));
  doc.get("media").flow = false;
  const entry = { file: path.relative(dir, file).replace(/\\/g, "/"), source: url };
  if (from != null) entry.from = Number(from);
  if (to != null) entry.to = Number(to);
  if (credit) entry.credit = credit;
  const node = doc.createNode(entry);
  node.flow = true;
  doc.get("media").set(id, node);
  fs.writeFileSync(f, doc.toString({ lineWidth: 0 }));
  return { id, ...entry };
}

/** contact sheet of every media item: out/research.png (numbered tiles) */
export function researchSheet(r, out) {
  const items = Object.values(r.media).filter((m) => m.kind !== "audio");
  if (!items.length) return null;
  const tmp = path.join(path.dirname(out), "research-tiles");
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const ff = bin("ffmpeg");
  const font = "C\\:/Windows/Fonts/arialbd.ttf";
  const hasFont = fs.existsSync("C:/Windows/Fonts/arialbd.ttf");
  items.forEach((m, i) => {
    const at = m.kind === "video" ? m.from + Math.min(m.len / 2, 2) : 0;
    const label = `${i + 1} ${m.id}${m.kind === "video" ? ` (video ${m.len.toFixed(1)}s)` : ""}`.replace(/[':\\]/g, " ");
    const vf = `scale=360:360:force_original_aspect_ratio=decrease,pad=360:400:(ow-iw)/2:(360-ih)/2:color=0x222222` +
      (hasFont ? `,drawtext=fontfile='${font}':text='${label}':x=8:y=370:fontsize=18:fontcolor=white` : "");
    spawnSync(ff, ["-y", "-loglevel", "error", ...(m.kind === "video" ? ["-ss", String(at)] : []), "-i", m.file, "-frames:v", "1", "-vf", vf, path.join(tmp, `t${String(i).padStart(3, "0")}.png`)]);
  });
  const cols = Math.min(4, items.length), rows = Math.ceil(items.length / cols);
  const r2 = spawnSync(ff, ["-y", "-loglevel", "error", "-framerate", "1", "-i", path.join(tmp, "t%03d.png"), "-vf", `tile=${cols}x${rows}:padding=6:color=0x111111`, "-frames:v", "1", out]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return r2.status === 0 ? out : null;
}

/** media every project already has: [{ref: "<project>:<id>", project, id, kind, note, credit, source}] matching all words of q */
export function searchMedia(projectsDir, q = "") {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean), out = [];
  for (const p of fs.existsSync(projectsDir) ? fs.readdirSync(projectsDir) : []) {
    const dir = path.join(projectsDir, p);
    if (!fs.existsSync(researchFile(dir))) continue;
    let r;
    try { r = loadResearch(dir); } catch { continue; }
    for (const m of Object.values(r.media)) {
      const e = { ref: `${p}:${m.id}`, project: p, id: m.id, kind: m.kind, note: m.note ?? "", credit: m.credit ?? "", source: m.source ?? "" };
      const hay = `${e.ref} ${e.kind} ${e.note} ${e.credit} ${e.source}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push(e);
    }
  }
  return out;
}

/** add / replace one media: entry in research.yaml (comments kept, flow style) */
export function setMediaEntry(dir, id, entry) {
  const f = researchFile(dir);
  if (!fs.existsSync(f)) fs.writeFileSync(f, RESEARCH_TEMPLATE(path.basename(dir)));
  const doc = YAML.parseDocument(fs.readFileSync(f, "utf8"));
  if (!doc.get("media") || !YAML.isMap(doc.get("media"))) doc.set("media", doc.createNode({}));
  doc.get("media").flow = false;     // the template's "media: {}" → a block map, one flow line per entry
  const node = doc.createNode(entry);
  node.flow = true;
  doc.get("media").set(id, node);
  fs.writeFileSync(f, doc.toString({ lineWidth: 0 }));
}

/** remove a media: entry (comments kept) and its file under media/ (unless another entry uses it). Refuses while the script shows it. */
export function dropMedia(dir, id) {
  const f = researchFile(dir), m = loadResearch(dir).media[id];
  if (!m) throw new ResearchError(`no media "${id}" in ${path.basename(dir)}/research.yaml (media: ${Object.keys(loadResearch(dir).media).join(", ") || "none"})`);
  const uses = ["script.yaml", "design.yaml"].filter((n) => fs.existsSync(path.join(dir, n)) && new RegExp(`[:\\[,{\\s-]\\s*["']?${id}["']?\\s*(?=[,}\\]#\\r\\n]|$)`, "m").test(fs.readFileSync(path.join(dir, n), "utf8")));
  if (uses.length) throw new ResearchError(`"${id}" is still shown in ${uses.join(" and ")} — take it out of the script first`);
  const doc = YAML.parseDocument(fs.readFileSync(f, "utf8"));
  doc.get("media").delete(id);
  fs.writeFileSync(f, doc.toString({ lineWidth: 0 }));
  const file = path.resolve(dir, String(m.file ?? ""));
  const shared = Object.values(loadResearch(dir).media).some((x) => path.resolve(dir, String(x.file ?? "")) === file);
  const removed = m.file && file.startsWith(path.join(dir, "media")) && !shared && fs.existsSync(file);
  if (removed) fs.rmSync(file);
  return { id, file: removed ? path.relative(dir, file).split(path.sep).join("/") : null };
}

/** copy <project>:<id> into this project's media/ + research.yaml */
export function reuseMedia(projectsDir, dir, ref, newId) {
  const [proj, id] = String(ref).split(":");
  const srcDir = path.join(projectsDir, proj ?? "");
  if (!proj || !id || !fs.existsSync(researchFile(srcDir))) throw new ResearchError(`reuse needs <project>:<id> (got "${ref}") — find one: node posts.mjs media list <words>`);
  const m = loadResearch(srcDir).media[id];
  if (!m) throw new ResearchError(`"${proj}" has no media "${id}" (it has: ${Object.keys(loadResearch(srcDir).media).join(", ") || "none"})`);
  const nid = newId ?? id;
  if (!/^[a-z0-9_]+$/i.test(nid)) throw new ResearchError(`--id: letters, digits and _ only`);
  fs.mkdirSync(path.join(dir, "media"), { recursive: true });
  const dest = path.join(dir, "media", nid + path.extname(m.file));
  fs.copyFileSync(m.file, dest);
  const entry = { file: `media/${path.basename(dest)}` };
  for (const k of ["source", "credit", "note"]) if (m[k]) entry[k] = m[k];
  if (m.kind !== "image" && (m.from || m.to < m.duration)) { entry.from = m.from; entry.to = m.to; }
  setMediaEntry(dir, nid, entry);
  return { id: nid, ...entry };
}
