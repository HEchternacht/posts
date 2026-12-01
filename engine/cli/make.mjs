// make.mjs — the commands that turn script.yaml into pictures and sound: check, scenes, still, sheet, voice, take, final…
// <p> is a project name; --dir <folder> works on any folder with a script.yaml + project.yaml (tests/baselines/<name>).
import fs from "node:fs";
import path from "node:path";
import { cfg } from "../core/config.mjs";
import { ROOT, existingProject, rel } from "../core/paths.mjs";
import { ScriptError, loadScript } from "../stage/script.mjs";
import { handle, lineNotes, loadVoiceFix, prepare, printTimeline, saveVoiceFix, screenNotes, unusedMedia, unusedNote } from "../stage/prepare.mjs";
import { providers, spoken, voiceLines } from "../voice/index.mjs";
import { PHONON_VOICES, customVoices } from "../voice/phonon.mjs";
import { VOICES } from "../stage/langs.mjs";
import { archiveFinal, langDirs, loadTakes, pick, renderTake, sheet, stageFinal, still, takeAll, takeStates, unchecked, verdict } from "../render/takes.mjs";
import { makeVersions } from "../stage/translate.mjs";
import { offload, pull, manifest } from "../core/storage.mjs";

/** each language version's final, next to the source's as out/<p>.<l>[.draft].mp4 + .srt (archiveFinal keeps them in vN) */
async function langFinals(p, { draft }) {
  for (const d of langDirs(p.dir)) {
    if (!fs.existsSync(path.join(d, "script.yaml"))) continue;
    const l = path.basename(d), r = await stageFinal(handle(d), { draft });
    for (const ext of [".mp4", ".srt"]) fs.copyFileSync(r.out.replace(/\.mp4$/, ext), path.join(p.out, `${p.name}.${l}${draft ? ".draft" : ""}${ext}`));
  }
}

export function target(pos, f) {
  if (f.dir) return handle(path.resolve(String(f.dir)));
  if (!pos[0]) throw new Error("missing project name (or --dir <folder>)");
  return handle(existingProject(pos[0]));
}
const words = (pos, f) => (f.dir ? pos : pos.slice(1));

/** check = the script is valid (fails only on real errors); taste rules (unused media, empty 3D wall, length vs spec) are printed as notes */
export async function check(p, { log = console.log } = {}) {
  const c = await prepare(p);
  printTimeline(c.timeline, log);
  const unused = unusedMedia(p);
  for (const n of [...(unused.length ? [unusedNote(p, unused)] : []), ...screenNotes(p, c.timeline), ...lineNotes(p, c.lines)]) log(`note: ${n}`);
  return c;
}

/** voice every line (cache), copy them to out/voice/NN-scene-who.wav and list them */
export async function stageVoice(p, { log = console.log } = {}) {
  const c = await prepare(p);
  const dir = path.join(p.out, "voice");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  c.lines.forEach((l, i) => {
    const r = c.res[i];
    const name = `${String(i + 1).padStart(2, "0")}-${l.scene}${l.who ? "-" + l.who : ""}.wav`;
    if (r.file) fs.copyFileSync(path.join(p.build, "audio", r.file), path.join(dir, name));
    log(`${String(i + 1).padStart(2)} ${String(r.duration.toFixed(1)).padStart(5)}s  ${(l.who ?? "narrator").padEnd(10)} ${l.text}`);
  });
  log(`\n${c.lines.length} line(s) -> ${rel(dir)}/  (a word sounds wrong: pronounce <p> <word> "sounds like"; one line: revoice <p> <n> --as "…" | --again)`);
  return c;
}

const sayLines = (p) => loadScript(p.file).script.scenes.flatMap((s) => s.beats.filter((b) => b.say).map((b) => b.say));

