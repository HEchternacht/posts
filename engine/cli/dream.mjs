// cli/dream.mjs — dream promote|feedback|both [--project p] [--dry] [--view ui|cli|both] · dream compare <a.png> <b.png>
// dream changes source code, so git is its undo: HEAD before, the "dream: …" commits after, one revert line for all of it.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, LOGS } from "../core/paths.mjs";
import { cfg } from "../core/config.mjs";
import { run as claudeRun } from "../agents/claude.mjs";
import { manual } from "../agents/prompt.mjs";
import { SCOPES, SSIM_MIN, candidates, candidateLines, compare, dreamPrompt, feedbackDigest } from "../catalog/dream.mjs";

const SYSTEM = "You are the maintainer of posts v2 (this repository), started by the human with `posts dream`. The task message is your manual and your work list. You may read and change engine/ and agents/. Verify every change (npm test, node posts.mjs test --check), commit each one with a message that starts with \"dream: \" and lists what it did, never ask questions in text: decide, and say in one line what the human should know.";

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trimEnd();
/** uncommitted changes, minus untracked projects/ and data/ (videos, the feedback db) */
export const dirty = () => git("status", "--porcelain").split("\n").filter((l) => l && !/^\?\? (projects|data)\//.test(l.replace(/\\/g, "/")));

/** after a dream: its commits, notes (soft), the undo line; appended to logs/dream.jsonl */
export function dreamGitReport(start, { scope, log = console.log } = {}) {
  const commits = git("log", "--format=%h %s", `${start}..HEAD`).split("\n").filter(Boolean).reverse();
  const off = commits.filter((c) => !/^\S+ dream: /.test(c)), left = dirty();
  log(`\n── dream git: ${commits.length} commit(s) since ${start.slice(0, 7)}`);
  for (const c of commits) log(`  ${c}`);
  if (off.length) log(`  note: ${off.length} commit(s) do not start with "dream: " — if on purpose, fine; else reword them`);
  if (left.length) log(`  note: uncommitted changes after the dream (review, then commit as "dream: …" or drop):\n${left.map((l) => `    ${l}`).join("\n")}`);
  if (commits.length) log(`  undo the whole dream: git revert --no-edit ${start.slice(0, 7)}..HEAD`);
  fs.mkdirSync(LOGS, { recursive: true });
  fs.appendFileSync(path.join(LOGS, "dream.jsonl"), JSON.stringify({ at: new Date().toISOString(), scope, start, end: git("rev-parse", "HEAD"), commits, uncommitted: left }) + "\n");
  return { commits, off, left };
}

export const commands = {
  dream: {
    help: `dream ${SCOPES.join("|")} [--project p] [--dry] [--view ui|cli|both]   an opus session promotes custom items to the catalog and/or fixes the feedback · dream compare <a.png> <b.png>`,
    async run(pos, f) {
      const [scope, a, b] = pos;
      if (scope === "compare") {
        if (!a || !b) throw new Error("dream compare <before.png> <after.png>");
        const r = compare(a, b);
        console.log(`SSIM ${r.ssim.toFixed(4)}  ${r.ok ? "OK (same look)" : `DIFFERENT (needs ≥ ${SSIM_MIN}): the origin changed — undo the parametrization that moved it`}`);
        if (!r.ok) process.exitCode = 1;
        return;
      }
      if (!SCOPES.includes(scope)) throw new Error(`usage: ${commands.dream.help}`);
      const project = f.project ?? null;
      if (f.dry) {
        if (scope !== "feedback") { const g = candidates({ project }); console.log(`PROMOTE — ${g.length} candidate group(s):\n${candidateLines(g) || "  (none)"}`); }
        if (scope !== "promote") { const d = feedbackDigest({ project }); console.log(`\nFEEDBACK — ${d.rows} reported, ${d.lookups} lookups:\n${d.text || "  (none open)"}`); }
        return;
      }
      const d = dreamPrompt(scope, { project });
      if (!d.promote && !d.feedback) return console.log("nothing to dream about: every custom item is promoted and no feedback is open");
      const before = dirty();
      if (before.length) console.log(`note: uncommitted changes before the dream (yours; dream commits only its own files, but commit or stash them for a clean history):\n${before.map((l) => `  ${l}`).join("\n")}`);
      const start = git("rev-parse", "HEAD");
      const m = manual("curator").meta;
      const r = await claudeRun({ project: null, task: `dream-${scope}`, role: "curator", model: m.model, effort: m.effort, prompt: d.prompt,
        tools: m.tools, hooks: false, system: SYSTEM, view: f.view ?? cfg("ai.view"), log: (s) => process.stdout.write(s) });
      console.log(`\n${r.result}`);
      dreamGitReport(start, { scope });
    },
  },
};
