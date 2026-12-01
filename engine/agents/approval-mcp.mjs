#!/usr/bin/env node
// approval-mcp.mjs — a tiny stdio MCP server (JSON-RPC 2.0, one message per line) with ONE tool for human mode:
//   posts_ask_for_approval(message, files[]) → blocks until the human answers in the UI (or `posts answer`) → the answer text
//   node engine/agents/approval-mcp.mjs --project <p> --who <role>
// Every change note also becomes a feedback row (kind human), so the learn loop can turn repeated notes into rules.
import { ask, wait, reply, consume } from "./approvals.mjs";
import { add, close } from "../feedback/store.mjs";

const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i < 0 ? null : a[i + 1]; };
const PROJECT = opt("--project") ?? process.env.POSTS_PROJECT, WHO = opt("--who") ?? "director";
if (!PROJECT) { process.stderr.write("approval-mcp: --project <p> is required\n"); process.exit(2); }

const TOOL = {
  name: "posts_ask_for_approval",
  description: "Human-in-the-loop: show the human the result of ONE minimal step and wait for the answer. Returns APPROVED, CHANGES (with a note: redo only that step and ask again) or REJECTED.",
  inputSchema: { type: "object", required: ["message"], properties: {
    message: { type: "string", description: "What you made and what to look at (1-2 lines)." },
    files: { type: "array", items: { type: "string" }, description: "Paths (from the repo root) of the result: the file, thumb.png, the still, the take." } } },
};

const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const pending = new Map();     // request id → AbortController

async function call(id, params) {
  const ctl = new AbortController(); pending.set(id, ctl);
  try {
    if (params?.name !== TOOL.name) return send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: `unknown tool ${params?.name}` }] } });
    const { message, files = [] } = params.arguments ?? {};
    const q = ask(PROJECT, { who: WHO, message, files: Array.isArray(files) ? files.map(String) : [String(files)] });
    const done = q.status === "pending" ? await wait(PROJECT, q.id, { signal: ctl.signal }) : q;
    consume(PROJECT, done.id);
    if (done.status !== "approved") { try { add({ kind: "human", who: WHO, project: PROJECT, run: process.env.POSTS_RUN ?? null, text: `${done.status}: ${done.note ?? ""} — on: ${message}`.slice(0, 2000) }); close(); } catch {} }
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: reply(done) + (q.missing?.length ? `\n(note: these files did not exist when you asked: ${q.missing.join(", ")})` : "") }] } });
  } catch (er) {
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: `posts_ask_for_approval failed: ${er.message}` }] } });
  } finally { pending.delete(id); }
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "posts", version: "2.0.0" } } });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [TOOL] } });
    else if (m.method === "tools/call") call(m.id, m.params);
    else if (m.method === "ping") send({ jsonrpc: "2.0", id: m.id, result: {} });
    else if (m.method === "notifications/cancelled") pending.get(m.params?.requestId)?.abort();
    else if (m.id != null && !String(m.method ?? "").startsWith("notifications/")) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } });
  }
});
process.stdin.on("end", () => process.exit(0));
