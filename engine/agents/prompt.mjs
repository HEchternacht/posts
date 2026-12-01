// prompt.mjs — builds every agent prompt from the manuals in agents/ (no prompt text lives in code):
//   prompt(role) = VIDEO SPEC + common.md + agents/<role>.md (JOB / FAST PATH / RULES / INFO) + references + catalog lines
//                  + [human mode: agents/human.md] + THE USER'S PREFERENCES (last: they win)
// Agents never Read a manual: everything is pasted. agents/<role>.md front matter: description, model, effort, tools, prefs, refs, index, mcp.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { AGENTS } from "../core/paths.mjs";
import { rulesFor } from "../core/config.mjs";
import { spec, specBlock, mode } from "../pipeline/spec.mjs";
import { indexLines } from "../catalog/index.mjs";

export const ROLES = ["director", "researcher", "stager", "animator", "blender", "media", "checker", "curator"];
export const SUBAGENT_ROLES = ["researcher", "stager", "animator", "blender", "media", "checker"];

const read = (f) => fs.readFileSync(path.join(AGENTS, f), "utf8");

/** agents/<role>.md → {meta, body (before the first "## PHASE"), phases: {name: text}} */
export function manual(role) {
  const f = path.join(AGENTS, `${role}.md`);
  if (!fs.existsSync(f)) throw new Error(`no manual agents/${role}.md (roles: ${ROLES.join(", ")})`);
  const text = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) throw new Error(`agents/${role}.md: missing the --- front matter --- (description, model, effort, tools, prefs, refs)`);
  let meta;
  try { meta = YAML.parse(m[1]) ?? {}; } catch (er) { throw new Error(`agents/${role}.md front matter: ${er.message}`); }
  const rest = text.slice(m[0].length), parts = rest.split(/^## PHASE (\S+)\n/m);
  const phases = {};
  for (let i = 1; i < parts.length; i += 2) phases[parts[i]] = parts[i + 1].trim();
  return { meta: { refs: [], index: [], tools: [], prefs: false, ...meta }, body: parts[0].trim(), phases };
}

/** {{placeholder}} → value; unknown placeholders are an error (a typo in a manual must not reach an agent) */
export function fill(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (all, k) => {
    if (!(k in vars)) throw new Error(`manual placeholder {{${k}}} has no value (known: ${Object.keys(vars).join(", ")})`);
    return String(vars[k] ?? "");
  });
}

/** the values every manual may use */
export function vars(p, extra = {}) {
  const s = spec(p);
  return { project: p, language: s.language, format: `${s.format} ${s.aspect} ${s.width}×${s.height}`, min_seconds: s.min_seconds, max_seconds: s.max_seconds, ...extra };
}

/** full system prompt of a role for project p (subagents: their whole definition; director: + the phase text separately) */
export function rolePrompt(role, p, extra = {}) {
  const { meta, body } = manual(role);
  const v = vars(p, extra);
  const blocks = [specBlock(p), fill(read("common.md"), v).replaceAll("<project>", p).replaceAll("<role>", role), fill(body, v).replaceAll("<project>", p)];
  for (const r of meta.refs) blocks.push(read(`reference/${r}.md`).replaceAll("<project>", p));
  if (meta.index?.length) {
    const lines = indexLines(meta.index);
    if (lines) blocks.push(`CATALOG (what exists; use these ids, (project) = this project's own):\n${lines}`);
  }
  if (role === "director" && extra.phase === "story") blocks.push(`EXAMPLE script.md:\n${read("examples/script.md")}`, `EXAMPLE shots.md:\n${read("examples/shots.md")}`);
  if (extra.task) blocks.push(extra.task);     // the phase's task (before the human rule and the preferences: those stay last)
  if (mode(p) === "human") blocks.push(read("human.md"));
  if (meta.prefs) { const r = rulesFor("direct").trim(); if (r) blocks.push(r); }
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** the director's task text for a phase ("story", "build", "qa", "fix", "story-missing" …) */
export function phaseText(p, phase, extra = {}) {
  const { phases } = manual("director");
  if (!phases[phase]) throw new Error(`agents/director.md has no "## PHASE ${phase}" (has: ${Object.keys(phases).join(", ")})`);
  return fill(phases[phase], vars(p, { note: "", ...extra }));
}

/** claude --agents JSON: every subagent with its full prompt (+ the approval tool in human mode) */
export function subagents(p, { approvalServer = null } = {}) {
  const out = {};
  for (const role of SUBAGENT_ROLES) {
    const { meta } = manual(role);
    const a = { description: meta.description, model: meta.model, prompt: rolePrompt(role, p), tools: [...meta.tools] };
    if (meta.effort) a.effort = meta.effort;
    const servers = [];
    if (approvalServer) { servers.push({ posts: approvalServer(role) }); a.tools.push("mcp__posts__posts_ask_for_approval"); }
    if (meta.mcp === "blender" && process.env.POSTS_BLENDER_MCP !== "off") {
      servers.push({ blender: { type: "stdio", command: "uvx", args: ["mcp-for-blender"] } });
      a.tools.push(...["execute_blender_code", "render_thumbnail_to_path", "get_objects_summary", "get_object_detail_summary", "get_python_api_docs"].map((t) => `mcp__blender__${t}`));
    }
    if (servers.length) a.mcpServers = servers;
    out[role] = a;
  }
  return out;
}

/** sizes per role (logged each run: the prompt budget) */
export const sizes = (p) => Object.fromEntries(["director", ...SUBAGENT_ROLES].map((r) => [r, rolePrompt(r, p).length]));
