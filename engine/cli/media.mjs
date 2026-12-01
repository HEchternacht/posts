// media.mjs — real-world media (pictures, clips, sounds) and the sound effects:
//   media find | grab | fetch | reuse | list | add   ·   sfx [build]   ·   fx
import fs from "node:fs";
import path from "node:path";
import { PROJECTS, existingProject, rel } from "../core/paths.mjs";
import { setProject } from "../catalog/catalog.mjs";
import { SOURCES, KINDS, download, find, lastFind } from "../media/sources.mjs";
import { dropMedia, fetchMedia, loadResearch, researchSummary, reuseMedia, searchMedia, setMediaEntry } from "../media/research.mjs";
import { addUserAsset, usage } from "../media/userlib.mjs";
import { FX, SFX, SOUND, buildSfx, sfxIds } from "../media/effects.mjs";
import { buildAsset } from "../catalog/library.mjs";
import { buildIndex } from "../catalog/index.mjs";

const USAGE = `media find <${KINDS.filter((k) => k !== "voice").join("|")}> <english words> [--source s] [--min s --max s]
  media grab <n> --id <id> --project <p> [--desc "…"]     a find result → projects/<p>/media + research.yaml (with its credit)
  media fetch <p> <url> --id <id> [--from s --to s] --credit "who made it"   a direct file, or a video page (yt-dlp)
  media reuse <p> <other project>:<id> [--id new]          a file another project already has
  media drop <p> <id>                                      a picture/clip you decided not to use: its research.yaml entry + file
  media list [words]                                       media every project has (for reuse)
  media show <p>                                           this project's research.yaml media
  media add <file> [--project p] [--id x] [--kind k] [--desc "…"] [--credit "…"] [--license "…"]
                                                            your own file → the catalog (or projects/<p>/custom with --project)`;

const project = (p) => { const dir = existingProject(p); setProject(p); return dir; };
/** --project, else the project of the agent session running this command (find and grab must share it: searches are kept per project) */
const projectOf = (f) => (typeof f.project === "string" ? f.project : process.env.POSTS_PROJECT || null);
const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);

