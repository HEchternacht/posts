// cli/dream.mjs — dream promote|feedback|both [--project p] [--dry] [--view ui|cli|both] · dream compare <a.png> <b.png>
import { cfg } from "../core/config.mjs";
import { run as claudeRun } from "../agents/claude.mjs";
import { manual } from "../agents/prompt.mjs";
import { SCOPES, SSIM_MIN, candidates, candidateLines, compare, dreamPrompt, feedbackDigest } from "../catalog/dream.mjs";

const SYSTEM = "You are the maintainer of posts v2 (this repository), started by the human with `posts dream`. The task message is your manual and your work list. You may read and change engine/ and agents/. Verify every change (npm test, node posts.mjs test --check), commit each one, never ask questions in text: decide, and say in one line what the human should know.";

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
      const m = manual("curator").meta;
      const r = await claudeRun({ project: null, task: `dream-${scope}`, role: "curator", model: m.model, effort: m.effort, prompt: d.prompt,
        tools: m.tools, hooks: false, system: SYSTEM, view: f.view ?? cfg("ai.view"), log: (s) => process.stdout.write(s) });
      console.log(`\n${r.result}`);
    },
  },
};
