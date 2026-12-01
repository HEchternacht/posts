// run.mjs — the pipeline: v1's 4-phase director (story → build → qa → final), two modes.
//   ai    : the director decides every step; the only human stop is the pre-final draft (ai.approval, default on)
//   human : the same pipeline; the director and every subagent also get posts_ask_for_approval and ask after each minimal step
// Every prompt = VIDEO SPEC + manuals (agents/) + the phase text (agents/director.md "## PHASE …") + [human rule] + your preferences.
// Each phase starts a fresh AI conversation (re-asks inside a phase continue it). Model/effort are re-read before each phase
// (the UI may change them mid-run); story uses ai.story_model. Progress: projects/<p>/state.json; output: projects/<p>/logs/run.log.
// Errors are never swallowed: a failing phase stops the run with the full error, state.last keeps it.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cfg } from "../core/config.mjs";
import { ROOT, existingProject, rel } from "../core/paths.mjs";
import { run as claudeRun, approvalServer } from "../agents/claude.mjs";
import { rolePrompt, phaseText, subagents } from "../agents/prompt.mjs";
import * as approvals from "../agents/approvals.mjs";
import { spec, mode } from "./spec.mjs";
import { PHASES, readState, updateState, running, redo as redoState } from "./state.mjs";
import { handle } from "../stage/prepare.mjs";
import { langDirs } from "../render/takes.mjs";
import { runQA, report } from "../qa/qa.mjs";

const NEED = { "script.md": 200, "shots.md": 500 };     // story size gate (bytes), v1
const size = (f) => (fs.existsSync(f) ? fs.statSync(f).size : 0);
export const runLog = (p) => path.join(existingProject(p), "logs", "run.log");
const specSig = (p) => crypto.createHash("sha1").update(JSON.stringify(spec(p))).digest("hex").slice(0, 12);

/** node posts.mjs <args> as a child, output into the run log → {ok, out} */
export function postsCmd(log, ...args) {
  log(`$ node posts.mjs ${args.join(" ")}\n`);
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(ROOT, "posts.mjs"), ...args], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const on = (d) => { out = (out + d).slice(-20000); log(String(d)); };
    c.stdout.on("data", on); c.stderr.on("data", on);
    c.on("error", (er) => resolve({ ok: false, out: `could not start node posts.mjs: ${er.message}` }));
    c.on("close", (code) => resolve({ ok: code === 0, out }));
  });
}

/** the source + language versions QA looks at */
function versions(p) {
  const dir = existingProject(p), out = [{ p: handle(dir), lang: spec(p).language }];
  if (cfg("qa.languages")) for (const d of langDirs(dir)) out.push({ p: handle(d), lang: path.basename(d) });
  return out;
}

/** the pre-final approval request of the current draft (ai and human mode: shows in the UI inbox, `posts approve` / `posts answer`) */
export const finalRequest = (p) => approvals.list(p).find((a) => a.who === "final" && !a.consumed) ?? null;

/**
 * job: {until, model, effort, view, note, redo (phase), fix (note), approval (false = skip the pre-final stop)}
 * deps (tests): ai = claude run(), posts = postsCmd, qa = runQA, log
 * → {ok, project, done[], review?: "approval", video?, error?}
 */
