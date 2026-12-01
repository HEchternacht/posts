// index.mjs — catalog/INDEX.md + index.json: one line per item (agents get lines, never folders). Rebuilt after every
// change to the catalog. indexLines(kinds) also includes the current project's custom items (for prompts).
import fs from "node:fs";
import path from "node:path";
import { CATALOG, rel } from "../core/paths.mjs";
import { KINDS, ids, resolve, meta, catalogVersions, currentProject, setProject } from "./catalog.mjs";
import { rank } from "../core/suggest.mjs";

/** every item visible to the current project as {kind, id, name, description, tags, source, version, versions, thumb, spots, file} */
export function items(kinds = Object.keys(KINDS)) {
  return kinds.flatMap((kind) => ids(kind).flatMap((id) => {
    const r = resolve(kind, id);
    if (!r) return [];     // removed while listing (another process deleted it)
    const y = meta(r), thumb = path.join(r.dir, "thumb.png");
    const spots = kind === "set" ? [...Object.keys(y.marks ?? {}), ...(y.items ?? []).filter((i) => i.id).map((i) => String(i.id))] : undefined;
    return [{ kind, id, name: y.name ?? id, description: y.description ?? "", tags: (y.tags ?? []).map(String), source: r.source, version: r.version,
      versions: catalogVersions(kind, id), thumb: fs.existsSync(thumb) ? rel(thumb) : null, spots, props: y.props, args: y.args, promoted: y.promoted, file: rel(r.file) }];
  }));
}

const line = (i) => `- ${i.id}${i.source === "custom" ? " (project)" : ""}: ${i.description || i.name}${i.tags.length ? ` [${i.tags.join(", ")}]` : ""}${i.spots?.length ? ` · spots: ${i.spots.join(", ")}` : ""}${i.props?.length ? ` · props: ${i.props.join(", ")}` : ""}${i.args?.length ? ` · args: ${i.args.join(", ")}` : ""}`;

/** compact lines for a prompt: "## people\n- ana: …" */
export function indexLines(kinds = Object.keys(KINDS)) {
  const all = items(kinds);
  return kinds.map((k) => { const l = all.filter((i) => i.kind === k); return l.length ? `${KINDS[k].dir}:\n${l.map(line).join("\n")}` : ""; }).filter(Boolean).join("\n\n");
}

/** rebuild catalog/INDEX.md + index.json (catalog only, no project) */
export function buildIndex() {
  const keep = currentProject();
  setProject(null);
  try {
    const all = items();
    fs.writeFileSync(path.join(CATALOG, "index.json"), JSON.stringify(all, null, 1));
    fs.writeFileSync(path.join(CATALOG, "INDEX.md"), `# catalog (generated — do not edit). Search: node posts.mjs lib <words> [--type kind]\n\n${indexLines()}\n`);
    return all.length;
  } finally { setProject(keep); }
}

/** search visible items (project custom + catalog) */
export const search = (q, kind = null) => rank(items(kind ? [kind] : Object.keys(KINDS)), q);
