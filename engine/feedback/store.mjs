// store.mjs — data/feedback.db (node:sqlite): what agents (and you) report, plus automatic lookup rows from the hook.
//   kind: gap (info missing from my manual) | bug (a command/tool broke) | idea | lookup (auto: an agent read engine/) | human (you)
//   handled 0/1 + resolution: info:<role> (added to that role's INFO) | fix:<commit> | wontfix
// The learn loop (posts feedback learn) turns open gap/lookup/human rows into INFO / RULES lines of agents/<role>.md.
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../core/paths.mjs";

export const KINDS = ["gap", "bug", "idea", "lookup", "human"];
export const DB_FILE = process.env.POSTS_FEEDBACK_DB ?? path.join(DATA, "feedback.db");   // tests point it elsewhere

let db = null;
/** node:sqlite prints an ExperimentalWarning (emitted later, on next tick): keep every other warning */
export function quietSqliteWarning() {
  if (process.__postsQuiet) return;
  process.__postsQuiet = true;
  const prev = process.listeners("warning");
  process.removeAllListeners("warning");
  process.on("warning", (w) => { if (!(w.name === "ExperimentalWarning" && /SQLite/i.test(w.message))) for (const l of prev) l(w); });
}
export function open(file = DB_FILE) {
  if (db) return db;
  quietSqliteWarning();
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, at TEXT DEFAULT (datetime('now','localtime')), run TEXT, project TEXT, who TEXT,
    kind TEXT NOT NULL DEFAULT 'gap', text TEXT NOT NULL, file TEXT, handled INTEGER NOT NULL DEFAULT 0, resolution TEXT)`);
  db.exec("CREATE INDEX IF NOT EXISTS fb_open ON feedback (handled, kind, who)");
  return db;
}
export const close = () => { db?.close(); db = null; };

/** add one row → id. A text starting with "gap:", "bug:", "idea:" sets the kind. */
export function add({ text, who = null, project = null, run = null, kind = null, file = null }) {
  let t = String(text ?? "").trim();
  const m = t.match(/^(gap|bug|idea|human)\s*:\s*/i);
  if (m && !kind) { kind = m[1].toLowerCase(); t = t.slice(m[0].length); }
  kind ??= "gap";
  if (!KINDS.includes(kind)) throw new Error(`feedback kind "${kind}": use ${KINDS.join(", ")}`);
  if (!t) throw new Error(`feedback: empty text. Write "<what happened> because <why>"`);
  return Number(open().prepare("INSERT INTO feedback (run, project, who, kind, text, file) VALUES (?, ?, ?, ?, ?, ?)")
    .run(run, project, who, kind, t.slice(0, 4000), file).lastInsertRowid);
}

/** rows, newest first. filters: {project, who, kind, all, limit, ids} */
export function list({ project, who, kind, all = false, limit = 50, run } = {}) {
  const w = [], a = [];
  if (!all) w.push("handled = 0");
  for (const [k, v] of Object.entries({ project, who, kind, run })) if (v) { w.push(`${k} = ?`); a.push(v); }
  return open().prepare(`SELECT * FROM feedback ${w.length ? `WHERE ${w.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`).all(...a, Number(limit) || 50);
}

export function setHandled(ids, handled, resolution = null) {
  const st = open().prepare("UPDATE feedback SET handled = ?, resolution = ? WHERE id = ?");
  let n = 0;
  for (const id of ids) n += Number(st.run(handled ? 1 : 0, handled ? resolution : null, Number(id)).changes);
  return n;
}

/** counts per role (who) and kind for open rows (+ handled with all) */
export function counts({ project, all = false } = {}) {
  return open().prepare(`SELECT who, kind, COUNT(*) n FROM feedback WHERE ${all ? "1" : "handled = 0"} ${project ? "AND project = ?" : ""} GROUP BY who, kind ORDER BY n DESC`)
    .all(...(project ? [project] : []));
}

export const fmt = (r) => `#${r.id}${r.handled ? ` ✓${r.resolution ? ` ${r.resolution}` : ""}` : ""} ${r.at} ${r.kind} [${r.who ?? "?"}${r.project ? `@${r.project}` : ""}] ${r.text}${r.file ? `  (${r.file})` : ""}`;
