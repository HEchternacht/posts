// approvals.mjs — human-mode questions: projects/<p>/approvals/<id>.json
//   {id, at, project, who, message, files, status: pending|approved|changes|rejected, note, answeredAt, by, consumed}
// The MCP tool (approval-mcp.mjs) creates one and waits; the UI or `posts answer` writes the answer.
// A session that died and asks the SAME question again gets the stored answer (consumed once), or waits on the same pending one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECTS } from "../core/paths.mjs";

export const dir = (p) => path.join(PROJECTS, p, "approvals");
const file = (p, id) => path.join(dir(p), `${id}.json`);
const save = (p, a) => { fs.mkdirSync(dir(p), { recursive: true }); const f = file(p, a.id); fs.writeFileSync(f + ".tmp", JSON.stringify(a, null, 2)); fs.renameSync(f + ".tmp", f); return a; };
export function get(p, id) {
  const f = file(p, id);
  if (!fs.existsSync(f)) throw new Error(`no approval "${id}" in projects/${p}/approvals (pending: ${list(p, { status: "pending" }).map((a) => a.id).join(", ") || "none"})`);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}
export function list(p, { status = null } = {}) {
  if (!fs.existsSync(dir(p))) return [];
  return fs.readdirSync(dir(p)).filter((f) => f.endsWith(".json")).map((f) => { try { return JSON.parse(fs.readFileSync(path.join(dir(p), f), "utf8")); } catch { return null; } })
    .filter((a) => a && (!status || a.status === status)).sort((a, b) => a.at.localeCompare(b.at));
}

const key = (who, message, files) => crypto.createHash("sha1").update(JSON.stringify([who, message, [...(files ?? [])].sort()])).digest("hex").slice(0, 12);

/** a new question (or the same one again) → the record */
export function ask(p, { who, message, files = [] }) {
  if (!String(message ?? "").trim()) throw new Error("posts_ask_for_approval: message is empty — say what you made and what to look at");
  const k = key(who, message, files);
  const same = list(p).filter((a) => a.key === k && !a.consumed);
  const answered = same.find((a) => a.status !== "pending"), pending = same.find((a) => a.status === "pending");
  if (answered) return answered;
  if (pending) return pending;
  const missing = files.filter((f) => !fs.existsSync(path.resolve(PROJECTS, "..", f)) && !fs.existsSync(f));
  const at = new Date().toISOString();
  return save(p, { id: `${at.replace(/\D/g, "").slice(0, 14)}-${k.slice(0, 4)}`, key: k, at, project: p, who, message: String(message), files, missing, status: "pending" });
}

/** answer: "ok" | "approve" → approved; "reject[: why]" → rejected; anything else = a change note */
export function answer(p, id, text, by = "cli") {
  const a = get(p, id);
  if (a.status !== "pending") throw new Error(`approval ${id} was already answered (${a.status}${a.note ? `: ${a.note}` : ""})`);
  const t = String(text ?? "").trim();
  if (!t) throw new Error(`answer: "ok", "reject: <why>" or a change note`);
  if (/^(ok|okay|approve|approved|yes|sim|s|y)$/i.test(t)) { a.status = "approved"; a.note = null; }
  else if (/^(reject|rejected|no|nao|não)\b/i.test(t)) { a.status = "rejected"; a.note = t.replace(/^\w+\s*:?\s*/, "") || null; }
  else { a.status = "changes"; a.note = t; }
  a.answeredAt = new Date().toISOString(); a.by = by;
  return save(p, a);
}

export function consume(p, id) { const a = get(p, id); a.consumed = true; return save(p, a); }
/** an open question that no longer applies (its result was replaced) → out of the inbox, never answered */
export function supersede(p, id, why) { const a = get(p, id); Object.assign(a, { status: "superseded", note: why, consumed: true, answeredAt: new Date().toISOString(), by: "engine" }); return save(p, a); }

/** the text the agent gets back */
export const reply = (a) => (a.status === "approved" ? "APPROVED by the human. Go on with the next step."
  : a.status === "rejected" ? `REJECTED by the human${a.note ? `: ${a.note}` : ""}. Drop this idea, choose another, ask again.`
    : `CHANGES requested by the human: ${a.note}\nRedo ONLY this step as asked, then call posts_ask_for_approval again with the new result.`);

/** wait until answered (poll) → the record; abort with signal */
export async function wait(p, id, { every = 1000, signal } = {}) {
  for (;;) {
    if (signal?.aborted) throw new Error("cancelled");
    const a = get(p, id);
    if (a.status !== "pending") return a;
    await new Promise((r) => setTimeout(r, every));
  }
}