export async function runPipeline(p, job = {}, deps = {}) {
  const dir = existingProject(p);
  const ai = deps.ai ?? claudeRun, posts = deps.posts ?? postsCmd, qa = deps.qa ?? runQA;
  const until = job.until ?? "final";
  if (!PHASES.includes(until)) throw new Error(`--until: one of ${PHASES.join(", ")} (got "${until}")`);
  const r0 = running(p);
  if (r0) throw new Error(`projects/${p} is already running (pid ${r0.pid}, phase ${r0.phase ?? "-"}). Stop it: node posts.mjs stop ${p}`);
  fs.mkdirSync(path.dirname(runLog(p)), { recursive: true });
  const out = deps.log ?? ((s) => process.stdout.write(s));
  fs.writeFileSync(runLog(p), `$ node posts.mjs run ${p} ${JSON.stringify(job)}\n`);
  const log = (s) => { out(s); try { fs.appendFileSync(runLog(p), s); } catch {} };

  const res = { ok: false, project: p, done: [] };
  const runId = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${crypto.randomBytes(2).toString("hex")}`;
  const t0 = Date.now(), el = () => `${Math.round((Date.now() - t0) / 1000)} s`;
  if (job.redo) redoState(p, job.redo);
  updateState(p, (s) => {
    if (job.model) s.model = job.model;
    if (job.effort) s.effort = job.effort;
    if (job.view) s.view = job.view;
    // the VIDEO SPEC changed after the build: staging, takes, QA and final are stale (the story stays: redo it if needed)
    if (s.spec && s.spec !== specSig(p) && s.done.build) { for (const ph of ["build", "qa", "final"]) delete s.done[ph]; delete s.approved; s.specChanged = true; }
    s.running = { pid: process.pid, phase: null, started: new Date().toISOString(), run: runId, log: rel(runLog(p)) };
  });
  if (readState(p).specChanged) { log("● the VIDEO SPEC changed since the build: build, qa and final run again\n"); updateState(p, (s) => { delete s.specChanged; }); }

  const human = mode(p) === "human";
  let model = null, effort = null;
  const pickModel = () => {
    const s = readState(p), m = s.model ?? cfg("ai.model"), e = s.effort ?? (cfg("ai.effort") === "none" ? null : cfg("ai.effort"));
    if (m !== model || e !== effort) { if (model) log(`● AI changed: ${m}${e ? `, effort ${e}` : ""}\n`); model = m; effort = e; }
  };
  pickModel();
  log(`posts run ${p}: ${mode(p)} mode · model ${model}${effort ? ` (${effort})` : ""} · story ${cfg("ai.story_model")} · until ${until}\n`);

  // one director call: the manual + this phase's task; subagents (one of each kind) with their own manuals
  const agent = (task, text, { fresh = false, phase = "build" } = {}) => ai({
    project: p, task: `director-${task}`, role: "director", run: runId, log, web: true, human,
    model: phase === "story" ? cfg("ai.story_model") : model, effort,
    view: readState(p).view ?? undefined,     // ui | cli | both, per project (else ai.view); re-read at every call
    prompt: rolePrompt("director", p, { phase, task: text }),
    followUp: `NEW TASK in the same project (your manual and rules above still apply):\n\n${text}`,     // sent instead when the conversation continues
    tools: ["Read", "Write", "Edit", "Bash"],
    agents: subagents(p, { approvalServer: human ? approvalServer(p) : null }),
    session: { key: phase === "story" ? "story" : task, fresh },
  });
  const mark = (ph) => { updateState(p, (s) => { s.done[ph] = new Date().toISOString(); if (ph === "build") s.spec = specSig(p); }); res.done.push(ph); log(`✓ ${ph} done   [${el()}]\n`); };
  const setPhase = (ph) => updateState(p, (s) => { if (s.running) s.running.phase = ph; });
  /** check must pass: up to `tries` re-asks with the full error (same conversation), then fail */
  const checked = async (task, tries = 2) => {
    for (let t = 0; ; t++) {
      const c = await posts(log, "check", p);
      if (c.ok) return;
      if (t >= tries) throw new Error(`${task}: script.yaml still fails the check after ${tries} fix request(s):\n${c.out.slice(-3000)}`);
      await agent(task, phaseText(p, "build-check", { error: c.out.slice(-3000) }));
    }
  };
  const takes = async (task) => {
    const t = await posts(log, "take", p, "all");
    if (!t.ok) throw new Error(`${task}: takes failed:\n${t.out.slice(-3000)}`);
    if (spec(p).languages.length) {     // the VIDEO SPEC versions: translate what changed, then their takes (QA looks at them too)
      const l = await posts(log, "lang", p);
      if (!l.ok) throw new Error(`${task}: language versions failed:\n${l.out.slice(-3000)}`);
    }
  };
  /** every picked take needs the checker's OK (verdict): up to `tries` requests to check + fix (same conversation), then fail */
  const verified = async (task, tries = 2) => {
    for (let t = 0; ; t++) {
      const v = await posts(log, "verdict", p, "--open");
      if (v.ok) return;
      if (t >= tries) throw new Error(`${task}: picked takes still not OK by the checker after ${tries} request(s):\n${v.out.slice(-3000)}`);
      await agent(task, phaseText(p, "build-verify", { open: v.out.slice(-3000) }));
      await checked(task);
      await takes(task);
    }
  };
  /** a change note on the takes (fix command, or a pre-final "change" answer): fresh build conversation → check → takes → qa/final again */
  const fix = async (note) => {
    setPhase("build"); pickModel();
    log(`\n═══ fix   [${el()}]\n`);
    await agent("fix", phaseText(p, "fix", { note }), { fresh: true });
    await checked("fix");
    await takes("fix");
    await verified("fix");
    // the fix re-staged and re-took under the current spec: the build stands (a spec change before it does not redo the whole build)
    updateState(p, (s) => { delete s.done.qa; delete s.done.final; delete s.approved; if (s.done.story) { s.done.build ??= new Date().toISOString(); s.spec = specSig(p); } });
    // the takes changed: a pre-final request still open shows the OLD draft — retire it, the next run renders a new draft and asks again
    const old = finalRequest(p);
    if (old?.status === "pending") approvals.supersede(p, old.id, "the takes changed after this draft (fix); a new pre-final comes");
    log(`✓ fix done   [${el()}]\n`);
  };

  try {
    if (job.fix) { await fix(job.fix); res.ok = true; return res; }
    for (const ph of PHASES) {
      const st = readState(p);
      if (st.done[ph]) { log(`✓ ${ph} (already done)\n`); if (ph === until) break; continue; }
      pickModel(); setPhase(ph);
      log(`\n═══ ${ph}   [${el()}]\n`);

      if (ph === "story") {
        const has = size(path.join(dir, "shots.md")) > 0;
        if (job.redo === "story" && job.note && has) await agent("story", phaseText(p, "story-revise", { note: job.note }), { phase: "story" });     // REVISION: same conversation
        else {
          const wish = job.note && job.redo !== "story" ? `Wishes from the user: ${job.note}\n` : "";
          const rewrite = job.redo === "story" && has ? `\n${phaseText(p, "story-rewrite")}` : "";
          await agent("story", phaseText(p, "story", { note: wish }) + rewrite, { phase: "story", fresh: true });
        }
        for (let t = 0; t < 2; t++) {     // only one of the two written: ask for just that one (same conversation)
          const missing = Object.keys(NEED).filter((f) => size(path.join(dir, f)) < NEED[f]);
          if (missing.length !== 1) break;
          const f = missing[0], other = f === "shots.md" ? "script.md" : "shots.md";
          log(`  ${f} missing or too short — asking for it\n`);
          await agent("story", phaseText(p, "story-missing", { missing: f, other, what: f === "shots.md"
            ? "the director's take-by-take plan of script.md, as detailed as the example (GLOBAL block, then every take)"
            : "the free-text screenplay that shots.md directs, like the example" }), { phase: "story" });
        }
        const bad = Object.keys(NEED).filter((f) => size(path.join(dir, f)) < NEED[f]);
        if (bad.length) throw new Error(`story: ${bad.map((f) => `projects/${p}/${f} is ${size(path.join(dir, f))} bytes (needs ≥ ${NEED[f]})`).join("; ")} — run again`);
        mark(ph);
      } else if (ph === "build") {
        await agent("build", phaseText(p, "build"), { fresh: true });
        await checked("build");
        await takes("build");
        await verified("build");
        mark(ph);
      } else if (ph === "qa") {
        if (!cfg("qa.enabled")) { log("QA is off (qa.enabled: false)\n"); mark(ph); }
        else for (let round = 1; ; round++) {
          if (round === 1) await verified("build");     // QA starts from takes the checker passed (a fix may have left one unchecked)
          const r = await qa(p, versions(p), { log });
          if (r.passed) { mark(ph); break; }
          if (round > cfg("qa.max_rounds")) throw new Error(`qa: still failing after ${round} round(s) (qa.max_rounds ${cfg("qa.max_rounds")}):\n${report(r, spec(p).language)}\nChange it yourself: node posts.mjs fix ${p} "…", or look again: node posts.mjs redo ${p} qa`);
          setPhase("qa"); pickModel();
          await agent("qa", phaseText(p, "qa", { report: report(r, spec(p).language) }), { fresh: round === 1 });
          await checked("qa");     // v2: the retake after a QA fix is checked, then QA looks at it again (next round)
          await takes("qa");
          await verified("qa");
        }
      } else if (ph === "final") {
        const needApproval = human || (job.approval !== false && cfg("ai.approval"));
        if (needApproval && !st.approved) {
          let a = finalRequest(p);
          if (!a) {
            const d = await posts(log, "final", p, "--draft");
            if (!d.ok) throw new Error(`pre-final draft failed:\n${d.out.slice(-3000)}`);
            a = approvals.ask(p, { who: "final", message: `Pre-final draft of ${p} is ready: watch it, change any layer, then approve (or write what to change).`, files: [`projects/${p}/out/${p}.draft.mp4`] });
          }
          if (a.status === "pending") {
            res.review = "approval";
            log(`● waiting for your approval: watch projects/${p}/out/${p}.draft.mp4, then approve in the UI or:\n    node posts.mjs approve ${p}          (or: node posts.mjs answer ${p} ${a.id} "what to change")\n`);
            break;
          }
          approvals.consume(p, a.id);
          if (a.status === "approved") updateState(p, (s) => { s.approved = new Date().toISOString(); });
          else {     // a change note (or reject + why) on the pre-final: fix it, then QA and the draft again
            await fix(a.note || "the human rejected the pre-final draft; make it clearly better");
            res.ok = true; res.again = true;
            break;
          }
        }
        const f = await posts(log, "final", p);
        if (!f.ok) throw new Error(`final failed:\n${f.out.slice(-3000)}`);
        mark(ph);
        const mp4 = path.join(dir, "out", `${p}.mp4`);
        if (fs.existsSync(mp4)) res.video = mp4;
      }
      if (ph === until) break;
    }
    res.ok = true;
  } catch (er) {
    res.error = er.message;
    log(`\n✗ ${er.stack ?? er.message}\n`);
  } finally {
    updateState(p, (s) => { delete s.running; s.last = { phase: s.last?.phase, ok: res.ok, error: res.error ?? null, at: new Date().toISOString(), run: runId, done: res.done }; });
  }
  // a pre-final change was fixed: go on (QA, a new draft, a new approval request)
  if (res.again) return runPipeline(p, { ...job, redo: undefined, note: undefined, fix: undefined }, deps);
  return res;
}

/** posts approve: approve the pending pre-final (or mark approved) */
export function approve(p) {
  const a = finalRequest(p);
  if (a?.status === "pending") return approvals.answer(p, a.id, "ok", "approve");
  updateState(p, (s) => { s.approved = new Date().toISOString(); });
  return null;
}

/** posts stop: kill the running pipeline's whole process tree */
/** the Claude windows (ai.view cli/both) of a project still working: they run detached from posts, so stop kills them too */
export async function killWindows(p) {
  const dir = path.join(existingProject(p), "build", "ai"), { spawnSync } = await import("node:child_process"), killed = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith(".pid")) : []) {
    const pid = Number(fs.readFileSync(path.join(dir, f), "utf8"));
    if (pid) { try { process.platform === "win32" ? spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"]) : process.kill(pid, "SIGTERM"); killed.push(pid); } catch {} }
    fs.rmSync(path.join(dir, f), { force: true });
  }
  return killed;
}

export async function stop(p) {
  const r = running(p);
  await killWindows(p);
  if (!r) return null;
  const { spawnSync } = await import("node:child_process");
  if (process.platform === "win32") {
    const k = spawnSync("taskkill", ["/PID", String(r.pid), "/T", "/F"], { encoding: "utf8" });
    if (k.status !== 0 && !/not found/i.test(k.stderr || k.stdout)) throw new Error(`taskkill ${r.pid} failed: ${k.stderr || k.stdout}`);
  } else process.kill(r.pid, "SIGTERM");
  updateState(p, (s) => { delete s.running; s.last = { ...(s.last ?? {}), ok: false, error: "stopped by the user", at: new Date().toISOString() }; });
  return r;
}
