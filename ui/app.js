// posts studio — talks only to the server API (/api/*). Hash routes: #/ #/p/<name>[/<tab>] #/approvals #/dream #/feedback #/gallery #/assets #/settings
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gb = (n) => (n == null ? "?" : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const ago = (t) => { if (!t) return ""; const s = (Date.now() - new Date(t).getTime()) / 1000; return s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
const main = $("#main");
let timers = [];
const every = (ms, fn) => { timers.push(setInterval(fn, ms)); };

async function api(url, opt = {}) {
  const o = { ...opt };
  if (o.json !== undefined) { o.method ??= "POST"; o.headers = { "content-type": "application/json" }; o.body = JSON.stringify(o.json); delete o.json; }
  const r = await fetch(url, o);
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : {}; } catch { d = { error: t }; }
  if (!r.ok) throw new Error(`${d.error ?? r.statusText}${d.stack ? `\n${d.stack}` : ""}`);
  return d;
}
function toast(msg, bad = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = bad ? "bad" : ""; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), bad ? 15000 : 4000);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ------------------------------------------------------------------ media previews
const isImg = (f) => /\.(png|jpe?g|webp|gif|svg)(\?|$)/i.test(f), isVid = (f) => /\.(mp4|webm|mov)(\?|$)/i.test(f), isAud = (f) => /\.(wav|mp3|ogg)(\?|$)/i.test(f);
function preview(u, name = "") {
  if (!u) return `<div class="dim small">${esc(name)} (missing)</div>`;
  if (isImg(u)) return `<a href="${u}" target="_blank"><img src="${u}" loading="lazy"></a>`;
  if (isVid(u)) return `<video src="${u}" controls preload="metadata"></video>`;
  if (isAud(u)) return `<audio src="${u}" controls></audio>`;
  if (isText(u)) return `<details class="textprev" open><summary>${esc(name || u)} <a href="${u}" target="_blank" class="small">raw</a></summary><div data-text="${u}" class="dim small">loading…</div></details>`;
  return `<a href="${u}" target="_blank">${esc(name || u)}</a>`;
}

