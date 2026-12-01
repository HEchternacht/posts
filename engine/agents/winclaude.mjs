// winclaude.mjs — runs claude interactively inside a visible window (claude.mjs windowed()).
// argv[2] = a JSON file {exe, args, exit, env}. Args go straight to the process (no cmd quoting). Windows caps the command line at 32k chars.
import fs from "node:fs";
import { spawn } from "node:child_process";
const { exe, args, exit, env } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const pidFile = exit.replace(/\.exit$/, ".pid");     // posts stop kills this window's tree (the window is detached from posts)
const done = (code) => { fs.rmSync(pidFile, { force: true }); fs.writeFileSync(exit, String(code)); console.log(`\n[posts] Claude closed (exit ${code}). This window stays open: close it when you are done looking.`); };
const failed = (e) => { console.error(`[posts] could not start claude: ${e.stack ?? e.message}`); done(`error: ${e.code ?? ""} ${e.message} (command line ${args.reduce((s, x) => s + x.length + 3, exe.length)} chars)`); };
try {     // a spawn error can throw right away (ENAMETOOLONG): posts must still get the exit file, or it waits forever
  const p = spawn(exe, args, { stdio: "inherit", env: env ?? process.env });
  fs.writeFileSync(pidFile, String(process.pid));
  p.on("close", done);
  p.on("error", failed);
} catch (e) { failed(e); }
