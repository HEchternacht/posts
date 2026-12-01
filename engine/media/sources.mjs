// sources.mjs — free asset libraries, searched and downloaded by script (no browser). Same for the AI and the UI:
//   node posts.mjs find <kind> <words>          kind: sound | music | image | video | model | voice
//   node posts.mjs grab <n> [--id x] [--desc "..."] [--to <project>]
// grab puts the file in your user library (catalog: user_added, with credit + license) — or, with --to, into that
// project's research.yaml. Models become library props, decimated to low poly (the posts motto) when built.
// Sites that block scripts (e.g. pixabay.com): download in your browser, then add the file in the UI "My assets" tab
// (or node posts.mjs add <file> ...).
import { cfg } from "../core/config.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
import { currentProject } from "../catalog/catalog.mjs";
// the last find, per project (agents of different projects search at the same time): grab <n> picks from it
const lastFile = () => path.join(ROOT, "data", "finds", `${currentProject() ?? "_"}.json`);
const UA = "posts-video-tool/1.0 (local video generator)";
export const KINDS = ["sound", "music", "image", "video", "model", "voice"];
const LOW_POLY = cfg("assets.max_faces");

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, */*", ...headers } });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r.json();
}
const ccLabel = (l, v) => (l === "cc0" ? "CC0" : l === "pdm" ? "public domain" : `CC ${String(l).toUpperCase()} ${v ?? ""}`.trim());

/** each source: {name, kinds, key (env var, optional), note, search(q, kind) -> items, resolve?(item) -> direct url} */
export const SOURCES = [
  {
    name: "openverse", kinds: ["sound", "music", "image"], note: "Openverse (WordPress): CC audio (Freesound, Jamendo, ccMixter...) and CC images. No key.",
    async search(q, kind, { maxSeconds } = {}) {
      const ep = kind === "image" ? "images" : "audio";
      // a length filter: ask Openverse for short clips (shortest = under 30 s) and more of them, so enough survive the filter
      const short = ep === "audio" && maxSeconds != null && maxSeconds <= 30;
      const extra = (kind === "music" ? "&category=music" : "") + (short ? "&length=shortest" : "");
      const d = await getJson(`https://api.openverse.org/v1/${ep}/?q=${encodeURIComponent(q)}&license_type=commercial,modification&page_size=${short ? 20 : 12}${extra}`);
      return (d.results ?? []).map((r) => ({
        title: r.title, kind, url: r.url, ext: { mp3: ".mp3", mp32: ".mp3", wav: ".wav", ogg: ".ogg", flac: ".flac", jpg: ".jpg", jpeg: ".jpg", png: ".png", gif: ".gif", svg: ".svg", webp: ".webp" }[String(r.filetype ?? "").toLowerCase()] ?? (kind === "image" ? ".jpg" : ".mp3"),
        license: ccLabel(r.license, r.license_version), credit: `${r.creator ?? "?"} (${r.provider ?? r.source}), ${ccLabel(r.license, r.license_version)}`,
        landing: r.foreign_landing_url, info: r.duration ? `${(r.duration / 1000).toFixed(1)}s` : r.width ? `${r.width}x${r.height}` : "",
      }));
    },
  },
  {
    name: "wikimedia", kinds: ["image", "video"], note: "Wikimedia Commons: public domain / CC photos, posters, historic images, clips. No key.",
    async search(q, kind) {
      const ft = kind === "video" ? "filetype:video" : "filetype:bitmap";
      const d = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${ft} ${q}`)}&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|size|extmetadata&iiextmetadatafilter=LicenseShortName|Artist&iiurlwidth=1920&format=json`);
      const strip = (h) => String(h ?? "").replace(/<[^>]+>/g, "").trim();
      return Object.values(d.query?.pages ?? {}).map((p) => {
        const ii = p.imageinfo?.[0] ?? {}, md = ii.extmetadata ?? {};
        const url = kind === "image" && ii.thumburl ? ii.thumburl : ii.url;
        const lic = strip(md.LicenseShortName?.value) || "see page";
        return { title: p.title.replace(/^File:/, ""), kind, url, ext: path.extname(new URL(url).pathname).toLowerCase() || ".jpg", license: lic,
          credit: `${strip(md.Artist?.value) || "Wikimedia Commons"} (Wikimedia Commons), ${lic}`, landing: ii.descriptionurl, info: ii.width ? `${ii.width}x${ii.height}` : "" };
      });
    },
  },
  {
    name: "incompetech", kinds: ["music"], note: "incompetech: Kevin MacLeod's music, CC BY 4.0 (credit him). No key.",
    async search(q) {
      const all = await getJson("https://incompetech.com/music/royalty-free/pieces.json");
      const w = q.toLowerCase().split(/\s+/).filter(Boolean);
      const score = (p) => w.filter((x) => [p.title, p.genre, p.feel, p.instruments, p.description].join(" ").toLowerCase().includes(x)).length;
      return all.map((p) => ({ p, s: score(p) })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 12).map(({ p }) => ({
        title: p.title, kind: "music", url: `https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(p.filename)}`, ext: ".mp3",
        license: "CC BY 4.0", credit: `"${p.title}" Kevin MacLeod (incompetech.com), CC BY 4.0`, landing: "https://incompetech.com", info: `${p.length ?? ""} ${p.feel ?? ""}`.trim().slice(0, 14) }));
    },
  },
  {
    name: "ccmixter", kinds: ["music"], note: "ccMixter: CC BY music (credit the artist). No key.",
    async search(q) {
      const d = [];   // small pages: ccMixter's big responses overflow Node's header limit
      for (const off of [0, 2, 4, 6, 8]) {
        try { d.push(...await getJson(`https://ccmixter.org/api/query?f=json&search=${encodeURIComponent(q)}&lic=by&limit=2&offset=${off}`)); } catch { break; }
      }
      return (Array.isArray(d) ? d : []).map((r) => {
        const f = (r.files ?? []).find((x) => /\.mp3$/i.test(x.download_url ?? "")) ?? r.files?.[0];
        return f && { title: r.upload_name, kind: "music", url: f.download_url, ext: path.extname(f.download_url).toLowerCase() || ".mp3",
          license: r.license_name ?? "CC BY", credit: `${r.user_real_name ?? r.user_name} (ccMixter), ${r.license_name ?? "CC BY"}`, landing: r.file_page_url, info: f.file_format_info?.ps ?? "" };
      }).filter(Boolean);
    },
  },
  {
    name: "archive", kinds: ["video", "sound", "music"], note: "Internet Archive: public-domain films (Prelinger etc.) and audio. No key.",
    async search(q, kind) {
      const mt = kind === "video" ? "movies" : "audio";
      const d = await getJson(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${q}) AND mediatype:${mt} AND (licenseurl:*publicdomain* OR licenseurl:*zero*)`)}&fl[]=identifier&fl[]=title&fl[]=licenseurl&rows=10&output=json`);
      const out = [];
      for (const doc of d.response?.docs ?? []) {
        try {
          const m = await getJson(`https://archive.org/metadata/${doc.identifier}`);
          const f = (m.files ?? []).find((x) => (kind === "video" ? /h\.264|mpeg4/i : /mp3/i).test(x.format ?? "") && !/thumb/i.test(x.name));
          if (!f) continue;
          out.push({ title: String(doc.title).slice(0, 80), kind, url: `https://archive.org/download/${doc.identifier}/${encodeURIComponent(f.name)}`, ext: path.extname(f.name).toLowerCase(),
            license: /zero/.test(doc.licenseurl) ? "CC0" : "public domain", credit: `Internet Archive (${doc.identifier}), public domain`, landing: `https://archive.org/details/${doc.identifier}`,
            info: f.length ? `${Math.round(Number(f.length))}s` : f.size ? `${(f.size / 1e6).toFixed(0)}MB` : "" });
        } catch {}
      }
      return out;
    },
  },
  {
    name: "nasa", kinds: ["image", "video", "sound"], note: "NASA Images: space photos, video and audio (generally public domain; no NASA logo use). No key.",
    async search(q, kind) {
      const mt = kind === "sound" ? "audio" : kind;
      const d = await getJson(`https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=${mt}&page_size=10`);
      const out = [];
      for (const it of (d.collection?.items ?? []).slice(0, 10)) {
        try {
          const files = await getJson(it.href);
          const re = kind === "image" ? /~(large|orig)\.jpe?g$/i : kind === "video" ? /~(medium|orig)\.mp4$/i : /~orig\.(mp3|wav|m4a)$/i;
          const url = files.find((u) => /~medium\.mp4$|~large\.jpe?g$/i.test(u) && re.test(u)) ?? files.find((u) => re.test(u));
          if (!url) continue;
          const dd = it.data?.[0] ?? {};
          out.push({ title: dd.title, kind, url: url.replace(/^http:/, "https:"), ext: path.extname(new URL(url).pathname).toLowerCase(), license: "public domain (NASA)",
            credit: `NASA${dd.center ? ` ${dd.center}` : ""}`, landing: `https://images.nasa.gov/details/${dd.nasa_id}`, info: (dd.date_created ?? "").slice(0, 10) });
        } catch {}
      }
      return out;
    },
  },
  {
    name: "phonon-voices", kinds: ["voice"], note: "Gradium Phonon voice catalog (Apache-2.0): ready voices for the phonon TTS. No key.",
    async search(q) {
      const txt = await (await fetch("https://huggingface.co/gradium/phonon-voices/resolve/main/voices.jsonl", { headers: { "User-Agent": UA } })).text();
      const w = q.toLowerCase().split(/\s+/).filter(Boolean);
      return txt.split("\n").filter(Boolean).map((l) => JSON.parse(l))
        .filter((v) => String(v.locale ?? v.language ?? "").toLowerCase().startsWith("pt"))
        .filter((v) => !w.length || w.includes("all") || w.some((x) => x === String(v.gender).toLowerCase() || [v.name, v.age, v.description].join(" ").toLowerCase().includes(x)))
        .map((v) => ({ title: `${v.name} (${v.gender ?? "?"}, ${v.locale})`, kind: "voice", url: `https://huggingface.co/gradium/phonon-voices/resolve/main/voices/${v.voice_id}.safetensors`,
          ext: ".safetensors", license: "Apache-2.0", credit: "Gradium phonon-voices", landing: "https://huggingface.co/gradium/phonon-voices", info: String(v.description ?? "").slice(0, 14), name: v.name }));
    },
  },
  {
    name: "sketchfab", kinds: ["model"], key: "SKETCHFAB_TOKEN",
    note: "Sketchfab: CC0/CC-BY downloadable models, filtered to <= 8000 faces (low poly). Search is open; downloading needs your free token (sketchfab.com > Settings > Password & API) in SKETCHFAB_TOKEN.",
    async search(q) {
      const d = await getJson(`https://api.sketchfab.com/v3/search?type=models&q=${encodeURIComponent(q)}&downloadable=true&license=cc0&max_face_count=${LOW_POLY}&count=12`);
      const d2 = await getJson(`https://api.sketchfab.com/v3/search?type=models&q=${encodeURIComponent(q)}&downloadable=true&license=by&max_face_count=${LOW_POLY}&count=8`).catch(() => ({ results: [] }));
      return [...(d.results ?? []), ...(d2.results ?? [])].filter((r) => r.faceCount > 0).map((r) => ({ title: r.name, kind: "model", url: null, ext: ".glb", uid: r.uid, faces: r.faceCount,
        license: r.license?.label ?? "CC", credit: `${r.user?.displayName ?? r.user?.username} (Sketchfab), ${r.license?.label ?? "CC"}`, landing: r.viewerUrl, info: `${r.faceCount} faces low poly` }));
    },
    async resolve(item) {
      const t = process.env.SKETCHFAB_TOKEN;
      if (!t) throw new Error("Sketchfab downloads need your free token: sketchfab.com > Settings > Password & API, then set SKETCHFAB_TOKEN");
      const d = await getJson(`https://api.sketchfab.com/v3/models/${item.uid}/download`, { Authorization: `Token ${t}` });
      if (!d.glb?.url) throw new Error("Sketchfab returned no .glb for this model");
      return d.glb.url;
    },
  },
  {
    name: "polypizza", kinds: ["model"], key: "POLYPIZZA_KEY",
    note: "Poly Pizza: low-poly models (Quaternius, Kenney, Google Poly), CC0/CC-BY. Needs your free key (poly.pizza account settings) in POLYPIZZA_KEY.",
    async search(q) {
      const k = process.env.POLYPIZZA_KEY;
      if (!k) throw new Error("set POLYPIZZA_KEY (free: poly.pizza account settings) to search Poly Pizza");
      const d = await getJson(`https://api.poly.pizza/v1.1/search/${encodeURIComponent(q)}`, { "x-auth-token": k });
      return (d.results ?? []).slice(0, 12).map((r) => ({ title: r.Title, kind: "model", url: r.Download, ext: ".glb", faces: r["Tri Count"],
        license: r.Licence ?? "CC", credit: `${r.Creator?.Username ?? "?"} (Poly Pizza), ${r.Licence ?? "CC"}`, landing: `https://poly.pizza/m/${r.ID}`, info: `${r["Tri Count"] ?? "?"} tris` }));
    },
  },
  {
    name: "pixabay", kinds: ["image", "video"], key: "PIXABAY_KEY",
    note: "Pixabay API (images + videos; its sound effects are browser-only: download them and add them in 'My assets'). Free key: pixabay.com/api/docs -> PIXABAY_KEY.",
    async search(q, kind) {
      const k = process.env.PIXABAY_KEY;
      if (!k) throw new Error("set PIXABAY_KEY (free: pixabay.com/api/docs) to search Pixabay");
      const d = await getJson(`https://pixabay.com/api/${kind === "video" ? "videos/" : ""}?key=${k}&q=${encodeURIComponent(q)}&per_page=12&safesearch=true`);
      return (d.hits ?? []).map((h) => {
        const url = kind === "video" ? (h.videos?.large?.url || h.videos?.medium?.url) : h.largeImageURL;
        return { title: h.tags, kind, url, ext: kind === "video" ? ".mp4" : path.extname(new URL(url).pathname) || ".jpg", license: "Pixabay License",
          credit: `${h.user} (Pixabay)`, landing: h.pageURL, info: kind === "video" ? `${h.duration}s` : `${h.imageWidth}x${h.imageHeight}` };
      });
    },
  },
  {
    name: "pexels", kinds: ["image", "video"], key: "PEXELS_KEY",
    note: "Pexels API (photos + videos, credit the author). Free key: pexels.com/api -> PEXELS_KEY.",
    async search(q, kind) {
      const k = process.env.PEXELS_KEY;
      if (!k) throw new Error("set PEXELS_KEY (free: pexels.com/api) to search Pexels");
      const d = await getJson(kind === "video" ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=12` : `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=12`, { Authorization: k });
      return (kind === "video" ? d.videos ?? [] : d.photos ?? []).map((r) => {
        const url = kind === "video" ? ([...(r.video_files ?? [])].filter((f) => f.width <= 1920).sort((a, b) => b.width - a.width)[0]?.link) : r.src?.large2x ?? r.src?.original;
        return url && { title: r.alt || r.url?.split("/").filter(Boolean).pop(), kind, url, ext: kind === "video" ? ".mp4" : ".jpg", license: "Pexels License",
          credit: `${r.photographer ?? r.user?.name} (Pexels)`, landing: r.url, info: kind === "video" ? `${r.duration}s` : `${r.width}x${r.height}` };
      }).filter(Boolean);
    },
  },
  {
    name: "tmdb", kinds: ["image"], key: "TMDB_KEY",
    note: "TMDB: movie + series posters and stills (find image <title only, no 'poster'> --source tmdb). Free key: themoviedb.org > Settings > API -> TMDB_KEY (the API key or the read access token).",
    async search(q) {
      const k = process.env.TMDB_KEY;
      if (!k) throw new Error("set TMDB_KEY (free: themoviedb.org/settings/api) to search movie posters");
      const bearer = k.length > 40;     // v4 read access token (long JWT) vs v3 api key
      const d = await getJson(`https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(q)}&include_adult=false${bearer ? "" : `&api_key=${k}`}`, bearer ? { Authorization: `Bearer ${k}` } : {});
      const out = [];
      for (const r of (d.results ?? []).filter((r) => r.media_type !== "person").slice(0, 6)) {
        const name = r.title ?? r.name, year = (r.release_date ?? r.first_air_date ?? "").slice(0, 4), landing = `https://www.themoviedb.org/${r.media_type}/${r.id}`;
        const one = (p, what) => p && out.push({ title: `${name} ${year} ${what}`, kind: "image", url: `https://image.tmdb.org/t/p/original${p}`, ext: ".jpg",
          license: "poster/still © its studio (fair-use commentary)", credit: `${name} (${year}) — via TMDB`, landing, info: what });
        one(r.poster_path, "poster"); one(r.backdrop_path, "still");
      }
      return out;
    },
  },
  {
    name: "blendkit", kinds: ["model"], key: "BLENDKIT_API_KEY",
    note: "BlendKit: search is open (free models only, sorted lightest first). Downloading needs your free API key: blendkit.com > profile > API key, then set BLENDKIT_API_KEY. Keep it low poly — heavy models get decimated.",
    async search(q) {
      const d = await getJson(`https://www.blendkit.com/api/v1/search/?query=${encodeURIComponent(`asset_type:model is_free:true ${q}`)}&page_size=24`);
      return (d.results ?? []).map((r) => {
        const faces = Number(r.dictParameters?.faceCount ?? 0);
        return { title: r.name, kind: "model", url: null, ext: ".blend", id: r.id, files: r.files, faces,
          license: r.license === "cc_zero" ? "CC0" : "royalty free (BlendKit)", credit: `${r.author?.fullName ?? "?"} (BlendKit)`,
          landing: `https://www.blendkit.com/asset-gallery-detail/${r.id}/`, info: `${faces || "?"} faces${faces > LOW_POLY ? " (heavy: will be decimated)" : " low poly"}` };
      }).sort((a, b) => (a.faces || 1e9) - (b.faces || 1e9)).slice(0, 12);
    },
    async resolve(item) {
      const key = process.env.BLENDKIT_API_KEY;
      if (!key) throw new Error("BlendKit downloads need your free API key: blendkit.com > profile > API key, then set BLENDKIT_API_KEY (or download it in Blender with the BlendKit add-on and add the .blend in the UI 'My assets' tab)");
      const f = (item.files ?? []).find((x) => x.fileType === "blend");
      if (!f?.downloadUrl) throw new Error("no .blend file listed for this asset");
      const d = await getJson(`${f.downloadUrl}?scene_uuid=${crypto.randomUUID()}`, { Authorization: `Bearer ${key}` });
      if (!d.filePath) throw new Error("BlendKit did not return a download link (is the key valid?)");
      return d.filePath;
    },
  },
];