// ------------------------------------------------------------------ text files shown inline (markdown rendered, yaml/json as code)
const isText = (f) => /\.(md|ya?ml|json|txt|srt)(\?|$)/i.test(f);
function inlineMd(s) {
  return s.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,!?:;]|$)/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
}
/** a small markdown renderer: headings, lists, quotes, rules, paragraphs; screenplay speakers (CARLA: / BETO (20s):) in bold */
function md(src) {
  const out = []; let list = null, para = [];
  const flush = () => { if (para.length) { out.push(`<p>${para.join("<br>")}</p>`); para = []; } if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of String(src).replace(/\r/g, "").split("\n")) {
    const l = esc(raw), t = l.trim();
    let m;
    if (!t) { flush(); continue; }
    if ((m = t.match(/^(#{1,6})\s+(.*)$/))) { flush(); out.push(`<h${Math.min(m[1].length + 2, 6)}>${inlineMd(m[2])}</h${Math.min(m[1].length + 2, 6)}>`); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push("<hr>"); continue; }
    if ((m = t.match(/^&gt;\s?(.*)$/))) { flush(); out.push(`<blockquote>${inlineMd(m[1])}</blockquote>`); continue; }
    if ((m = t.match(/^([-*+]|\d+[.)])\s+(.*)$/))) {
      const kind = /\d/.test(m[1]) ? "ol" : "ul";
      if (para.length) { out.push(`<p>${para.join("<br>")}</p>`); para = []; }
      if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inlineMd(m[2])}</li>`); continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    para.push(inlineMd(t).replace(/^([A-ZÀ-Ý][A-ZÀ-Ý0-9 .'-]{1,30}(?: \([^)]*\))?):/, '<b class="who">$1:</b>'));
  }
  flush();
  return out.join("");
}
async function loadText(el) {
  el.dataset.loaded = "1";
  try {
    const r = await fetch(el.dataset.text);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const t = await r.text();
    el.className = "mdview";
    el.innerHTML = /\.md(\?|$)/i.test(el.dataset.text) ? md(t) : `<pre>${esc(t)}</pre>`;
  } catch (e) { el.textContent = `could not load: ${e.message}`; }
}
new MutationObserver(() => { for (const el of $$("[data-text]:not([data-loaded])")) loadText(el); }).observe(document.body, { childList: true, subtree: true });
function phaseBar(p) {
  return `<div class="phases">${(window.META?.phases ?? ["story", "build", "qa", "final"]).map((ph) => {
    const cls = p.done?.[ph] ? "done" : p.running?.phase === ph ? "running" : p.next === ph ? "next" : "";
    return `<span class="ph ${cls}" title="${p.done?.[ph] ? `done ${esc(p.done[ph])}` : ""}">${ph}</span>`;
  }).join("")}</div>`;
}
const specLine = (s) => (s ? `${s.format} ${s.aspect ?? ""} · ${s.min_seconds}–${s.max_seconds} s · ${s.language}${s.languages?.length ? ` (+${s.languages.join(",")})` : ""} · ${s.style}` : "");

const VIEW_OPTS = (cur = null) => (window.META.view?.options ?? ["ui", "cli", "both"]).map((o) => `<option ${o === cur ? "selected" : ""}>${o}</option>`).join("");

// ------------------------------------------------------------------ approval alert (every view): banner + sound + desktop notification
const seenAp = new Set();
let firstNav = true, dismissed = "";
function beep() {
  try {
    const c = new AudioContext(), o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination); g.gain.value = 0.08;
    o.frequency.setValueAtTime(880, c.currentTime); o.frequency.setValueAtTime(660, c.currentTime + 0.18);
    o.start(); o.stop(c.currentTime + 0.4);
  } catch {}
}
function alertApprovals(ap) {
  const fresh = ap.filter((a) => !seenAp.has(a.id));
  for (const a of ap) seenAp.add(a.id);
  if (fresh.length && !firstNav) {
    dismissed = "";
    beep();
    if (window.Notification?.permission === "granted") for (const a of fresh) {
      const n = new Notification(`posts: ${a.project} waits for you`, { body: `${a.who}: ${a.message}`, tag: a.id });
      n.onclick = () => { window.focus(); location.hash = a.who === "final" ? `#/p/${a.project}/final` : "#/approvals"; };
    }
  }
  firstNav = false;
  const el = $("#alert"), key = ap.map((a) => a.id).join();
  if (!ap.length || key === dismissed || location.hash.startsWith("#/approvals")) { el.hidden = true; return; }
  const a = ap[0], go = a.who === "final" ? `#/p/${esc(a.project)}/final` : "#/approvals";
  el.innerHTML = `<div class="col" style="flex:1"><b>⚠ ${ap.length === 1 ? "1 approval is" : `${ap.length} approvals are`} waiting for you — the run is paused until you answer</b>
      <span><b>${esc(a.project)}</b> · ${esc(a.who)}: ${esc(a.message.slice(0, 160))}</span></div>
    <a class="btn primary" href="${go}">Open</a>
    ${window.Notification?.permission === "default" ? `<button id="al-notify" title="a desktop notification when an approval arrives, even with this tab in the background">🔔 desktop alerts</button>` : ""}
    <button id="al-x" title="hide until a new one arrives">×</button>`;
  el.hidden = false;
  $("#al-x").onclick = () => { dismissed = key; el.hidden = true; };
  if ($("#al-notify")) $("#al-notify").onclick = async () => { await Notification.requestPermission(); alertApprovals(ap); };
}

// ------------------------------------------------------------------ nav badges (every view)
async function refreshNav() {
  try {
    const [ap, h] = await Promise.all([api("/api/approvals"), api("/api/health")]);
    alertApprovals(ap);
    const b = $("#nav-approvals"); b.textContent = ap.length; b.hidden = !ap.length;
    const f = $("#nav-feedback"); f.textContent = h.feedback; f.hidden = !h.feedback;
    $("#nav-disk").innerHTML = h.disk ? `<div class="${h.disk.low ? "badc" : ""}">disk ${gb(h.disk.free)} free</div><div class="bar ${h.disk.low ? "low" : ""}"><i style="width:${Math.round(100 * h.disk.free / h.disk.total)}%"></i></div>` : "";
    document.title = ap.length ? `(${ap.length}) ⚠ approve — posts studio` : "posts studio";
  } catch {}
}

// ------------------------------------------------------------------ dashboard
async function viewDash() {
  main.innerHTML = `<h1>Dashboard <button class="primary" id="new-btn">New video</button> <a class="btn" href="#/dream">Dream</a></h1>
    <div id="new-form" hidden></div><div id="health"></div><h2>Projects</h2><div id="cards" class="grid"></div>`;
  $("#new-btn").onclick = () => { const f = $("#new-form"); f.hidden = !f.hidden; if (!f.innerHTML) newForm(f); };
  const draw = guard(async () => {
    const [ps, h] = await Promise.all([api("/api/projects"), api("/api/health")]);
    $("#health").innerHTML = healthHtml(h);
    $("#cards").innerHTML = ps.length ? ps.map(cardHtml).join("") : `<div class="dim">No projects yet — New video.</div>`;
    for (const el of $$("[data-act]", $("#cards"))) el.onclick = guard(async () => { await api(`/api/projects/${el.dataset.p}/action`, { json: { action: el.dataset.act } }); toast(`${el.dataset.act}: started`); draw(); });
  });
  await draw(); every(4000, draw);
}
function healthHtml(h) {
  const t = Object.entries(h.tools).map(([k, v]) => `<span class="tag" title="${esc(v.path ?? v.error ?? "")}">${v.ok ? "✓" : "✗"} ${k}</span>`).join(" ");
  const k = Object.entries(h.keys).map(([k, v]) => `<span class="tag ${v ? "" : "dim"}">${v ? "●" : "○"} ${k}</span>`).join(" ");
  const sizes = h.projects.filter((p) => p.cache + p.takes > 1e7).sort((a, b) => b.cache + b.takes - a.cache - a.takes).slice(0, 8)
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${gb(p.cache)}</td><td>${gb(p.takes)}</td><td>${gb(p.out)}</td><td><button data-clean="${esc(p.name)}">Clean cache</button></td></tr>`).join("");
  setTimeout(() => { for (const b of $$("[data-clean]")) b.onclick = guard(async () => { await api(`/api/clean/${b.dataset.clean}`, { json: {} }); toast(`cleaning ${b.dataset.clean}`); }); });
  return `<div class="card ${h.disk?.low ? "bad" : ""}"><div class="row between"><h3>Health</h3><span class="dim small">ai.view ${esc(h.ai.view)} · ${esc(h.ai.model)}</span></div>
    ${h.disk ? `<div class="row"><b class="${h.disk.low ? "badc" : "okc"}">${gb(h.disk.free)} free</b><span class="dim">of ${gb(h.disk.total)}${h.disk.low ? ` — below ${gb(h.disk.min)}: renders stop. Clean caches below.` : ""}</span></div>` : ""}
    <div class="row mt">${t}</div><div class="row mt small">${k}</div>
    ${sizes ? `<details class="mt"><summary>disk per project</summary><table><tr><th>project</th><th>render cache</th><th>takes</th><th>out</th><th></th></tr>${sizes}</table></details>` : ""}</div>`;
}
function cardHtml(p) {
  const busy = p.running || p.job;
  return `<div class="card ${p.last && !p.last.ok && !busy ? "bad" : ""}">
    <div class="row between"><h3><a href="#/p/${esc(p.name)}">${esc(p.name)}</a></h3>
      <span>${p.pending ? `<a href="#/approvals" class="badge">${p.pending} to approve</a>` : ""} <span class="tag ${p.mode === "human" ? "human" : ""}">${esc(p.mode)}</span></span></div>
    <div class="dim small">${esc(p.theme)}</div>
    ${phaseBar(p)}
    <div class="small">${esc(specLine(p.spec))}${p.specError ? `<div class="err">${esc(p.specError)}</div>` : ""}</div>
    <div class="small mt">${busy ? `<span class="runc">● running ${esc(p.running?.phase ?? p.job?.args?.join(" ") ?? "")}</span>` : p.next ? `next: <b>${p.next}</b>` : `<span class="okc">✓ done</span>`}
      ${p.approved ? "" : p.next === "final" && p.done?.qa ? " · waiting for the pre-final approval" : ""}</div>
    ${p.last?.error && !busy ? `<div class="err mt">${esc(String(p.last.error).slice(0, 400))}</div>` : ""}
    <div class="row small dim mt">${gb(p.disk)} · ${p.lastRun ? `last run $${p.lastRun.cost.toFixed(2)}, ${Math.round(p.lastRun.tokens / 1000)}k tokens, ${ago(p.lastRun.at)}` : "no AI run yet"} · ${p.feedback} feedback</div>
    <div class="row mt">${busy ? `<button class="danger" data-act="stop" data-p="${esc(p.name)}">Stop</button>` : p.next ? `<button class="primary" data-act="run" data-p="${esc(p.name)}">${p.done?.story ? "Continue" : "Start"}</button>` : ""}
      <a class="btn" href="#/p/${esc(p.name)}">Open</a>${p.final ? ` <a class="btn" href="${p.final}" target="_blank">▶ video</a>` : ""}</div></div>`;
}
function newForm(el) {
  const S = window.META.specSchema;
  const opt = (k) => S[k]?.options?.map((o) => `<option ${o === S[k].default ? "selected" : ""}>${o}</option>`).join("");
  el.innerHTML = `<div class="card col"><h3>New video</h3>
    <div class="row"><label>name<input id="n-name" placeholder="ceu-azul"></label></div>
    <label>theme + instructions (what it is about, what you want: characters, scenes, jokes, must-haves)<textarea id="n-theme" rows="4" placeholder="por que o céu é azul — 2 atores, uma piada no final, foto real do céu"></textarea></label>
    <div class="row"><button id="n-enh" title="the AI expands what you wrote (keeps every idea, number and line you gave); set language / seconds / tone first">✨ enhance</button>
      <button id="n-undo" hidden>undo enhance</button><span class="small dim" id="n-enhs"></span></div>
    <div class="row"><label>mode<select id="n-mode"><option value="ai">ai — the AI decides, you approve the pre-final</option><option value="human">human — you approve every step</option></select></label>
      <label>format<select id="n-format">${opt("format")}</select></label><label>seconds<input id="n-seconds" placeholder="60-90" size="7"></label>
      <label>language<select id="n-lang">${opt("language")}</select></label><label>style<select id="n-style">${opt("style")}</select></label>
      <label style="flex:1">tone<input id="n-tone" placeholder="${esc(S.tone?.default ?? "")}"></label></div>
    <div class="row"><label>model<input id="n-model" placeholder="settings default"></label><label>effort<select id="n-effort"><option value="">settings default</option>${window.META.effort.options.map((o) => `<option>${o}</option>`).join("")}</select></label>
      <label title="ui = headless, follow it here · cli = a Claude Code window opens for every AI call · both = the window + this page">watch the AI<select id="n-view"><option value="">settings default</option>${VIEW_OPTS()}</select></label>
      <label class="row" style="flex-direction:row;align-items:center"><input type="checkbox" id="n-start" checked> start now</label>
      <button class="primary" id="n-go">Create</button></div></div>`;
  let before = null;
  $("#n-enh").onclick = guard(async () => {
    const v = (id) => $(`#n-${id}`).value.trim(), t = $("#n-theme");
    if (!t.value.trim()) return toast("write the theme first — enhance expands it");
    $("#n-enh").disabled = true; $("#n-enhs").textContent = "the AI is expanding your brief…";
    try {
      const r = await api("/api/enhance", { json: { theme: t.value, lang: v("lang"), seconds: v("seconds"), format: v("format"), style: v("style"), tone: v("tone") } });
      before = t.value; t.value = r.text; t.rows = Math.min(16, r.text.split("\n").length + 1);
      $("#n-undo").hidden = false; $("#n-enhs").textContent = "expanded — edit it freely, enhance again, or undo";
    } finally { $("#n-enh").disabled = false; if ($("#n-enhs").textContent.endsWith("…")) $("#n-enhs").textContent = ""; }
  });
  $("#n-undo").onclick = () => { if (before != null) { $("#n-theme").value = before; before = null; } $("#n-undo").hidden = true; $("#n-enhs").textContent = ""; };
  $("#n-go").onclick = guard(async () => {
    const v = (id) => $(`#n-${id}`).value.trim();
    const p = await api("/api/projects", { json: { name: v("name"), theme: v("theme"), mode: v("mode"), format: v("format"), seconds: v("seconds"), lang: v("lang"), style: v("style"), tone: v("tone"), model: v("model"), effort: v("effort"), view: v("view"), start: $("#n-start").checked } });
    location.hash = `#/p/${p.name}`;
  });
}