export const commands = {
  media: {
    help: "media find|grab|fetch|reuse|list|show|add …   real pictures, clips and sounds (node posts.mjs media for the details)",
    async run(pos, f) {
      const [sub, ...rest] = pos;
      switch (sub) {
        case "find": {
          const [kind, ...w] = rest, q = w.join(" ");
          if (!KINDS.includes(kind) || !q) throw new Error(`usage: ${USAGE.split("\n")[0]}\n  sources: ${SOURCES.map((x) => `${x.name}: ${x.kinds.join("/")}`).join(", ")}`);
          if (projectOf(f)) project(projectOf(f));
          const num = (k) => (f[k] != null && f[k] !== true ? Number(f[k]) : null);
          const r = await find(kind, q, { source: f.source ?? null, minSeconds: num("min"), maxSeconds: num("max") });
          for (const it of r.items) console.log(`${String(it.n).padStart(3)}  ${String(it.title).slice(0, 48).padEnd(48)} ${String(it.info ?? "").padEnd(14)} ${it.license}  [${it.source}]`);
          for (const e of r.errors) console.log(`  ! ${e}`);
          if (!r.items.length) console.log("nothing found — try other words (English works best)");
          console.log(`\nnotes: ${r.notes.join(" | ")}\nGet one: node posts.mjs media grab <n> --id <name> --project <p>   (grab now: the next find replaces this list)`);
          return;
        }
        case "grab": {
          const n = rest[0];
          if (!n || !projectOf(f)) throw new Error(`usage: media grab <n> --id <id> --project <p>   (n from the last media find)`);
          const dir = project(projectOf(f));
          const { file, item } = await download(n);
          try {
            const id = f.id ? String(f.id) : slug(item.title);
            if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`--id: lowercase letters, digits and _ only (got "${id}")`);
            fs.mkdirSync(path.join(dir, "media"), { recursive: true });
            const dest = path.join(dir, "media", `${id}${item.ext || path.extname(file)}`);
            fs.copyFileSync(file, dest);
            setMediaEntry(dir, id, { file: `media/${path.basename(dest)}`, source: item.landing ?? item.url, credit: item.credit, note: typeof f.desc === "string" ? f.desc : item.title });
            console.log(`✓ ${id} -> ${rel(dest)} (result #${n} of the find "${lastFind().q}"; research.yaml, credit: ${item.credit}${item.license && !String(item.credit).includes(item.license) ? `, ${item.license}` : ""})`);
          } finally { fs.rmSync(file, { force: true }); }
          return;
        }
        case "fetch": {
          const [p, url] = rest;
          if (!p || !url) throw new Error(`usage: media fetch <p> <url> --id <id> [--from s --to s] --credit "who made it"`);
          const dir = project(p);
          const e = await fetchMedia(dir, url, { id: f.id ?? undefined, from: f.from ?? undefined, to: f.to ?? undefined, credit: f.credit ?? undefined });
          console.log(`✓ ${e.id} -> projects/${p}/${e.file}  (research.yaml${e.credit ? "" : "; add a credit: — it shows on screen"})`);
          return;
        }
        case "reuse": {
          const [p, ref] = rest;
          if (!p || !ref) throw new Error(`usage: media reuse <p> <other project>:<id> [--id new]   (find one: media list <words>)`);
          const dir = project(p);
          const e = reuseMedia(PROJECTS, dir, ref, f.id ?? undefined);
          console.log(`✓ ${e.id} -> projects/${p}/${e.file} (research.yaml)`);
          return;
        }
        case "drop": {
          const [p, id] = rest;
          if (!p || !id) throw new Error("usage: media drop <p> <id>");
          const r = dropMedia(project(p), id);
          console.log(`✓ dropped ${id}${r.file ? ` (+ ${r.file})` : ""} from ${p}/research.yaml`);
          return;
        }
        case "list": {
          const hits = searchMedia(PROJECTS, rest.join(" "));
          for (const m of hits) console.log(`${m.ref.padEnd(32)} ${m.kind.padEnd(6)} ${m.note || m.id}  [${m.credit || "no credit"}]`);
          console.log(`\n${hits.length} media. Reuse one: node posts.mjs media reuse <p> <project>:<id>`);
          return;
        }
        case "show": {
          const dir = project(rest[0] ?? f.project);
          console.log(researchSummary(loadResearch(dir)));
          return;
        }
        case "add": {
          const file = rest[0];
          if (!file) throw new Error(`usage: ${USAGE.split("\n").at(-2).trim()}`);
          if (f.project) project(f.project); else setProject(null);
          const e = addUserAsset(path.resolve(file), { id: f.id, kind: f.kind, description: f.desc ?? "", tags: f.tags ?? [], credit: f.credit ?? "", license: f.license ?? "", source: f.source ?? "", height: f.height ?? null, toProject: f.project ?? null });
          if (e.kind === "model") await buildAsset("prop", e.id);
          buildIndex();
          console.log(`✓ ${e.kind} "${e.id}" -> ${rel(e.dir)} (${e.where}). Use it: ${usage(e)}`);
          return;
        }
        default:
          console.log(USAGE);
      }
    },
  },
  sfx: {
    help: "sfx [build [--force]]   the sound-effect library (catalog/sfx + project custom); build = generate the built-in ones",
    run(pos, f) {
      if (f.project) project(f.project);
      if (pos[0] === "build") { console.log(`generated: ${buildSfx({ force: !!f.force }).join(" ") || "(all present; --force to redo)"}`); buildIndex(); }
      for (const id of sfxIds()) console.log(`  ${id.padEnd(12)} ${SFX[id]?.[0] ?? ""}`);
      console.log(`\nin a beat: sfx: boom   or   sfx: { file: boom, volume: 0.3 }   (dips while someone talks)`);
    },
  },
  fx: {
    help: "fx   the visual effects (beat key fx:) and the sound each plays",
    run() {
      for (const [k, d] of Object.entries(FX)) console.log(`  ${k.padEnd(10)} ${d}  (sound: ${SOUND[k]})`);
      console.log(`\nin a beat: fx: sparks | fx: [flash, sparks] | fx: { sparks: car1 } | fx: { kind: glow, at: ana, sound: false }`);
    },
  },
};
