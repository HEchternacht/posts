// cli/catalog.mjs — lib, asset, catalog commands.
import fs from "node:fs";
import path from "node:path";
import { PROJECTS, rel } from "../core/paths.mjs";
import { searchMedia } from "../media/research.mjs";
import { KINDS, setProject, upgrade, readLock, resolve, currentProject } from "../catalog/catalog.mjs";
import { search, buildIndex } from "../catalog/index.mjs";
import { newAsset, buildAsset, loadAsset, listAssets, TYPES3D } from "../catalog/library.mjs";
import { promote } from "../catalog/dream.mjs";

export const commands = {
  lib: {
    help: "lib [words] [--type kind] [--project p]   search people, props, places, widgets, motions, sfx, music, voices + the pictures/clips other projects already have",
    run(pos, f) {
      const q = pos.join(" "), r = search(q, f.type ?? null);
      const media = q && (!f.type || f.type === "media") ? searchMedia(PROJECTS, q).filter((m) => !m.ref.startsWith(`${currentProject()}:`)) : [];
      for (const m of media.slice(0, 10)) console.log(`${"media".padEnd(9)} ${m.ref}  ${m.kind}: ${m.note || m.id}  [${m.credit || "no credit"}]  → node posts.mjs media reuse <p> ${m.ref}`);
      if (!r.length) return media.length ? undefined : console.log(`nothing for "${q}"${f.type ? ` (${f.type})` : ""}. Kinds: ${Object.keys(KINDS).join(", ")}`);
      for (const i of r.slice(0, Number(f.max ?? 40)))
        console.log(`${i.kind.padEnd(9)} ${i.id}${i.source === "custom" ? " (project)" : ` v${i.version}`}  ${i.description}${i.spots?.length ? `  · spots: ${i.spots.join(", ")}` : ""}${i.props?.length ? `  · props: ${i.props.join(", ")}` : ""}${i.args?.length ? `  · args: ${i.args.join(", ")}` : ""}`);
      if (r.length > 40) console.log(`… ${r.length - 40} more (--max N)`);
    },
  },
  asset: {
    help: "asset new <character|prop|set> <id> [--from <id>] [--catalog] | build <type> <id>|all [--force] | show <type> <id>   (--project p)",
    async run(pos, f) {
      const [sub, type, id] = pos;
      if (sub === "new") {
        const file = newAsset(type, id, { from: f.from ?? null, toCatalog: !!f.catalog });
        console.log(`created ${rel(file)}\nedit it, then: node posts.mjs asset build ${type} ${id}${currentProject() ? ` --project ${currentProject()}` : ""}`);
      } else if (sub === "build") {
        const list = type === "all" ? [...listAssets("prop"), ...listAssets("character"), ...listAssets("set")].map((a) => [a.type, a.id]) : [[type, id]];
        for (const [t, i] of list) {
          if (!TYPES3D.includes(t)) throw new Error(`asset build <character|prop|set> <id>|all`);
          const r = await buildAsset(t, i, { force: !!f.force });
          console.log(`${r.cached ? "up to date" : `built in ${r.secs}s`}: ${t} ${i} → ${rel(r.thumb)}`);
        }
        if (list.length) buildIndex();
      } else if (sub === "show") {
        const a = loadAsset(type, id);
        console.log(`${type} ${id} — ${a.source}${a.version ? ` v${a.version}` : ""} — ${rel(a.file)}\n${fs.readFileSync(a.file, "utf8")}`);
      } else throw new Error(`asset new|build|show …\n${commands.asset.help}`);
    },
  },
  catalog: {
    help: "catalog index | pins <p> | upgrade <p> [kind/id] | promote <p> <kind>/<id> [--as id] [--golden png --at scene:beat] [--same id@N]   index, pins, re-pin; promote = dream writes the next catalog version",
    run(pos, f) {
      const [sub, p, key] = pos;
      if (sub === "index" || !sub) return console.log(`catalog/INDEX.md: ${buildIndex()} items`);
      if (sub === "pins") {
        setProject(p);
        const lock = readLock(p);
        if (!Object.keys(lock).length) return console.log(`${p} pins nothing yet (pins are written when an item is first used)`);
        for (const [k, v] of Object.entries(lock)) { const [kind, id] = k.split("/"); const latest = resolve(kind, id, { project: null })?.version; console.log(`${k.padEnd(30)} v${v}${latest !== v ? `  (catalog has v${latest})` : ""}`); }
        return;
      }
      if (sub === "promote") {
        const [kind, id] = String(key ?? "").split("/");
        if (!p || !kind || !id) throw new Error("catalog promote <p> <kind>/<id> [--as <generic id>] [--golden <still.png> --at <scene>:<beat>] [--same <id>@<N>]");
        const r = promote(p, kind, id, { as: typeof f.as === "string" ? f.as : null, golden: typeof f.golden === "string" ? f.golden : null, at: f.at != null ? String(f.at) : null, same: typeof f.same === "string" ? f.same : null });
        return console.log(r.same ? `marked projects/${p}/custom ${kind} ${id} as promoted: ${r.id}@${r.version}` : `✓ ${kind} ${r.id} v${r.version} -> ${rel(r.dir)}${r.golden ? `  golden: ${rel(r.golden)}` : ""}  (origin marked promoted; index rebuilt)`);
      }
      if (sub === "upgrade") { setProject(p); const ch = upgrade(p, key ?? null); return console.log(ch.length ? ch.join("\n") : "already on the latest versions"); }
      throw new Error(commands.catalog.help);
    },
  },
};
