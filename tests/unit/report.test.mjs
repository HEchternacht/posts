import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { agentOf } = await import("../../engine/feedback/report.mjs");
const use = (id, name, input) => ({ type: "assistant", timestamp: "2026-12-01T10:00:00Z", message: { id: `m${id}`, model: "claude-sonnet-5-5", usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 }, content: [{ type: "tool_use", id: `t${id}`, name, input }] } });
const res = (id, text, err = false) => ({ type: "user", timestamp: "2026-12-01T10:00:30Z", message: { content: [{ type: "tool_result", tool_use_id: `t${id}`, content: text, is_error: err }] } });

test("report: errors, retries and rework (engine/catalog reads, --help, usage errors; its own manual is not rework)", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rep-")), "t.jsonl");
  const ev = [
    use(1, "Read", { file_path: "C:/x/postsv2/projects/p/build/ai/director-build.stager.manual.md" }), res(1, "manual"),
    use(2, "Bash", { command: "cat catalog/widgets/stat/1/widget.tsx" }), res(2, "code"),
    use(3, "Bash", { command: "node posts.mjs still p --scene s1 --at 3" }), res(3, "Exit code 1\nusage: still <p> --scene s [--beat n]", true),
    use(4, "Bash", { command: "node posts.mjs still p --scene s1 --beat 2" }), res(4, "ok"),
    use(5, "Grep", { pattern: "beat", path: "engine/stage" }), res(5, "hits"),
    use(6, "Bash", { command: "node posts.mjs media find --help" }), res(6, "help"),
  ];
  fs.writeFileSync(f, ev.map((e) => JSON.stringify(e)).join("\n"));
  const a = agentOf(f);
  assert.equal(a.calls, 6);
  assert.equal(a.errors.length, 1);
  assert.equal(a.retries, 1);
  assert.deepEqual(a.rework.map((w) => w.why), ["read catalog code (to learn args/props)", "misused a command (usage error)", "read engine/ source", "asked a command for help"]);
  assert.deepEqual(a.tokens, { in: 600, fresh: 60, out: 30 });
  assert.equal(a.secs, 30);
});
