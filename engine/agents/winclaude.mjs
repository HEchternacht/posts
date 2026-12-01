// winclaude.mjs — runs claude interactively inside a visible window (claude.mjs windowed()).
// argv[2] = a JSON file {exe, args, exit, env}. Args go straight to the process (no cmd quoting; inline --agents JSON fits).
import fs from "node:fs";
import { spawn } from "node:child_process";
const { exe, args, exit, env } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const p = spawn(exe, args, { stdio: "inherit", env: env ?? process.env });
const done = (code) => { fs.writeFileSync(exit, String(code)); console.log(`\n[posts] Claude closed (exit ${code}). This window stays open: close it when you are done looking.`); };
p.on("close", done);
p.on("error", (e) => { console.error(`[posts] could not start claude: ${e.message}`); done(`error: ${e.message}`); });