// ------------------------------------------------------------------ approvals inbox
function approvalHtml(a, withProject = true) {
  const pending = a.status === "pending";
  return `<div class="card ${pending ? "warn" : ""}" data-ap="${esc(a.project)}/${esc(a.id)}">
    <div class="row between"><b>${withProject ? `<a href="#/p/${esc(a.project)}">${esc(a.project)}</a> · ` : ""}${esc(a.who)}</b><span class="dim small">${ago(a.at)}${pending ? "" : ` · ${esc(a.status)}${a.note ? `: ${esc(a.note)}` : ""}`}</span></div>
    <p>${esc(a.message)}</p>
    <div class="preview col">${(a.urls ?? []).map((u) => preview(u.url, u.file)).join("")}</div>
    ${a.missing?.length ? `<div class="err">missing when asked: ${esc(a.missing.join(", "))}</div>` : ""}
    ${pending ? `<div class="col mt"><textarea placeholder="what to change (for Change / Reject)"></textarea>
      <div class="row"><button class="ok" data-ans="ok">Approve</button><button data-ans="change">Change</button><button class="danger" data-ans="reject">Reject</button></div></div>` : ""}</div>`;
}
function wireApprovals(root, after) {
  for (const card of $$("[data-ap]", root)) for (const b of $$("[data-ans]", card)) b.onclick = guard(async () => {
    const note = $("textarea", card).value.trim();
    if (b.dataset.ans !== "ok" && !note) throw new Error("write what to change first");
    const text = b.dataset.ans === "ok" ? "ok" : b.dataset.ans === "reject" ? `reject: ${note}` : note;
    const [p, id] = card.dataset.ap.split("/");
    let r;
    try { r = await api(`/api/approvals/${p}/${id}`, { json: { text } }); }
    catch (e) {
      if (!/already answered/.test(e.message)) throw e;
      toast(`${p}: ${e.message.split("\n")[0]} — showing the current state`);
      return after();
    }
    toast(`${p}: ${r.approval.status}${r.job?.id ? " — the run continues: live log on the run tab" : r.job?.error ? `\n${r.job.error}` : ""}`, !!r.job?.error);
    if (r.approval.who === "final" && r.job?.id && location.hash !== `#/p/${p}/run`) location.hash = `#/p/${p}/run`;     // where the final's progress shows
    else after();
  });
}
async function viewApprovals() {
  main.innerHTML = `<h1>Approvals</h1><div class="dim small">Every pending posts_ask_for_approval of every project (human mode), and every pre-final draft. Answers go straight to the waiting agent.</div><div id="ap" class="col mt"></div>`;
  let sig = "";
  const draw = guard(async () => {
    const l = await api("/api/approvals"), s = l.map((a) => a.id).join();
    if (s === sig) return; sig = s;
    $("#ap").innerHTML = l.length ? l.map((a) => approvalHtml(a)).join("") : `<div class="dim">Nothing waiting for you.</div>`;
    wireApprovals($("#ap"), () => { sig = ""; draw(); refreshNav(); });
  });
  await draw(); every(3000, draw);
}

// ------------------------------------------------------------------ project page
const TABS = ["run", "story", "crew", "lines", "takes", "qa", "final", "report", "custom", "approvals", "feedback", "files"];

