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
const mine = new Set(), catalogMine = new Set();
/** a catalog folder this test made (removed after) */
export const ownCatalog = (dir) => catalogMine.add(dir);     // only what THIS test process made (test files run in parallel)
export function tempProject(name = `${TMP}_${process.pid}`, extra = []) {
  mine.add(name);
  fs.rmSync(path.join(PROJECTS, name), { recursive: true, force: true });
  const r = cli("new", name, "--theme", "teste", ...extra);
  if (r.code) throw new Error(r.all);
  return name;
}
export function cleanup() {
  for (const d of mine) fs.rmSync(path.join(PROJECTS, d), { recursive: true, force: true });
  for (const d of catalogMine) fs.rmSync(d, { recursive: true, force: true });
  if (catalogMine.size) cli("catalog", "index");     // the test items must not stay in catalog/INDEX.md
}
