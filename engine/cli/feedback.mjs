// cli/feedback.mjs — posts feedback …: the loop that makes every next run cheaper.
import fs from "node:fs";
import { add, list, setHandled, counts, fmt, KINDS, open, quietSqliteWarning } from "../feedback/store.mjs";
import { stats } from "../feedback/sessions.mjs";
import { report, reportText } from "../feedback/report.mjs";

const HELP = `feedback "<what> because <why>" [gap|bug|idea] [--who role] [--project p] | list [--project p] [--who r] [--kind k] [--all] [--limit n]
          | done <ids> [--as info:<role>|fix:<sha>|wontfix] | undone <ids> | counts | stats [--project p] [--days n] | import-v1 <feedback.db>`;

export const commands = {
  feedback: {
    help: HELP,
    run(pos, f) {
      const sub = pos[0];
      if (sub === "list") {
        const rows = list({ project: f.project, who: f.who, kind: f.kind, all: !!f.all, limit: f.limit ?? 50 });
        return console.log(rows.length ? rows.map(fmt).join("\n") : "no open feedback");
      }
      if (sub === "done" || sub === "undone") {
        const ids = pos.slice(1).flatMap((x) => String(x).split(",")).map(Number).filter(Boolean);
        if (!ids.length) throw new Error(`feedback ${sub} <id> [id…]`);
        if (f.as && !/^(info:\w+|fix:\S+|wontfix)$/.test(f.as)) throw new Error(`--as info:<role> | fix:<commit> | wontfix (got "${f.as}")`);
        return console.log(`${sub}: ${setHandled(ids, sub === "done", f.as ?? null)} row(s)`);
      }
      if (sub === "counts") return console.log(counts({ project: f.project, all: !!f.all }).map((r) => `${String(r.n).padStart(4)}  ${r.kind.padEnd(6)} ${r.who ?? "?"}`).join("\n") || "nothing open");
      if (sub === "stats") {
        const st = stats({ project: f.project ?? null, days: Number(f.days ?? 30) });
        if (!Object.keys(st).length) return console.log("no transcripts in projects/*/logs/claude yet (copied after every AI call)");
        for (const [t, s] of Object.entries(st).sort((x, y) => y[1].lookups - x[1].lookups)) {
          console.log(`\n== ${t}: ${s.runs} run(s), ${s.calls} tool calls, ${s.lookups} lookups (~${Math.round(s.bytes / 4000)}k tokens read)`);
          for (const [what, it] of s.items.slice(0, Number(f.top ?? 25))) console.log(`  ${String(it.n).padStart(3)}x ${String(Math.round(it.bytes / 4000)).padStart(4)}k  ${what}`);
        }
        return;
      }
      if (sub === "import-v1") {           // keep the v1 history: auto:x rows → lookup, others → gap
        quietSqliteWarning();
        const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
        if (!pos[1] || !fs.existsSync(pos[1])) throw new Error(`feedback import-v1 <path to v1 feedback.db>`);
        const v1 = new DatabaseSync(pos[1], { readOnly: true });
        const st = open().prepare("INSERT INTO feedback (at, project, who, kind, text, handled, resolution) VALUES (?, ?, ?, ?, ?, ?, ?)");
        let n = 0;
        for (const r of v1.prepare("SELECT * FROM feedback ORDER BY id").all()) {
          const auto = String(r.who ?? "").startsWith("auto:");
          st.run(r.at, r.project, auto ? r.who.slice(5) : r.who, auto ? "lookup" : "gap", `[v1] ${r.text}`, r.handled ?? 0, r.handled ? "v1" : null); n++;
        }
        return console.log(`imported ${n} v1 row(s)`);
      }
      if (!sub) throw new Error(HELP);
      let kind = null, words = pos;
      if (KINDS.includes(pos[0]) && pos.length > 1) { kind = pos[0]; words = pos.slice(1); }
      const id = add({ text: words.join(" "), kind, who: f.who ?? process.env.POSTS_ROLE ?? null, project: f.project ?? process.env.POSTS_PROJECT ?? null, run: process.env.POSTS_RUN ?? null });
      console.log(`ok #${id}`);
    },
  },
  report: {
    help: "report <p> [--json]   time, tokens, cost, agents + subagents (errors, retries, rework), feedback; partial while running",
    run(pos, f) {
      if (!pos[0]) throw new Error("report <project> [--json]");
      const r = report(pos[0]);
      console.log(f.json ? JSON.stringify(r, null, 1) : reportText(r));
    },
  },
};