// report tab: time, tokens, cost, every agent + subagent (errors, retries, rework), feedback — partial while running
const kTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1e3)}k`);
const mmss = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`);
async function renderReport(T, name) {
  const open = new Set([...T.querySelectorAll("details[open]")].map((x) => x.dataset.k));
  const r = await api(`/api/projects/${name}/report`), t = r.totals;
  const kpi = (label, value, cls = "") => `<div class="card col kpi ${cls}"><span class="small dim">${label}</span><b>${value}</b></div>`;
  const tools = (o) => Object.entries(o ?? {}).map(([x, n]) => `${esc(x)} ${n}`).join(" · ");
  T.innerHTML = `${t.running ? `<div class="card warn small">Running — partial numbers, refreshing.</div>` : ""}
    <div class="kpis mt">${kpi("time (wall)", mmss(t.wallSecs))}${kpi("in AI calls", mmss(t.aiSecs))}${kpi("cost", t.cost != null ? `$${t.cost.toFixed(2)}` : "—")}
      ${kpi("tokens in", `${kTok(t.tokens.in)} <span class="small dim">fresh ${kTok(t.tokens.fresh)}</span>`)}${kpi("tokens out", kTok(t.tokens.out))}
      ${kpi("subagent runs", t.subagents)}${kpi("tool calls", t.toolCalls)}${kpi("errors", t.errors, t.errors ? "bad" : "")}${kpi("retries", t.retries, t.retries ? "warn" : "")}
      ${kpi("rework", t.rework, t.rework ? "warn" : "")}${kpi("check runs", t.checks)}${kpi("feedback", `${t.feedback} <span class="small dim">${t.feedbackOpen} open</span>`)}</div>
    <div class="small dim mt">rework = an agent worked around its manual: read engine/ or catalog code to learn args, asked --help, misused a command. Cache reads are the repeated prompt; "fresh" is new input.</div>
    <h2>AI calls</h2><table><tr><th>task</th><th>model</th><th>time</th><th>cost</th><th>turns</th><th>state</th></tr>${r.calls.map((c) => `<tr><td>${esc(c.task)}</td><td>${esc(c.model)}</td><td>${mmss(c.secs)}</td><td>${c.cost != null ? `$${c.cost.toFixed(2)}` : "—"}</td><td>${c.turns ?? "—"}</td>
      <td>${c.ok ? `<span class="okc">ok</span>` : `<span class="badc" title="${esc(c.error ?? "")}">failed</span>`}</td></tr>`).join("") || `<tr><td colspan="6" class="dim">none finished yet</td></tr>`}</table>
    <h2>Agents and subagents</h2><table><tr><th>agent</th><th>model</th><th>time</th><th>tools</th><th>tokens in / out</th><th>errors</th><th>retries</th><th>rework</th></tr>
    ${r.agents.map((a, i) => { const k = `${a.session}:${a.role}:${a.from}`, more = a.errors.length + a.rework.length;
      return `<tr class="${a.role === "director" ? "" : "sub"}"><td>${a.role === "director" ? `<b>director</b> <span class="dim small">${esc(a.task ?? a.session.slice(0, 8))}</span>` : `└ <b>${esc(a.role)}</b> <span class="dim small">${esc(a.description)}</span>`}${a.live ? ` <span class="tag">running</span>` : ""}</td>
        <td class="small">${esc((a.model ?? "?").replace(/^claude-/, ""))}</td><td>${mmss(a.secs)}</td><td class="small">${a.calls} <span class="dim">(${tools(a.tools)})</span></td><td>${kTok(a.tokens.in)} / ${kTok(a.tokens.out)}</td>
        <td class="${a.errors.length ? "badc" : ""}">${a.errors.length}</td><td>${a.retries}</td><td class="${a.rework.length ? "warnc" : ""}">${a.rework.length}</td></tr>
        ${more ? `<tr><td colspan="8"><details data-k="${esc(k)}" ${open.has(k) ? "open" : ""}><summary class="small">${a.errors.length} error(s), ${a.rework.length} rework</summary><ul class="small">
          ${a.errors.map((e) => `<li><span class="badc">✖</span> ${esc(e.tool)} <code>${esc(e.what)}</code><br><span class="dim">→ ${esc(e.out)}</span></li>`).join("")}
          ${a.rework.map((w) => `<li><span class="warnc">↻</span> ${esc(w.why)}: ${esc(w.tool)} <code>${esc(w.what)}</code></li>`).join("")}</ul></details></td></tr>` : ""}`; }).join("") || `<tr><td colspan="8" class="dim">no transcripts yet</td></tr>`}</table>
    <h2>Feedback</h2><table><tr><th>#</th><th>kind</th><th>who</th><th>text</th><th>state</th></tr>${r.feedback.map(fbRow).join("") || `<tr><td colspan="5" class="dim">none</td></tr>`}</table>`;
  return r;
}
async function viewProject(name, tab = "run") {
  let d = await api(`/api/projects/${name}`);
  main.innerHTML = `<h1>${esc(name)} <span class="tag ${d.mode === "human" ? "human" : ""}">${esc(d.mode)}</span> <span class="dim small">${esc(d.theme)}</span></h1>
    <div id="pbar"></div><div class="tabs">${TABS.map((t) => `<a href="#/p/${esc(name)}/${t}" class="${t === tab ? "on" : ""}">${t}${t === "approvals" && d.pending ? ` <b class="badge">${d.pending}</b>` : ""}</a>`).join("")}</div><div id="tab"></div>
    <div class="card row mt" id="fbbar"><span>💬 feedback on <b id="fb-step">${esc(tab)}</b></span><input id="fb-q" style="flex:1" placeholder="what is wrong or what you want here, and why (goes to the feedback list; dream fixes the cause)"><button id="fb-send">Send</button></div>`;
  // every step has a feedback box; a 💬 on a take / line / QA round points it at that item
  const fbStep = (s) => { $("#fb-step").textContent = s; $("#fb-q").focus(); };
  $("#tab").addEventListener("click", (e) => { const b = e.target.closest("[data-fb]"); if (b) fbStep(b.dataset.fb); });
  $("#fb-send").onclick = guard(async () => {
    const text = $("#fb-q").value.trim();
    if (!text) throw new Error("write the feedback first");
    await api(`/api/projects/${name}/feedback`, { json: { text, step: $("#fb-step").textContent } });
    $("#fb-q").value = ""; toast("feedback saved"); refreshNav();
  });
  const bar = () => { $("#pbar").innerHTML = `${phaseBar(d)}<div class="small dim">${esc(specLine(d.spec))}</div>`; };
  bar();
  const act = (action, extra = {}) => guard(async () => { await api(`/api/projects/${name}/action`, { json: { action, ...extra } }); toast(`${action}: started`); });
  const T = $("#tab");
  if (tab === "run") {
    const busy = d.running || d.job;
    T.innerHTML = `<div class="grid" style="grid-template-columns: minmax(300px, 380px) 1fr">
      <div class="col">
        <div class="card col"><h3>Run</h3>
          <div class="row">${busy ? `<button class="danger" id="r-stop">Stop</button>` : `<button class="primary" id="r-run">${d.next ? (d.done.story ? "Continue" : "Start") : "Run again"}</button>`}
            <select id="r-until"><option value="">until final</option>${d.phases.map((p) => `<option value="${p}">until ${p}</option>`).join("")}</select></div>
          <label>wishes for the story (first run)<input id="r-note"></label>
          ${d.next === "final" && d.done.qa && !d.approved ? `<div class="card warn"><b>Pre-final waiting:</b> watch it in <a href="#/p/${esc(name)}/final">final</a>, then approve.<div class="row mt"><button class="ok" id="r-approve">Approve → final</button></div></div>` : ""}
          ${d.last ? `<div class="small ${d.last.ok ? "okc" : "badc"}">last run ${d.last.ok ? "ok" : "failed"} ${ago(d.last.at)}${d.last.done?.length ? ` (${d.last.done.join(", ")})` : ""}</div>${d.last.error ? `<div class="err">${esc(d.last.error)}</div>` : ""}` : ""}
        </div>
        <div class="card col"><h3>Fix the takes</h3><textarea id="r-fix" placeholder="what to change (the director changes and retakes; QA + final run again)"></textarea><button id="r-fixb">Fix</button></div>
        <div class="card col"><h3>Redo a phase</h3><div class="row"><select id="r-redo">${d.phases.map((p) => `<option>${p}</option>`).join("")}</select><button id="r-redob">Redo</button></div>
          <input id="r-redonote" placeholder="note (story + note = revise; story alone = rewrite)"></div>
        <div class="card col"><h3>AI</h3><div class="row"><label>model<input id="s-model" value="${esc(d.model ?? "")}" placeholder="settings: default"></label>
          <label>effort<select id="s-effort"><option value="">default</option>${window.META.effort.options.map((o) => `<option ${o === d.effort ? "selected" : ""}>${o}</option>`).join("")}</select></label>
          <label title="ui = headless, follow it here · cli = a Claude Code window for every AI call · both = the window + this page">watch<select id="s-view"><option value="">default</option>${VIEW_OPTS(d.view)}</select></label>
          <label>mode<select id="s-mode"><option ${d.mode === "ai" ? "selected" : ""}>ai</option><option ${d.mode === "human" ? "selected" : ""}>human</option></select></label></div>
          <button id="s-save">Save (model/effort: next phase · watch: next AI call)</button>
          <div class="small dim">${d.lastRun ? `last run: ${d.lastRun.calls} AI call(s), $${d.lastRun.cost.toFixed(3)}, ${Math.round(d.lastRun.tokens / 1000)}k tokens` : ""}</div></div>
        <div class="card col"><h3>VIDEO SPEC</h3>${d.specKeys.map((k) => `<label>${k}<input data-spec="${k}" value="${esc(Array.isArray(d.spec?.[k]) ? d.spec[k].join(",") : d.spec?.[k] ?? "")}"></label>`).join("")}
          <button id="spec-save">Save spec</button><div class="small dim">A spec change after the build re-runs build, QA and final.</div></div>
      </div>
      <div class="col"><div class="row between"><h3>Live log <span class="dim small" id="log-src"></span></h3><span class="small" id="log-state"></span></div><pre class="log" id="log"></pre>
        <div class="row"><button id="b-check">check</button><button id="b-sheet">sheet</button><button id="b-voice">voice</button><button id="b-take">take all</button><button id="b-qa">QA round</button><button id="b-draft">draft final</button></div></div></div>`;
    if ($("#r-stop")) $("#r-stop").onclick = act("stop");
    if ($("#r-run")) $("#r-run").onclick = () => act("run", { until: $("#r-until").value || undefined, note: $("#r-note").value.trim() || undefined })();
    if ($("#r-approve")) $("#r-approve").onclick = act("approve");
    $("#r-fixb").onclick = () => act("fix", { note: $("#r-fix").value.trim() })();
    $("#r-redob").onclick = () => act("redo", { phase: $("#r-redo").value, note: $("#r-redonote").value.trim() || undefined })();
    for (const [b, a] of [["check", "check"], ["sheet", "sheet"], ["voice", "voice"], ["take", "take"], ["qa", "qa"]]) $(`#b-${b}`).onclick = act(a);
    $("#b-draft").onclick = act("final", { draft: true });
    $("#s-save").onclick = guard(async () => { d = { ...d, ...(await api(`/api/projects/${name}/settings`, { json: { model: $("#s-model").value.trim(), effort: $("#s-effort").value, view: $("#s-view").value, mode: $("#s-mode").value } })) }; toast("saved"); });
    $("#spec-save").onclick = guard(async () => {
      const ch = {};
      for (const i of $$("[data-spec]")) {
        const k = i.dataset.spec, cur = Array.isArray(d.spec?.[k]) ? d.spec[k].join(",") : String(d.spec?.[k] ?? "");
        if (i.value === cur) continue;
        ch[k] = k === "languages" ? i.value.split(",").map((x) => x.trim()).filter(Boolean) : /^(min|max)_seconds$/.test(k) ? Number(i.value) : i.value;
      }
      if (!Object.keys(ch).length) return toast("nothing changed");
      await api(`/api/projects/${name}/spec`, { json: ch }); toast("spec saved");
    });
    let from = 0, src = "";
    const tail = guard(async () => {
      const r = await api(`/api/projects/${name}/log?from=${from}`);
      if (r.source !== src || r.size < from) { $("#log").textContent = ""; from = 0; src = r.source; if (r.size && !r.log.length) return; }
      const el = $("#log"), atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
      if (r.log) { el.textContent += r.log; from = r.size; if (atEnd) el.scrollTop = el.scrollHeight; }
      $("#log-src").textContent = r.source;
      $("#log-state").innerHTML = r.running ? `<span class="runc">● running ${esc(r.running.phase ?? "")} (pid ${r.running.pid})</span>` : r.job && !r.job.done ? `<span class="runc">● ${esc(r.job.args.join(" "))}</span>` : r.job ? `<span class="${r.job.code ? "badc" : "okc"}">exit ${r.job.code}</span>` : "";
    });
    await tail(); every(1500, tail);
  } else if (tab === "story") {
    T.innerHTML = `<div class="grid" style="grid-template-columns:1fr 1fr">${["idea.md", "script.md", "shots.md", "research.yaml"].map((f) => `<div class="card col"><div class="row between"><h3>${f}</h3><button data-save="${f}">Save</button></div><textarea class="big" data-file="${f}">${esc(d.files[f])}</textarea></div>`).join("")}</div>
      <h2>Research media</h2><div class="grid small">${(d.research?.media ?? []).map((m) => `<div class="card preview">${preview(m.url, m.id)}<div class="small"><b>${esc(m.id)}</b> ${esc(m.note)}</div><div class="dim small">${esc(m.credit)}</div></div>`).join("") || `<div class="dim">none</div>`}</div>
      ${d.research?.errors?.length ? `<div class="err">${esc(d.research.errors.join("\n"))}</div>` : ""}`;
    wireSave(name, T);
  } else if (tab === "crew") {
    const c = d.crew;
    T.innerHTML = `<h2>Cast</h2><div class="grid small">${c.cast.map((x) => `<div class="card col">${x.thumb ? `<img class="thumb tall" src="${x.thumb}">` : ""}<b>${esc(x.id)}</b><span class="dim small">${esc(x.character ?? "")}</span>
        <label>voice<input data-voice="${esc(x.id)}" value="${esc(x.voice ?? "")}"></label>
        <label>subtitle colour <span class="row"><input type="color" data-color="${esc(x.id)}" value="${esc(x.color ?? "#ffb020")}"> ${x.color ? `<span class="small">${esc(x.color)}</span>` : `<span class="small dim">theme accent</span>`}</span></label>
        <button data-cast="${esc(x.id)}">Save</button></div>`).join("") || `<div class="dim">no design.yaml cast yet</div>`}</div>
      <h2>Sets</h2><div class="grid small">${c.sets.map((x) => `<div class="card">${x.thumb ? `<img class="thumb" src="${x.thumb}">` : ""}<b>${esc(x.id)}</b> <span class="dim small">${esc(x.set)}</span></div>`).join("") || `<div class="dim">none</div>`}</div>
      <h2>Props</h2><div class="grid small">${c.props.map((x) => `<div class="card">${x.thumb ? `<img class="thumb" src="${x.thumb}">` : ""}<b>${esc(x.id)}</b> <span class="dim small">${esc(x.asset)}</span></div>`).join("") || `<div class="dim">none</div>`}</div>
      <h2>Contact sheet</h2>${d.sheet ? `<a href="${d.sheet}" target="_blank"><img src="${d.sheet}" style="max-width:100%"></a>` : `<div class="dim">none yet</div>`} <div class="row mt"><button id="b-sheet">Render the sheet</button></div>`;
    for (const b of $$("[data-cast]", T)) b.onclick = guard(async () => {
      const id = b.dataset.cast;
      await api(`/api/projects/${name}/cast`, { json: { id, voice: $(`[data-voice="${id}"]`).value.trim() || undefined, color: $(`[data-color="${id}"]`).value } });
      toast(`${id} saved — re-voice / retake to hear and see it`);
    });
    $("#b-sheet").onclick = act("sheet");
  } else if (tab === "lines") {
    const L = d.lines, n = L.lines.length;
    T.innerHTML = `<div class="row between"><h2>Lines <span class="dim small">listen before the takes: wording, voice, pronunciation</span></h2><button class="primary" id="l-voice">${n ? "Voice all again" : "Voice the lines"}</button></div>
      ${L.stale && n ? `<div class="card warn small">script.yaml changed since the last voicing: Voice all again to hear the current lines.</div>` : ""}
      ${n ? L.lines.map((l) => `<div class="card col mt">
        <div class="row between"><b>${l.n}. ${esc(l.who)}</b><span class="dim small">${esc(l.scene)} · ${esc(l.voice ?? "default voice")}${l.duration ? ` · ${l.duration.toFixed(1)} s` : ""}${l.redo ? ` · take ${l.redo + 1}` : ""} <button data-fb="lines ${l.n} (${esc(l.who)})" title="feedback on this line">💬</button></span></div>
        ${l.audio ? `<audio src="${l.audio}" controls preload="none"></audio>` : `<span class="dim small">not voiced yet</span>`}
        <div class="row"><input data-text="${l.n}" value="${esc(l.text)}" style="flex:1"><button data-reword="${l.n}" title="change the words in script.yaml (subtitles too); that scene needs a retake">Save wording</button></div>
        <div class="row"><input data-as="${l.n}" value="${esc(l.as ?? "")}" placeholder="say it as… (audio only; subtitles keep the words)" style="flex:1"><button data-revoice="${l.n}">Revoice</button><button data-again="${l.n}" title="another performance of the same words">Another take</button></div>
      </div>`).join("") : `<div class="dim mt">No lines yet: they appear once script.yaml has them. Then press Voice the lines.</div>`}
      <div class="card col mt"><h3>Pronunciation (every line)</h3><div class="row"><input id="l-word" placeholder="word"><input id="l-like" placeholder="sounds like (empty = remove)" style="flex:1"><button id="l-pron">Save</button></div></div>
      <div class="small dim mt">Voice per character: crew tab. Each button runs a job; this tab refreshes when it ends.</div>`;
    const job = (action, extra) => guard(async () => { await api(`/api/projects/${name}/action`, { json: { action, ...extra() } }); toast(`${action}: started`); });
    $("#l-voice").onclick = job("voice", () => ({}));
    for (const b of $$("[data-reword]", T)) b.onclick = job("reword", () => ({ n: b.dataset.reword, text: $(`[data-text="${b.dataset.reword}"]`, T).value.trim() }));
    for (const b of $$("[data-revoice]", T)) b.onclick = job("revoice", () => ({ n: b.dataset.revoice, as: $(`[data-as="${b.dataset.revoice}"]`, T).value.trim() }));
    for (const b of $$("[data-again]", T)) b.onclick = job("revoice", () => ({ n: b.dataset.again, again: true }));
    $("#l-pron").onclick = job("pronounce", () => ({ word: $("#l-word").value.trim(), as: $("#l-like").value.trim() }));
  } else if (tab === "takes") {
    T.innerHTML = d.takes.length ? d.takes.map((s) => `<div class="card mt"><div class="row between"><h3>${esc(s.scene)}</h3><span class="row"><button data-retake="${esc(s.scene)}">Retake</button></span></div>
      <div class="grid small mt">${s.takes.map((t) => `<div class="col"><video class="v" src="${t.url ?? ""}" controls preload="none"></video>
        <div class="row between small"><span>take ${t.n}${t.draft ? " (draft)" : ""} ${t.n === s.pick ? `<b class="okc">picked</b>` : ""}</span><span>${t.n === s.pick ? "" : `<button data-pick="${esc(s.scene)}:${t.n}">Pick</button>`}<button data-fb="takes ${esc(s.scene)}/take-${t.n}" title="feedback on this take">💬</button></span></div>${t.note ? `<div class="dim small">${esc(t.note)}</div>` : ""}</div>`).join("")}</div></div>`).join("") : `<div class="dim">No takes yet.</div>`;
    for (const b of $$("[data-retake]", T)) b.onclick = act("retake", { scene: b.dataset.retake });
    for (const b of $$("[data-pick]", T)) b.onclick = guard(async () => { const [scene, n] = b.dataset.pick.split(":"); await api(`/api/projects/${name}/action`, { json: { action: "pick", scene, n } }); setTimeout(() => viewProject(name, tab), 1200); });
  } else if (tab === "qa") {
    T.innerHTML = d.qa.length ? d.qa.slice().reverse().map((r) => `<div class="card mt ${r.passed ? "" : "bad"}"><h3>Round ${r.n} — ${r.passed ? `<span class="okc">passed</span>` : `<span class="badc">${r.issues} issue(s)</span>`} ${r.current ? "" : `<span class="dim small">(older takes)</span>`} <button data-fb="qa round ${r.n}" title="feedback on this QA round">💬</button></h3>
      ${Object.entries(r.langs).map(([l, L]) => Object.entries(L.scenes).map(([id, s]) => `<div class="row mt" style="align-items:flex-start"><div style="width:260px">${s.url ? `<a href="${s.url}" target="_blank"><img src="${s.url}" style="width:100%"></a>` : ""}</div>
        <div><b>${esc(l)}/${esc(id)}</b> take ${s.take ?? "?"}<ul>${s.issues.map((i) => `<li>[${esc(i.severity)}, ${esc(i.fix)}] tile ${i.tile ?? "?"}: ${esc(i.what)}${i.change ? ` → ${esc(i.change)}` : ""}</li>`).join("") || `<li class="okc">ok</li>`}</ul></div></div>`).join("")).join("")}</div>`).join("") : `<div class="dim">No QA round yet.</div>`;
  } else if (tab === "final") {
    const fa = d.approvals.find((a) => a.who === "final" && a.status === "pending");
    T.innerHTML = `${fa ? approvalHtml({ ...fa, project: name }, false) : ""}
      <div class="grid mt" style="grid-template-columns:1fr 1fr"><div class="card col"><h3>Pre-final draft</h3>${d.draft ? `<video class="v" src="${d.draft}" controls></video>` : `<div class="dim">none</div>`}<button id="b-draft">Render a new draft</button></div>
      <div class="card col"><h3>Final</h3>${d.final ? `<video class="v" src="${d.final}" controls></video>` : `<div class="dim">none</div>`}</div></div>
      <h2>Versions</h2><table><tr><th>v</th><th>when</th><th>QA</th><th>languages</th><th>note</th></tr>${d.versions.map((v) => `<tr><td>v${v.n}${v.draft ? " draft" : ""}</td><td>${ago(v.at)}</td><td>${v.qa ? `${v.qa.passed ? "✓" : "✗"} round ${v.qa.round}${v.qa.current ? "" : " (older)"}` : "-"}</td>
        <td>${Object.entries(v.langs).map(([l, x]) => (x.video ? `<a href="${x.video}" target="_blank">${l}</a>` : l)).join(" ")}</td><td>${esc(v.note ?? "")}</td></tr>`).join("")}</table>`;
    wireApprovals(T, route);
    $("#b-draft").onclick = act("final", { draft: true });
  } else if (tab === "report") {
    await renderReport(T, name);
  } else if (tab === "custom") {
    T.innerHTML = `<div class="dim small">What this project made for itself (projects/${esc(name)}/custom). Dream promotes them to the common catalog.</div>
      <div class="grid small mt">${d.custom.map((c) => `<div class="card col">${c.thumb ? `<img class="thumb" src="${c.thumb}">` : ""}<b>${esc(c.kind)} ${esc(c.id)}</b><span class="small dim">${esc(c.description)}</span>
        ${c.promoted ? `<span class="tag okc">promoted ${esc(c.promoted)}</span>` : `<span class="tag">not promoted</span>`}<a class="small" href="${c.file}" target="_blank">source</a></div>`).join("") || `<div class="dim">nothing custom</div>`}</div>`;
  } else if (tab === "approvals") {
    T.innerHTML = `<div class="col">${d.approvals.map((a) => approvalHtml({ ...a, project: name }, false)).join("") || `<div class="dim">No approvals asked (ai mode asks only the pre-final).</div>`}</div>`;
    wireApprovals(T, route);
  } else if (tab === "feedback") {
    T.innerHTML = `<div class="card col"><h3>Report</h3><textarea id="fb-text" placeholder="what was wrong and why (kind: human)"></textarea><button id="fb-add">Report</button></div>
      <table class="mt"><tr><th>#</th><th>kind</th><th>who</th><th>text</th><th>state</th></tr>${d.feedbackRows.map(fbRow).join("")}</table>`;
    $("#fb-add").onclick = guard(async () => { await api(`/api/projects/${name}/feedback`, { json: { text: $("#fb-text").value } }); viewProject(name, tab); });
  } else if (tab === "files") {
    T.innerHTML = `<div class="grid" style="grid-template-columns:1fr 1fr">${["design.yaml", "script.yaml"].map((f) => `<div class="card col"><div class="row between"><h3>${f}</h3><button data-save="${f}">Save</button></div><textarea class="big" data-file="${f}">${esc(d.files[f])}</textarea></div>`).join("")}</div>
      <div class="small dim mt">After an edit: check, then take all (run tab).</div>`;
    wireSave(name, T);
  }
  const sig = (x) => `${!!(x.running || x.job)}|${x.approvals.map((a) => a.id + a.status).join()}`;
  every(5000, guard(async () => {
    const c = await api(`/api/projects/${name}`), changed = sig(c) !== sig(d);
    d = c; bar();
    if (changed && ["run", "final", "approvals", "lines"].includes(tab)) route();
    else if (tab === "report" && (c.running || c.job || changed)) await renderReport(T, name);
  }));
}
function wireSave(name, root) {
  for (const b of $$("[data-save]", root)) b.onclick = guard(async () => {
    const f = b.dataset.save;
    await api(`/api/projects/${name}/file/${f}`, { method: "PUT", body: $(`[data-file="${f}"]`, root).value });
    toast(`${f} saved`);
  });
}
const fbRow = (r) => `<tr><td>${r.id}</td><td><span class="tag">${esc(r.kind)}</span></td><td>${esc(r.who ?? "?")}${r.project ? `<div class="dim small">${esc(r.project)}</div>` : ""}</td><td>${esc(r.text)}${r.file ? `<div class="dim small">${esc(r.file)}</div>` : ""}</td><td>${r.handled ? `<span class="okc">✓ ${esc(r.resolution ?? "")}</span>` : "open"}</td></tr>`;

