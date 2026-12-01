import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cli, tempProject, cleanup, TMP, ownCatalog } from "./helpers.mjs";
import { CATALOG, PROJECTS } from "../../engine/core/paths.mjs";
import { setProject, resolve, readLock, upgrade, ids } from "../../engine/catalog/catalog.mjs";
import { loadAsset, newAsset, validateAsset, needsBuild } from "../../engine/catalog/library.mjs";
import { search } from "../../engine/catalog/index.mjs";

after(cleanup);
const P = tempProject();
const ITEM = `${TMP}_cup${process.pid}`;
ownCatalog(path.join(CATALOG, "props", ITEM));
const putCatalog = (v, desc) => {
  const d = path.join(CATALOG, "props", ITEM, String(v));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "prop.yaml"), `name: ${ITEM}\ndescription: "${desc}"\ntags: [cup]\nparts:\n  - { shape: cylinder, size: [0.1, 0.12] }\n`);
};

test("migrated library resolves from the catalog", () => {
  setProject(null);
  for (const [k, id] of [["character", "ana"], ["character", "teacher"], ["prop", "bench"], ["set", "cafe"], ["sfx", "boom"], ["music", "itty_bitty_8bit"], ["voice", "silvio"], ["widget", "example_count"], ["motion", "example_spin"]]) {
    const r = resolve(k, id);
    assert.ok(r, `${k}/${id} resolves`);
    assert.equal(r.source, "catalog");
    assert.ok(fs.existsSync(r.file), r.file);
  }
  assert.ok(ids("prop").length >= 58);
});

test("every migrated 3D item validates", () => {
  setProject(null);
  for (const t of ["prop", "character", "set"]) for (const id of ids(t)) assert.doesNotThrow(() => loadAsset(t, id), `${t}/${id}`);
});

test("pin on first use, keep the pin when a newer version appears, upgrade on purpose", () => {
  putCatalog(1, "v one");
  setProject(P);
  assert.equal(loadAsset("prop", ITEM).version, 1);
  assert.equal(readLock(P)[`prop/${ITEM}`], 1);
  putCatalog(2, "v two");
  assert.equal(resolve("prop", ITEM).version, 1, "pinned project stays on v1");
  setProject(null);
  assert.equal(resolve("prop", ITEM).version, 2, "no project = latest");
  setProject(P);
  assert.deepEqual(upgrade(P, `prop/${ITEM}`), [`prop/${ITEM}: 1 → 2`]);
  assert.equal(resolve("prop", ITEM).version, 2);
});

test("a missing pinned version is an error that says how to fix it", () => {
  setProject(P);
  fs.writeFileSync(path.join(PROJECTS, P, "catalog.lock.yaml"), `prop/${ITEM}: 9\n`);
  assert.throws(() => resolve("prop", ITEM), /pins prop\/zz_test_cup\d+ to version 9.*catalog upgrade/s);
  fs.rmSync(path.join(PROJECTS, P, "catalog.lock.yaml"));
});

test("project custom wins over the catalog; new items go to custom", () => {
  setProject(P);
  const f = newAsset("prop", ITEM, { from: "bench" });
  assert.ok(f.includes(path.join("projects", P, "custom", "props", ITEM)));
  const r = resolve("prop", ITEM);
  assert.equal(r.source, "custom");
  assert.ok(search("bench", "prop").some((i) => i.id === ITEM && i.source === "custom"));
  setProject(null);
  assert.throws(() => newAsset("prop", `${TMP}_x`), /needs a project/);
});

test("validation catches typos with did-you-mean", () => {
  const e = validateAsset("prop", { parts: [{ shap: "box" }] }, "x");
  assert.match(e.join(" "), /unknown key "shap".*did you mean "shape"/);
  assert.match(validateAsset("character", { look: { hair: "spikey" } }, "x").join(" "), /look.hair/);
});

test("CLI: lib, asset show, catalog pins/index", () => {
  let r = cli("lib", "cafe", "--type", "set");
  assert.equal(r.code, 0, r.all); assert.match(r.out, /set\s+cafe v1/);
  r = cli("asset", "show", "prop", "bench");
  assert.equal(r.code, 0, r.all); assert.match(r.out, /catalog v1/);
  r = cli("catalog", "index");
  assert.equal(r.code, 0, r.all); assert.ok(fs.existsSync(path.join(CATALOG, "INDEX.md")));
  r = cli("asset", "new", "prop", "x_y", "--project", "nope_nope");
  assert.notEqual(r.code, 0); assert.match(r.err, /no project "nope_nope"/);
});

test("a built catalog version is frozen: a changed builder (stale .hash) does not rebuild it", () => {
  setProject(null);
  const d = resolve("prop", "bench").dir, hf = path.join(d, ".hash"), old = fs.readFileSync(hf, "utf8");
  try {
    fs.writeFileSync(hf, "0000000000000000");     // as if kit.py changed since it was built
    assert.equal(needsBuild("prop", "bench"), false);
  } finally { fs.writeFileSync(hf, old); }
});
