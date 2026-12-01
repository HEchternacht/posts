// main.mjs — posts v2 CLI: a registry of commands from engine/cli/*.mjs. Every command is logged to the project's
// logs/commands.jsonl. Errors are printed IN FULL (message, stack, cause chain), never swallowed.
import { ensureConfig } from "../core/config.mjs";
import { logCommand } from "../core/logs.mjs";
import { setProject } from "../catalog/catalog.mjs";
import { existingProject } from "../core/paths.mjs";
import { commands as projectCmds } from "./project.mjs";
import { commands as catalogCmds } from "./catalog.mjs";
import { commands as feedbackCmds } from "./feedback.mjs";
import { commands as agentCmds } from "./agents.mjs";
import { commands as makeCmds } from "./make.mjs";
import { commands as mediaCmds } from "./media.mjs";
import { commands as pipelineCmds } from "./pipeline.mjs";
import { commands as dreamCmds } from "./dream.mjs";
import { commands as uiCmds } from "./ui.mjs";

const COMMANDS = { ...projectCmds, ...catalogCmds, ...feedbackCmds, ...agentCmds, ...makeCmds, ...mediaCmds, ...pipelineCmds, ...dreamCmds, ...uiCmds };

export function parseArgs(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2), v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) flags[k] = true; else { flags[k] = v; i++; }
    } else pos.push(a);
  }
  return { flags, pos };
}

const help = () => `posts v2 — idea → finished video   (node posts.mjs <command> …)\n\n${Object.values(COMMANDS).map((c) => `  ${c.help}`).join("\n")}`;

export function fullError(er) {
  const out = [];
  for (let e = er, d = 0; e && d < 8; e = e.cause, d++) out.push(d ? `caused by: ${e.stack ?? e}` : String(e.stack ?? e));
  return out.join("\n");
}

const argv = process.argv.slice(2), cmd = argv[0];
const { flags, pos } = parseArgs(argv.slice(1));
const c = COMMANDS[cmd];
// the project a command works on: --project, or the first word for commands that take <p> first
const project = flags.project ?? (c?.projectArg && pos[0] && !flags.dir ? pos[0] : null);   // --dir <folder>: not a project
const t0 = Date.now();
try {
  ensureConfig();
  if (!cmd || cmd === "help" || cmd === "--help") console.log(help());
  else if (!c) throw new Error(`unknown command "${cmd}"\n\n${help()}`);
  else if (flags.help) console.log(`  ${c.help}`);   // <command> --help: that command's usage, no run
  else {
    if (project && c.projectArg !== "new") { existingProject(project); setProject(project); }
    await c.run(pos, flags);
  }
  if (c && !c.nolog) logCommand(project, { cmd, args: argv.slice(1), ms: Date.now() - t0, ok: true });
} catch (er) {
  console.error(`✗ ${cmd ?? ""}: ${fullError(er)}`);
  logCommand(project, { cmd, args: argv.slice(1), ms: Date.now() - t0, ok: false, error: fullError(er) });
  process.exitCode = 1;
}