// ------------------------------------------------------------------ dream
async function viewDream() {
  const d = await api("/api/dream");
  main.innerHTML = `<h1>Dream</h1>
    <div class="dim">One Claude Code opus session (shown per ai.view: <b>${esc(d.view)}</b>) that promotes project items to the common catalog (made generic first, same look in their project) and/or fixes what the feedback reports.</div>
    <div class="row mt"><button class="primary" data-scope="both">Dream: both</button><button data-scope="promote">promote only</button><button data-scope="feedback">feedback only</button>
      <select id="dv"><option value="">view: settings (${esc(d.view)})</option><option>cli</option><option>ui</option><option>both</option></select></div>
    <h2>To promote — ${d.candidates.length} group(s)</h2><div class="grid small">${d.candidates.map((g) => `<div class="card col">${g.items[0].thumb ? `<img class="thumb" src="${g.items[0].thumb}">` : ""}<b>${esc(g.key)}</b>
      ${g.items.map((i) => `<div class="small">${esc(i.project)} <span class="dim">${esc(i.description)}</span></div>`).join("")}</div>`).join("") || `<div class="dim">nothing: every custom item is promoted</div>`}</div>
    <h2>Feedback — ${d.feedback.rows} reported, ${d.feedback.lookups} lookups</h2><pre class="log" style="height:260px">${esc(d.feedback.text || "nothing open")}</pre>
    <h2>Session</h2><pre class="log" id="dlog">${d.job ? "" : "not started"}</pre>`;
  for (const b of $$("[data-scope]")) b.onclick = guard(async () => { const j = await api("/api/dream", { json: { scope: b.dataset.scope, view: $("#dv").value || undefined } }); toast(`dream ${b.dataset.scope} started`); follow(j.id); });
  let from = 0, id = d.job?.id;
  const follow = (j) => { id = j; from = 0; $("#dlog").textContent = ""; };
  every(1500, guard(async () => {
    if (!id) return;
    const j = await api(`/api/jobs/${id}?from=${from}`);
    if (j.log) { $("#dlog").textContent += j.log; from = j.size; $("#dlog").scrollTop = 1e9; }
  }));
}

