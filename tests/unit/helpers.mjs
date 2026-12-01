// helpers for unit tests: a throwaway project + catalog items, removed after the test.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, PROJECTS, CATALOG } from "../../engine/core/paths.mjs";

export const TMP = "zz_test";
export function cli(...args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "posts.mjs"), ...args], { encoding: "utf8", cwd: ROOT });
  return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
}
export function tempProject(name = `${TMP}_${process.pid}`, extra = []) {
  fs.rmSync(path.join(PROJECTS, name), { recursive: true, force: true });
  const r = cli("new", name, "--theme", "teste", ...extra);
  if (r.code) throw new Error(r.all);
  return name;
}
export function cleanup() {
  for (const d of fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS) : []) if (d.startsWith(TMP)) fs.rmSync(path.join(PROJECTS, d), { recursive: true, force: true });
  for (const k of fs.readdirSync(CATALOG)) {
    const kd = path.join(CATALOG, k);
    if (fs.statSync(kd).isDirectory()) for (const id of fs.readdirSync(kd)) if (id.startsWith(TMP)) fs.rmSync(path.join(kd, id), { recursive: true, force: true });
  }
}
