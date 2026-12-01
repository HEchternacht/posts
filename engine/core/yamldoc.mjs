// yamldoc.mjs — read / edit YAML files keeping the user's comments and order (YAML.parseDocument), as v1 did for every write.
import fs from "node:fs";
import YAML from "yaml";

export function readYaml(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try { return YAML.parse(fs.readFileSync(file, "utf8")) ?? fallback; }
  catch (er) { throw new Error(`${file}: invalid YAML: ${er.message}`); }
}

/** edit(doc) gets a YAML.Document; the file is rewritten with comments kept. Creates the file if missing. */
export function editYaml(file, edit) {
  const doc = fs.existsSync(file) ? YAML.parseDocument(fs.readFileSync(file, "utf8")) : new YAML.Document({});
  if (doc.errors.length) throw new Error(`${file}: invalid YAML: ${doc.errors.map((e) => e.message).join("; ")}`);
  edit(doc);
  fs.writeFileSync(file, doc.toString({ lineWidth: 0 }));
  return doc.toJS();
}

/** set one path (["spec", "format"]) */
export const setYaml = (file, keys, value) => editYaml(file, (d) => d.setIn(keys, value));