// ------------------------------------------------------------------ feedback
async function viewFeedback() {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const d = await api(`/api/feedback?${q}`);
  main.innerHTML = `<h1>Feedback</h1><div class="dim small">What the agents and you reported. Dream (feedback) reads these + the run transcripts and fixes the cause.</div>
    <div class="row mt"><input id="f-project" placeholder="project" value="${esc(q.get("project") ?? "")}"><input id="f-who" placeholder="who (role)" value="${esc(q.get("who") ?? "")}">
      <select id="f-kind"><option value="">any kind</option>${["gap", "bug", "idea", "lookup", "human"].map((k) => `<option ${q.get("kind") === k ? "selected" : ""}>${k}</option>`).join("")}</select>
      <label class="row" style="flex-direction:row"><input type="checkbox" id="f-all" ${q.get("all") === "1" ? "checked" : ""}> handled too</label><button id="f-go">Filter</button></div>
    <div class="row mt small">${d.counts.map((c) => `<span class="tag">${c.n} ${esc(c.kind)} · ${esc(c.who ?? "?")}</span>`).join(" ")}</div>
    <div class="row mt"><select id="f-as"><option value="wontfix">wontfix</option><option value="">done (no resolution)</option></select><input id="f-asx" placeholder="or info:stager / fix:abc123"><button id="f-done">Mark selected done</button><button id="f-undo">Reopen selected</button></div>
    <table class="mt"><tr><th></th><th>#</th><th>kind</th><th>who</th><th>text</th><th>state</th></tr>${d.rows.map((r) => fbRow(r).replace("<tr>", `<tr><td><input type="checkbox" data-id="${r.id}"></td>`)).join("")}</table>`;
  $("#f-go").onclick = () => { const p = new URLSearchParams(); for (const k of ["project", "who", "kind"]) if ($(`#f-${k}`).value) p.set(k, $(`#f-${k}`).value); if ($("#f-all").checked) p.set("all", "1"); location.hash = `#/feedback?${p}`; };
  const ids = () => $$("[data-id]:checked").map((c) => Number(c.dataset.id));
  $("#f-done").onclick = guard(async () => { await api("/api/feedback/done", { json: { ids: ids(), as: $("#f-asx").value.trim() || $("#f-as").value || null } }); viewFeedback(); refreshNav(); });
  $("#f-undo").onclick = guard(async () => { await api("/api/feedback/done", { json: { ids: ids(), undo: true } }); viewFeedback(); refreshNav(); });
}

