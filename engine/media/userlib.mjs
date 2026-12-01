// userlib.mjs — your own files (sounds, music, pictures, clips, voices, 3D models) as catalog items.
//   sound → sfx · music → music · image / video → media · voice (.safetensors) → voices · model → a prop (decimated to low poly)
// Without a project they go to the common catalog (catalog/<kind>/<id>/1/); with one, to projects/<p>/custom/<kind>/<id>/.
// The UI Assets tab (upload) and `node posts.mjs media add <file> …` both land here. Use them by id anywhere.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { resolve, customDir, catalogDir, catalogVersions, currentProject, forget } from "../catalog/catalog.mjs";

export const USER_KINDS = {
  sound: [".mp3", ".wav", ".ogg", ".m4a", ".flac"],
  music: [".mp3", ".wav", ".ogg", ".m4a", ".flac"],
  voice: [".safetensors"],
  image: [".png", ".jpg", ".jpeg", ".webp", ".gif"],
  video: [".mp4", ".webm", ".mov", ".mkv"],
  model: [".glb", ".gltf", ".blend", ".fbx", ".obj"],
};
const CATALOG_KIND = { sound: "sfx", music: "music", image: "media", video: "media", voice: "voice", model: "prop" };
const MAIN = { sound: "sound", music: "track", image: "image", video: "video", voice: "voice" };

export class UserAssetError extends Error {}

const readMeta = (r) => { try { return YAML.parse(fs.readFileSync(path.join(r.dir, "item.yaml"), "utf8")) ?? {}; } catch { return {}; } };

/** a media id in the catalog / project custom → {id, kind: "audio"|"image"|"video"|"voice", userKind, path, credit, …} or null */
export function userMedia(id) {
  for (const k of ["media", "music", "sfx", "voice"]) {
    const r = resolve(k, String(id), { pin: true });
    if (!r) continue;
    const y = readMeta(r), p = path.join(r.dir, String(y.file ?? ""));
    if (!y.file || !fs.existsSync(p)) continue;
    const kind = k === "media" ? (y.media ?? (USER_KINDS.video.includes(path.extname(p).toLowerCase()) ? "video" : "image")) : k === "voice" ? "voice" : "audio";
    return { id: String(id), ...y, userKind: k === "sfx" ? "sound" : k === "music" ? "music" : kind, kind, path: p, source: r.source };
  }
  return null;
}

/** copy a file in as a catalog (or, with a current project, a project) item. kind is guessed from the extension. */
export function addUserAsset(src, { id, kind, description = "", tags = [], credit = "", license = "", source = "", height = null, toProject = currentProject() } = {}) {
  if (!fs.existsSync(src)) throw new UserAssetError(`file not found: ${src}`);
  const ext = path.extname(src).toLowerCase();
  kind ??= Object.entries(USER_KINDS).find(([, exts]) => exts.includes(ext))?.[0];
  if (!USER_KINDS[kind]) throw new UserAssetError(`kind "${kind}" — use ${Object.keys(USER_KINDS).join(", ")}`);
  if (!USER_KINDS[kind].includes(ext)) throw new UserAssetError(`${kind} files are ${USER_KINDS[kind].join(" ")} (got ${ext || "no extension"})`);
  id = String(id || path.basename(src, ext)).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!id) throw new UserAssetError("give an id (letters, digits, _)");
  const ck = CATALOG_KIND[kind];
  const exists = resolve(ck, id, { project: toProject });
  if (exists && (exists.source === "custom" || !toProject)) throw new UserAssetError(`${ck} "${id}" already exists (${path.relative(process.cwd(), exists.dir)}): pick another --id`);
  const dir = toProject ? customDir(toProject, ck, id) : catalogDir(ck, id, (catalogVersions(ck, id).at(-1) ?? 0) + 1);
  fs.mkdirSync(dir, { recursive: true });
  const tagList = (Array.isArray(tags) ? tags : String(tags).split(/[,\s]+/)).filter(Boolean).map(String);
  const meta = { name: id, description: String(description), tags: tagList, added: new Date().toISOString().slice(0, 10),
    ...(credit ? { credit: String(credit) } : {}), ...(license ? { license: String(license) } : {}), ...(source ? { source: String(source) } : {}) };
  if (kind === "model") {     // a prop: the builder imports it, centers it, scales it and decimates it (low poly)
    const file = `model${ext}`;
    fs.copyFileSync(src, path.join(dir, file));
    fs.writeFileSync(path.join(dir, "prop.yaml"), `# user-added model (low poly: decimated to max_faces when built)\n${YAML.stringify({ ...meta, tags: [...new Set([...tagList, "user_added"])], model: file, height: Number(height) || 1.0 })}`);
  } else {
    const file = `${MAIN[kind]}${ext}`;
    fs.copyFileSync(src, path.join(dir, file));
    fs.writeFileSync(path.join(dir, "item.yaml"), YAML.stringify({ ...meta, file, ...(kind === "image" || kind === "video" ? { media: kind } : {}), ...(kind === "voice" ? { provider: "phonon" } : {}) }));
  }
  forget();
  return { id, kind, catalogKind: ck, dir, where: toProject ? `projects/${toProject}/custom` : "catalog" };
}

/** how to use one in script.yaml / design.yaml */
export const usage = (e) => ({ sound: `sfx: ${e.id}`, music: `music: { file: ${e.id} }`, voice: `voice: { speaker: ${e.id} }`, image: `show: { image: ${e.id} }`, video: `show: { video: ${e.id} }`, model: `props: { x: { asset: ${e.id}, at: [0, 2] } }` })[e.kind];
