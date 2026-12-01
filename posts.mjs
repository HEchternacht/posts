#!/usr/bin/env node
// posts v2 — entry point. `node posts.mjs` (no args) prints help.
// config/.env holds local keys (GRADIUM_API_KEY, TMDB_KEY…); real environment variables win.
import fs from "node:fs";
for (const f of ["./config/.env", "./.env"]) {
  const env = new URL(f, import.meta.url);
  if (!fs.existsSync(env)) continue;
  for (const l of fs.readFileSync(env, "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
await import("./engine/cli/main.mjs");