// ------------------------------------------------------------------ gallery
async function viewGallery() {
  const g = await api("/api/gallery");
  main.innerHTML = `<h1>Gallery</h1><div class="grid">${g.map((x) => `<div class="card col"><video class="v" src="${x.video ?? x.versions[0]?.video ?? ""}" poster="${x.poster ?? ""}" controls preload="none"></video>
    <div class="row between"><b><a href="#/p/${esc(x.project)}/final">${esc(x.project)}</a></b><span class="small dim">${esc(specLine(x.spec))}</span></div><div class="small dim">${esc(x.theme)}</div>
    <div class="row small">${x.versions.map((v) => `<span class="tag">v${v.n} ${Object.entries(v.langs).map(([l, y]) => (y.video ? `<a href="${y.video}" target="_blank">${l}</a>` : l)).join(" ")}</span>`).join(" ")}${x.srt ? ` <a href="${x.srt}" target="_blank">srt</a>` : ""}</div></div>`).join("") || `<div class="dim">No finished video yet.</div>`}</div>`;
}

// ------------------------------------------------------------------ assets
async function viewAssets() {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const items = await api(`/api/catalog?${q}`);
  main.innerHTML = `<h1>Assets</h1>
    <div class="row"><input id="a-q" placeholder="search (words, English or Portuguese)" value="${esc(q.get("q") ?? "")}" size="34"><select id="a-type"><option value="">every kind</option>${window.META.kinds.map((k) => `<option ${q.get("type") === k ? "selected" : ""}>${k}</option>`).join("")}</select><button id="a-go">Search</button></div>
    <details class="card mt"><summary>Add your own file (picture, clip, sound, music, 3D model, voice)</summary><div class="row mt"><input type="file" id="u-file"><input id="u-project" placeholder="project (empty = common catalog)">
      <input id="u-desc" placeholder="description"><input id="u-credit" placeholder="credit"><input id="u-license" placeholder="license"><button class="primary" id="u-go">Add</button></div></details>
    <div class="grid small mt">${items.map((i) => `<div class="card col">${i.thumb ? `<img class="thumb" src="${i.thumb}" loading="lazy">` : ""}<div class="row between"><b>${esc(i.id)}</b><span class="tag">${esc(i.kind)} v${i.version}${i.versions?.length > 1 ? `/${i.versions.length}` : ""}</span></div>
      <div class="small">${esc(i.description)}</div><div class="small dim">${esc(i.tags.join(", "))}</div>${i.pins.length ? `<div class="small dim">pinned by ${esc(i.pins.join(", "))}</div>` : ""}</div>`).join("") || `<div class="dim">nothing</div>`}</div>`;
  $("#a-go").onclick = () => { const p = new URLSearchParams(); if ($("#a-q").value) p.set("q", $("#a-q").value); if ($("#a-type").value) p.set("type", $("#a-type").value); location.hash = `#/assets?${p}`; };
  $("#a-q").onkeydown = (e) => { if (e.key === "Enter") $("#a-go").onclick(); };
  $("#u-go").onclick = guard(async () => {
    const f = $("#u-file").files[0];
    if (!f) throw new Error("choose a file");
    const p = new URLSearchParams({ name: f.name, desc: $("#u-desc").value, credit: $("#u-credit").value, license: $("#u-license").value });
    if ($("#u-project").value.trim()) p.set("project", $("#u-project").value.trim());
    const r = await api(`/api/upload?${p}`, { method: "POST", body: f });
    toast(`added ${r.kind} "${r.id}" → ${r.dir}`); viewAssets();
  });
}

