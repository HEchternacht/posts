// lookup.mjs — is a tool call an agent "looking things up" in engine/ (code) or agents/ (manuals already pasted)?
const OFF = /(^|[\s"'=/\\])(engine|agents)[\\/]/;
const READS = /\b(cat|head|tail|sed|grep|rg|less|more|type|Get-Content|Select-String|find|ls|dir|wc)\b/;

/** what the tool touched, or null when it is not a lookup in engine/ or agents/ */
export function lookupOf(ev) {
  const i = ev.tool_input ?? {}, tool = ev.tool_name;
  let what;
  if (tool === "Bash" || tool === "PowerShell") {
    what = String(i.command ?? "");
    if (/node\s+(\S*[\\/])?posts\.mjs/.test(what) && !READS.test(what.replace(/node\s+\S*posts\.mjs[^|;&]*/g, ""))) return null;   // running posts is the job
    if (!READS.test(what)) return null;
  } else what = `${i.file_path ?? i.path ?? ""}${i.pattern ? ` pattern=${i.pattern}` : ""}${i.glob ? ` glob=${i.glob}` : ""}`;
  const norm = what.replace(/\\/g, "/");
  if (!OFF.test(norm)) return null;
  return `${tool} ${norm.replace(/[^\s"']*?\/(engine|agents)\//g, "$1/").slice(0, 300)}`;
}