export const commands = {
  check: {
    projectArg: true,
    help: "check <p> | --dir <folder>   validate script.yaml + design.yaml, print the timeline, refuse what a viewer would miss",
    async run(pos, f) {
      const p = target(pos, f);
      await check(p);
      console.log(`\nOK — script is valid. Next: node posts.mjs still ${p.name} --scene <id>  (look at it)`);
    },
  },
  scenes: {
    projectArg: true,
    help: "scenes <p>   each scene: start–end seconds + beats (for still --at / --beat), total vs the spec length",
    async run(pos, f) {
      const p = target(pos, f), tl = (await prepare(p, { quiet: true })).timeline;
      for (const s of tl.scenes) console.log(`${s.id.padEnd(14)} ${(s.from / tl.fps).toFixed(1).padStart(6)}s - ${((s.from + s.frames) / tl.fps).toFixed(1).padStart(6)}s   ${s.beats.length} beats`);
      console.log(`total ${(tl.frames / tl.fps).toFixed(1)} s (spec ${p.spec.min_seconds}–${p.spec.max_seconds} s)`);
    },
  },
  still: {
    projectArg: true,
    help: "still <p> [--scene s] [--beat n] [--at seconds]   one frame → out/stills/<scene>-b<n>.png (or <scene>-f<frame>; each still its own file) + out/<p>.still.png = the latest (renders only that frame)",
    async run(pos, f) {
      const p = target(pos, f);
      const r = await still(p, { at: f.at ?? null, scene: f.scene ?? null, beat: f.beat ?? null });
      console.log(`still @${r.seconds.toFixed(2)}s (scene ${r.scene}) -> ${rel(r.out)}`);
    },
  },
  sheet: {
    projectArg: true,
    help: "sheet <p>   contact sheet, one tile per beat → out/<p>.sheet.png",
    async run(pos, f) {
      const r = await sheet(target(pos, f));
      console.log(`sheet (${r.beats} beats) -> ${rel(r.out)}  LOOK at it. 3D scenes are cached: only changed ones re-render.`);
    },
  },
  voice: {
    projectArg: true,
    help: "voice <p>   voice every line (cached) → out/voice/, list them",
    async run(pos, f) { await stageVoice(target(pos, f)); },
  },
  voices: {
    help: "voices [lang]   the voices you can cast (design.yaml cast.<id>.voice)",
    run(pos) {
      const lang = pos[0];
      console.log(`providers: ${providers().join(", ")} (now: ${cfg("tts.provider")})\n`);
      if (!lang || lang === "pt") {
        console.log("phonon (pt-BR, local):");
        for (const v of PHONON_VOICES) console.log(`  ${v.name.padEnd(11)} ${v.gender === "f" ? "female" : "male  "}  ${v.description}`);
      }
      const other = VOICES.filter((v) => (lang ? v.lang === lang : v.lang !== "pt"));
      if (other.length) console.log(`\ngradium${lang ? ` (${lang})` : " (other languages)"}: ${other.map((v) => `${v.name} (${v.lang}, ${v.gender})`).join(", ")}`);
      const cv = customVoices();
      if (cv.length) console.log(`\ncustom (catalog/voices, projects/<p>/custom/voices): ${cv.join(", ")}`);
      console.log(`\nin design.yaml: cast: { ana: { character: ana, voice: Isadora, color: "#ffd166" } }`);
    },
  },
  say: {
    projectArg: true,
    help: `say <p> "text" [--who <cast id>]   hear one line → out/say.wav`,
    async run(pos, f) {
      const p = target(pos, f), text = words(pos, f).join(" ");
      if (!text) throw new ScriptError(`usage: node posts.mjs say ${p.name} "text to hear" [--who <cast id>]`);
      const { script } = loadScript(p.file);
      const c = script.design?.cast?.[f.who];
      const v = c?.voice ? (typeof c.voice === "string" ? { speaker: c.voice } : c.voice) : {};
      const t = spoken(text, { ...script.pronounce, ...loadVoiceFix(p.dir).words });
      const [r] = await voiceLines([{ text: t, pace: script.pace, voice: v }], { ...script.voice, language: script.language }, path.join(p.build, "audio"));
      const out = path.join(p.out, "say.wav");
      if (r.file) fs.copyFileSync(path.join(p.build, "audio", r.file), out);
      console.log(`"${t}" (${r.duration.toFixed(1)}s) -> ${r.file ? rel(out) : "(voice: none — no audio)"}`);
    },
  },
  pronounce: {
    projectArg: true,
    help: `pronounce <p> <word> ["sounds like"]   fix a word in every line (audio only; no sounds-like = remove)`,
    async run(pos, f) {
      const p = target(pos, f), [word, ...rest] = words(pos, f), as = rest.join(" ").trim();
      if (!word) throw new ScriptError(`usage: node posts.mjs pronounce ${p.name} <word> "sounds like"   (no sounds-like = remove)`);
      const vf = loadVoiceFix(p.dir);
      if (as) vf.words[word] = as; else delete vf.words[word];
      saveVoiceFix(p.dir, vf);
      console.log(as ? `pronounce: ${word} → "${as}" (every line; subtitles keep "${word}")` : `pronounce: ${word} removed`);
      await stageVoice(p);
    },
  },
  revoice: {
    projectArg: true,
    help: `revoice <p> <line n> [--again] [--as "how to say it"] [--reset]   one line again (audio only; only it is synthesized)`,
    async run(pos, f) {
      const p = target(pos, f), n = Number(words(pos, f)[0]), says = sayLines(p);
      if (!(n >= 1 && n <= says.length)) throw new ScriptError(`usage: node posts.mjs revoice ${p.name} <line 1..${says.length}> [--again] [--as "how to say it"] [--reset]`);
      const vf = loadVoiceFix(p.dir), say = says[n - 1], fx = { ...vf.lines[say] };
      if (f.reset) delete vf.lines[say];
      else {
        if (typeof f.as === "string") { if (f.as.trim()) fx.as = f.as.trim(); else delete fx.as; }
        if (f.again) fx.redo = (fx.redo ?? 0) + 1;
        vf.lines[say] = fx;
      }
      saveVoiceFix(p.dir, vf);
      const now = vf.lines[say];
      console.log(`line ${n}: "${say}"${now?.as ? `\n  voiced as: "${now.as}" (subtitles keep the script's words)` : ""}${now?.redo ? `\n  take ${now.redo + 1}` : ""}`);
      await stageVoice(p);
    },
  },
  reword: {
    projectArg: true,
    help: `reword <p> <line n> "new words"   change what line n says in script.yaml (only those words), voice again; that scene's takes are outdated`,
    async run(pos, f) {
      const p = target(pos, f), [nn, ...rest] = words(pos, f), n = Number(nn), text = rest.join(" ").trim(), says = sayLines(p);
      if (!(n >= 1 && n <= says.length) || !text) throw new ScriptError(`usage: node posts.mjs reword ${p.name} <line 1..${says.length}> "new words"`);
      // a text edit, not a YAML rewrite: script.yaml keeps its comments and LaTeX (the YAML parser rejects "\text" escapes)
      const old = says[n - 1], raw = fs.readFileSync(p.file, "utf8");
      const hit = [JSON.stringify(old), `'${old.replace(/'/g, "''")}'`, old].map((q) => [q, raw.split(q).length - 1]).find(([, c]) => c > 0);
      if (!hit) throw new ScriptError(`reword: line ${n} ("${old}") is not written that way in ${rel(p.file)} — edit it there`);
      if (hit[1] > 1) throw new ScriptError(`reword: line ${n} ("${old}") is written ${hit[1]} times in ${rel(p.file)} — edit the right one there`);
      fs.writeFileSync(p.file, raw.replace(hit[0], () => JSON.stringify(text)));
      try { loadScript(p.file); } catch (e) { fs.writeFileSync(p.file, raw); throw e; }
      console.log(`line ${n}: "${old}" → "${text}"`);
      await stageVoice(p);
    },
  },
  take: {
    projectArg: true,
    help: "take <p> <scene|all> [--full] [--voice] [--again]   render scene takes (drafts unless --full); all = only what changed",
    async run(pos, f) {
      const p = target(pos, f), which = words(pos, f)[0];
      if (!which) throw new ScriptError(`usage: node posts.mjs take ${p.name} <scene id|all> [--full]`);
      const o = { draft: !f.full, voice: !!f.voice, again: !!f.again };
      if (which === "all") await takeAll(p, o);
      else await renderTake(p, which, o);
    },
  },
  retake: {
    projectArg: true,
    help: "retake <p> <scene> [--voice] [--full]   a new take of one scene (new performance; --voice = new voice too)",
    async run(pos, f) {
      const p = target(pos, f), id = words(pos, f)[0];
      if (!id) throw new ScriptError(`usage: node posts.mjs retake ${p.name} <scene id> [--voice]   (to change WHAT happens: node posts.mjs fix ${p.name} "…")`);
      if (f.note) throw new ScriptError(`retake --note is gone: node posts.mjs fix ${p.name} "${f.note}" (the AI changes the scene, then retakes it)`);
      await renderTake(p, id, { draft: !f.full, voice: !!f.voice });
    },
  },
  pick: {
    projectArg: true,
    help: "pick <p> <scene> <n>   use take n of that scene in the final",
    run(pos, f) {
      const p = target(pos, f), [id, n] = words(pos, f);
      pick(p, id, n);
      console.log(`scene "${id}": take ${n} picked`);
    },
  },
  verdict: {
    projectArg: true,
    help: `verdict <p> <scene>/take-<n> OK | "problem; problem (at Xs)"   the checker's answer on a take · verdict <p> --open: picked takes not OK yet (exit 1)`,
    run(pos, f) {
      const p = target(pos, f), [st, ...rest] = words(pos, f);
      if (f.open) {
        const o = unchecked(p);
        if (!o.length) return console.log("every picked take is checked OK");
        console.log(`picked takes not OK by the checker:\n${o.map((x) => `- ${x.scene}${x.take ? `/take-${x.take}` : ""}: ${x.why}`).join("\n")}`);
        process.exitCode = 1;
        return;
      }
      const m = String(st ?? "").match(/^([\w-]+)\/take-(\d+)$/);
      if (!m || !rest.length) throw new Error(`usage: ${commands.verdict.help}`);
      const c = verdict(p, m[1], m[2], rest.join(" "));
      console.log(`${m[1]}/take-${m[2]}: ${c.ok ? "OK" : "problem"} recorded`);
    },
  },
  takes: {
    projectArg: true,
    help: "takes <p> [--json]   every scene's takes: ok / outdated / none, [picked]",
    async run(pos, f) {
      const p = target(pos, f), states = await takeStates(p), T = loadTakes(p.dir);
      if (f.json) return console.log(JSON.stringify({ states, takes: T.scenes }));
      for (const [id, s] of Object.entries(states)) {
        const all = T.scenes[id]?.takes ?? [];
        console.log(`${id.padEnd(12)} ${s.state === "ok" ? "✓ ok      " : s.state === "none" ? "· no take " : "! outdated"} ${all.map((t) => `${t.n === T.scenes[id].pick ? "[" : ""}${t.n}${t.draft ? "d" : ""}${t.check ? (t.check.ok ? "✓" : "✗") : ""}${t.n === T.scenes[id].pick ? "]" : ""}`).join(" ")}  ${s.take ? s.take.file : ""}`);
      }
      console.log(`\n[n] = picked, d = draft, ✓/✗ = checker verdict. New take: retake ${p.name} <scene>. Pick: pick ${p.name} <scene> <n>`);
    },
  },
  final: {
    projectArg: true,
    help: `final <p> [--draft] [--note "…"]   the whole video → out/<p>.mp4 + .srt, kept in out/versions/vN`,
    async run(pos, f) {
      const p = target(pos, f), draft = !!f.draft;
      await stageFinal(p, { draft });
      await langFinals(p, { draft });
      archiveFinal(p, { draft, note: typeof f.note === "string" ? f.note : "" });
      if (!draft && cfg("storage.policy") === "cloud") {
        const r = offload(p.dir, { log: (s) => process.stdout.write(s) });
        console.log(r.moved.length ? `storage: ${(r.bytes / 1e6).toFixed(0)} MB moved to the cloud` : "storage: nothing to move");
      }
    },
  },
  lang: {
    projectArg: true,
    help: "lang <p> [--full]   the language versions of the VIDEO SPEC (spec.languages): translate (only what changed) → takes of each, in lang/<l>/",
    async run(pos, f) {
      const p = target(pos, f);
      for (const v of await makeVersions(p.dir)) {
        console.log(`── ${v.lang}: ${v.rebuilt ? "translated" : "translation unchanged"} → ${rel(v.dir)}`);
        await takeAll(handle(v.dir), { draft: !f.full });
      }
    },
  },
  storage: {
    projectArg: true,
    help: "storage <p> [offload|pull [<folder>]]   heavy folders in the cloud (storage.backend): what is there, move them out, bring them back",
    run(pos, f) {
      const p = target(pos, f), [sub, rel] = f.dir ? pos : pos.slice(1), log = (s) => process.stdout.write(s);
      if (sub === "offload") { const r = offload(p.dir, { log }); return console.log(r.moved.length ? `moved ${(r.bytes / 1e6).toFixed(0)} MB` : "nothing to move"); }
      if (sub === "pull") { const r = pull(p.dir, rel ?? null, { log }); return console.log(r.length ? `back: ${r.join(", ")}` : "nothing in the cloud"); }
      if (sub) throw new Error(`usage: ${commands.storage.help}`);
      const m = Object.entries(manifest(p.dir));
      console.log(m.length ? m.map(([k, v]) => `${k.padEnd(30)} ${(v.bytes / 1e6).toFixed(0).padStart(6)} MB  ${v.where}`).join("\n") : "everything is local");
    },
  },
  clean: {
    projectArg: true,
    help: "clean <p> [--takes]   drop the Blender frame caches (renders rebuild on demand); --takes also the takes",
    run(pos, f) {
      const p = target(pos, f);
      const du = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).reduce((a, x) => { try { const s = fs.statSync(path.join(d, String(x))); return a + (s.isFile() ? s.size : 0); } catch { return a; } }, 0) : 0);
      const langs = fs.existsSync(path.join(p.dir, "lang")) ? fs.readdirSync(path.join(p.dir, "lang")).map((l) => `lang/${l}/`) : [];
      let freed = 0;
      for (const v of ["", ...langs]) for (const d of [`${v}build/shots`, `${v}build/shots-draft`, `${v}build/shots-sheet`, ...(f.takes ? [`${v}takes`] : [])]) {
        const abs = path.join(p.dir, d); freed += du(abs); fs.rmSync(abs, { recursive: true, force: true });
        if (f.takes && d.endsWith("takes")) fs.rmSync(path.join(p.dir, v, "takes.json"), { force: true });
      }
      console.log(`freed ${(freed / 1e6).toFixed(0)} MB (Blender frames${f.takes ? " + takes" : ""}). Voice clips and your files are kept.`);
    },
  },
  test: {
    help: "test [--check]   the regression baselines (tests/baselines): check + a contact sheet each; the golden stills of the promoted catalog items (tests/golden) rendered again and compared (--check: no rendering)",
    async run(pos, f) {
      const dir = path.join(ROOT, "tests", "baselines");
      for (const name of fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "script.yaml")))) {
        const p = handle(path.join(dir, name));
        await check(p, { log: () => {} });
        if (f.check) { console.log(`${name.padEnd(18)} check OK`); continue; }
        const r = await sheet(p);
        console.log(`${name.padEnd(18)} OK -> ${rel(r.out)}`);
      }
      if (f.check) return;
      const { goldenCheck, SSIM_MIN } = await import("../catalog/dream.mjs");
      const g = await goldenCheck();
      for (const x of g) console.log(`${x.name.padEnd(30)} ${x.skip ? `skip (${x.skip})` : x.error ? `FAIL ${x.error}` : `${x.ok ? "OK  " : "FAIL"} ssim ${x.ssim.toFixed(4)} (min ${SSIM_MIN})`}`);
      const bad = g.filter((x) => !x.ok);
      if (bad.length) throw new Error(`${bad.length} golden still(s) changed: ${bad.map((x) => x.name).join(", ")} — the catalog version no longer renders like its origin`);
    },
  },
};