// ------------------------------------------------------------------ settings
async function viewSettings() {
  const { schema, values } = await api("/api/config");
  const field = (sec, k, s) => {
    const v = values[sec]?.[k], id = `${sec}.${k}`;
    const input = s.type === "list" ? `<input data-k="${id}" value="${esc((v ?? []).join(","))}" placeholder="${esc(s.options.join(", "))}">`
      : s.options ? `<select data-k="${id}">${s.options.map((o) => `<option ${String(o) === String(v) ? "selected" : ""}>${o}</option>`).join("")}</select>`
      : s.type === "bool" ? `<select data-k="${id}"><option ${v ? "selected" : ""}>true</option><option ${v ? "" : "selected"}>false</option></select>`
      : s.type === "text" ? `<textarea data-k="${id}">${esc(v ?? "")}</textarea>`
      : `<input data-k="${id}" value="${esc(Array.isArray(v) ? v.join(",") : v ?? "")}" ${s.type === "int" || s.type === "number" ? `type="number" step="${s.step ?? (s.type === "int" ? 1 : 0.01)}" min="${s.min ?? ""}" max="${s.max ?? ""}"` : ""}>`;
    return `<label title="default: ${esc(JSON.stringify(s.default))}">${esc(k)} <span class="dim">${esc(s.desc ?? "")}</span>${input}</label>`;
  };
  main.innerHTML = `<h1>Settings <button class="primary" id="c-save">Save</button></h1><div class="grid">${Object.entries(schema).map(([sec, keys]) => `<div class="card col"><h3>${esc(sec)} <span class="dim small">${esc(keys._ ?? "")}</span></h3>
    ${Object.entries(keys).filter(([k]) => k !== "_").map(([k, s]) => field(sec, k, s)).join("")}</div>`).join("")}</div>`;
  $("#c-save").onclick = guard(async () => {
    const ch = {};
    for (const el of $$("[data-k]")) {
      const [sec, k] = el.dataset.k.split("."), s = schema[sec][k], cur = values[sec]?.[k];
      let v = el.value;
      if (s.type === "bool") v = v === "true"; else if (s.type === "int" || s.type === "number") v = Number(v); else if (s.type === "list") v = v.split(",").map((x) => x.trim()).filter(Boolean);
      if (JSON.stringify(v) !== JSON.stringify(cur)) ch[el.dataset.k] = v;
    }
    if (!Object.keys(ch).length) return toast("nothing changed");
    await api("/api/config", { json: ch }); toast(`saved: ${Object.keys(ch).join(", ")}`); viewSettings();
  });
}

// ------------------------------------------------------------------ router
async function route() {
  for (const t of timers) clearInterval(t);
  timers = [];
  const h = location.hash.replace(/^#\/?/, "").split("?")[0], [v, a, b] = h.split("/");
  for (const el of $$("nav a")) el.classList.toggle("on", el.dataset.view === (v === "p" ? "dash" : v || "dash"));
  try {
    if (v === "p" && a) await viewProject(a, b || "run");
    else if (v === "approvals") await viewApprovals();
    else if (v === "dream") await viewDream();
    else if (v === "feedback") await viewFeedback();
    else if (v === "gallery") await viewGallery();
    else if (v === "assets") await viewAssets();
    else if (v === "settings") await viewSettings();
    else await viewDash();
  } catch (e) { main.innerHTML = `<h1>Error</h1><pre class="err">${esc(e.message)}</pre>`; }
}
(async () => {
  window.META = await api("/api/meta");
  window.addEventListener("hashchange", route);
  route(); refreshNav(); setInterval(refreshNav, 5000);
})();
