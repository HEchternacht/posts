// stophook.mjs — Claude Code Stop hook: marks "the agent ended its turn" (claude.mjs watches the file in window mode)
import fs from "node:fs";
fs.writeFileSync(process.argv[2], String(Date.now()));