/** search every source that has this kind (or only `source`) -> numbered items, remembered for grab */
/** an item's length in seconds, from its info ("1.2s", "45s", "3:12 calm"), or null when the source doesn't say */
export function seconds(it) {
  const s = String(it.info ?? "");
  let m = s.match(/^(\d+(?:\.\d+)?)s\b/);
  if (m) return Number(m[1]);
  m = s.match(/^(\d+):(\d{2})\b/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** filters: minSeconds / maxSeconds (sound, music, video) — items whose length is unknown are left out when one is set */
export async function find(kind, q, { source = null, minSeconds = null, maxSeconds = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`kind "${kind}" — use ${KINDS.join(", ")}`);
  const srcs = SOURCES.filter((s) => s.kinds.includes(kind) && (!source || s.name === source));
  if (!srcs.length) throw new Error(`no free source for "${kind}"${source ? ` named ${source}` : ""} — sources: ${SOURCES.map((s) => `${s.name} (${s.kinds.join("/")})`).join(", ")}`);
  // visual identity: posts is low poly — 3D searches always ask for low-poly models
  if (kind === "model" && cfg("assets.low_poly_prefix") && !/low.?poly/i.test(q)) q = `low poly ${q}`;
  const items = [], errors = [];
  for (const s of srcs) {
    try { for (const it of await s.search(q, kind, { maxSeconds })) items.push({ ...it, source: s.name, seconds: seconds(it) }); } catch (e) { errors.push(`${s.name}: ${e.message}`); }
  }
  if ((minSeconds != null || maxSeconds != null) && kind !== "image" && kind !== "model") {   // a picture has no length: the filter never hides it
    const before = items.length;
    items.splice(0, items.length, ...items.filter((it) => it.seconds != null && (minSeconds == null || it.seconds >= minSeconds) && (maxSeconds == null || it.seconds <= maxSeconds)));
    if (before > items.length) errors.push(`${before - items.length} result(s) hidden by the length filter (${minSeconds ?? 0}–${maxSeconds ?? "∞"} s, or no length given)`);
  }
  items.forEach((it, i) => { it.n = i + 1; });
  fs.mkdirSync(path.dirname(lastFile()), { recursive: true });
  fs.writeFileSync(lastFile(), JSON.stringify({ kind, q, items }, null, 1));
  return { items, errors, notes: srcs.map((s) => s.note) };
}

export const lastFind = () => { try { return JSON.parse(fs.readFileSync(lastFile(), "utf8")); } catch { return { items: [] }; } };

/** download item n of the last find to a temp file -> {file, item} */
export async function download(n) {
  const last = lastFind(), it = last.items.find((x) => x.n === Number(n)), p = currentProject();
  if (!last.items.length) throw new Error(`no search kept for ${p ? `project ${p}` : "no project"} — media find and media grab need the same --project: node posts.mjs media find <kind> <words> --project <p>`);
  if (!it) throw new Error(`no result #${n}: the last search ("${last.q}") has ${last.items.length} result(s), 1–${last.items.length}`);
  const src = SOURCES.find((s) => s.name === it.source);
  const url = it.url ?? (await src.resolve(it));
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status} (${new URL(url).host})`);
  const file = path.join(os.tmpdir(), `posts-grab-${Date.now()}${it.ext || path.extname(new URL(url).pathname) || ""}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return { file, item: it };
}
