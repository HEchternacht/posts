# posts v2 — architecture plan (C:\Users\henri\OneDrive\Área de Trabalho\postsv2)

## Context
v1 (`posts/`) works, but grew organically:
- agents read engine code;
- project widgets leaked into shared code;
- docs are scattered (USAGE.md, agentinfo.yaml, create_*.md);
- logs are lost when the Claude cache is cleaned;
- human-in-the-loop is only a final approval;
- `.bak` files stand in for version control.

v2 is a rewrite from scratch that keeps v1's strong points and business rules (listed below), with clean boundaries:
- engine vs agents vs catalog vs project;
- v1's 4-phase director pipeline, run in two modes (ai, or human with live approvals);
- a VIDEO SPEC in every prompt and step;
- a UI dashboard that controls every project;
- the feedback module as a first-class loop;
- a "dream" command that promotes project items to the common catalog.

## Decisions (2026-12-01)
- The pipeline is v1's 4 phases (story, build, qa, final). The 11-stage pipeline is gone for good.
- Modes:
  - `ai` = v1 director (only the pre-final approval);
  - `human` = the same AI pipeline, plus `posts_ask_for_approval` after every minimal step, answered live in the UI.
- VIDEO SPEC (format, length, language, style, tone) is pasted into every prompt and read by render/check.
- `ai.view: ui | cli | both`.
- The UI is the control center: dashboard, health, approvals, dream, settings, gallery.
- Claude only, behind one adapter. The scheduler is dropped.
- The common catalog is versioned, and each project pins versions in a lockfile.
- The engine is rewritten from scratch. v1 is the behavior reference and its rules are ported.
- Git from day 1. No `.bak` files.
- Agents create assets and code freely inside their project only. Promotion happens later, by a human command (`dream`).
- Feedback is a core module: every agent reports, a hook logs lookups, and `learn` turns feedback into INFO lines.

---

## 1. Folder layout
```
postsv2/
  posts.mjs                 entry: loads .env, runs engine/cli
  README.md                 humans only: what it is, install, basic usage
  config/
    posts.config.yaml       settings + your rules (rules.all, rules.direct …)
    .env                    keys (gitignored)
  engine/                   CODE. agents never read it (hook warns + logs)
    cli/                    one file per command group
    core/                   config, paths, yaml-doc edits (keep comments), logs, jobs, process kill
    pipeline/               phases.mjs (story build qa final), spec.mjs, state.mjs, run.mjs
    agents/approval-mcp.mjs posts_ask_for_approval (human mode)
    agents/                 prompt assembly, claude runner, sessions, hooks, subagent defs
    story/  stage/          research, script schema, timeline, check, scenes, still
    voice/                  providers (phonon, gradium, sapi, none, TEMPLATE), cache, voicefix
    render/                 blender plates, remotion composite, takes, final, versions, subtitles
    remotion/               the Remotion project (Post.tsx, layers); widgets come from catalog + project
    blender/                kit.py, ta (actor animation), builders
    catalog/                resolver (project → catalog), lockfile, index, dream
    media/                  find / grab / fetch / add, credits
    qa/  feedback/  server/
  ui/                       studio web app (talks only to server API)
  agents/                   AI MANUALS (pasted into prompts, never Read)
    common.md
    director.md stager.md animator.md blender.md media.md researcher.md checker.md curator.md
    reference/keys.md       script.yaml + design.yaml keys
    reference/widgets.md    widget contract
    reference/motions.md    blender motion contract
    reference/assets.md     character/prop/set yaml
    reference/media.md      find/grab/fetch commands
    examples/script.md  examples/shots.md
  catalog/                  COMMON library, versioned
    characters/<id>/<v>/    item.yaml + .blend + thumb.png (+ face.png)
    props/<id>/<v>/  sets/<id>/<v>/  sfx/<id>/<v>/  music/<id>/<v>/
    widgets/<id>/<v>/       widget.tsx + item.yaml (props, defaults) + thumb.png
    motions/<id>/<v>/       motion.py + item.yaml (args) + thumb.png
    themes/<id>/<v>/
    INDEX.md  index.json    generated (agents get INDEX lines, not folders)
  projects/<p>/
    project.yaml            spec (format, seconds, language(s), style, tone, subtitles), mode ai|human, model/effort
    catalog.lock.yaml       pinned catalog versions (written on first use)
    idea.md research.yaml script.md shots.md design.yaml script.yaml voicefix.json
    custom/                 same shape as catalog/ (widgets, motions, props, characters, sets, sfx)
    media/  voices/  takes/  out/  qa/  lang/<l>/
    state.json              phases done, approved, running pid, model/effort, picks
    approvals/<id>.json     human-mode requests + answers (posts_ask_for_approval)
    logs/                   commands, ai calls, FULL transcripts (director + subagents) copied after each call
    build/                  cache (gitignored)
  data/
    feedback.db             global sqlite (project column)
  tests/
    baselines/_baseline _baseline_story _baseline_media
    golden/                 expected stills per catalog item
```
Gitignored: `.env`, `projects/*/build`, `projects/*/takes`, `projects/*/out`, `*.blend1`, `data/feedback.db`.

---

## 2. Pipeline: 4 phases, two modes (ai / human)

The base is v1's **4-phase director pipeline** (`direct.mjs`): story → build → qa → final. The old 11-stage pipeline (pipeline.mjs, contracts.mjs, `stages/*.json`, `pipeline.json`, approved stage hashes, the refine stage, `fixPlan`, `ai.*_model` step settings) was already dropped in v1 and is not ported in any form.

### The 4 phases (same as v1 direct)
1. **story**
   - Produces `research.yaml` (via the researcher), `script.md` and `shots.md`.
   - `idea.md` is written from the theme if missing.
   - The size gate stays: script.md ≥200 B, shots.md ≥500 B, with 2 re-asks.
   - Story forces opus on claude.
2. **build**
   - Steps: stager → design.yaml + script.yaml (`check` OK) → NEEDS → animator / blender / media (one of each) → `voice` → `take all` (drafts) → checker loop.
   - New code and assets go to `projects/<p>/custom`.
3. **qa**: grid review rounds, up to `max_rounds`. Each round sends the issues to the director, which fixes them and retakes.
   - v2 fixes: the retake after a QA fix is checked, and a phase that still fails is reported as failed, not marked done.
4. **final**
   - Renders `final --draft` (the pre-final) and stops at the approval gate (default on, as in v1).
   - Layers can be edited, then you approve.
   - Then the full final, `out/versions/vN`, and the language versions.

### VIDEO SPEC: always known, everywhere
`project.yaml` holds the spec. It is set at `posts new` (from flags, or defaults from `config/posts.config.yaml`):
```yaml
spec:
  format: portrait        # portrait 9:16 1080×1920 | landscape 16:9 1920×1080 | square 1080×1080
  seconds: [60, 90]       # target length range (≈ 90 s)
  language: pt            # spoken language; languages: [en, es] for versions
  style: story            # story | lesson | mix
  audience: general       # free text
  tone: "fun, acid humor" # free text (default from rules.direct)
  subtitles: karaoke
mode: ai                  # ai | human
```
- **Prompts:** the engine pastes a `VIDEO SPEC` block (format with pixel size, length range, language, style, tone) at the top of EVERY prompt: director, all subagents, QA, translate. (v1 only said "30-90 s" in idea.md, and its QA always said 9:16.)
- **Render, check, layout and timeline** read the spec from the same place. `check` warns outside the length range, and the director gets the scene seconds versus the target.
- **Changing the spec** mid-project marks the dependent phases stale.

### Two modes = the same AI pipeline
**ai mode** is v1 director behavior. The only human stop is the final pre-final approval (default on; turn it off with `--no-approval`).

**human mode** is the same pipeline, the same agents and the same prompts. In addition, every agent gets the tool **`posts_ask_for_approval(message, files[])`** and one extra rule: "after each minimal step, ask for approval with the result; on a change note, redo that step and ask again".

Minimal steps that ask:

| who | step | shows |
|---|---|---|
| researcher | facts | research.yaml summary |
| director | story idea pick | the 3 ideas + the chosen one |
| director | script.md | the file |
| director | shots.md | the file |
| stager | crew | lookdev crew photo, cast + voices, sets |
| stager | staging | contact sheet per scene |
| blender | each new asset | thumb.png (e.g. "flower" → flower.png) |
| blender | each motion | still |
| animator | each widget | still |
| media | each file | the image or clip |
| director | takes | each scene's take |
| director | qa fixes | the issue list |
| engine | pre-final | draft video (both modes) |

### `posts_ask_for_approval`: the human-in-the-loop tool
`engine/agents/approval-mcp.mjs` is a small stdio MCP server, registered for the director and every subagent in human mode.
- **Call:** `posts_ask_for_approval(message: "Flower asset for scene 3, ok?", files: ["projects/p/custom/props/flower/thumb.png"])`
- **What happens:**
  1. It writes `projects/<p>/approvals/<id>.json` (`{id, at, who, message, files, status: pending}`) and notifies the server.
  2. The UI shows the request live: who asked, the message, image/video/text previews, and the buttons **Approve** / **Change: <note>** / **Reject**.
  3. It blocks until answered, then returns `{approved: true}` or `{approved: false, note: "…"}` to the agent.
- **Answering from a terminal:** `posts answer <p> <id> ok | "note"`.
- **Long waits:** `MCP_TOOL_TIMEOUT` is set high so a human can take hours. If the session dies, the request stays pending, and on resume the agent gets the stored answer.
- **Logging:** every answer is saved, and change notes also become feedback rows of kind `human`, linked to the step. The learn loop can then turn repeated notes into RULES or INFO lines.
- **ai mode:** the tool is not registered, so there is zero overhead.

### Where you watch a run: `ai.view: ui | cli | both`
- `ui`: headless. The UI streams the transcript, tokens and approvals.
- `cli`: each AI call runs in a Claude window, as in v1 `ai.visible`.
- `both`: a window plus the UI stream.

Approvals always appear in the UI and can also be answered with `posts answer`. All three views use the same generated settings file (hooks plus the approval MCP).

### Run loop (v1 direct)
```
for phase in [story, build, qa, final] from first not done:
  if until passed: stop
  model, effort = reread project (pickModel, can change mid-run)
  prompt = VIDEO SPEC + common + role + refs + PREFS (+ approval rule if human)
  run phase (fresh session per phase; --note continues the same session)
  validate artifacts (size/check/length); missing → ask the agent up to 2x, else fail with full error
  mark done
final: draft → approval (UI) → full final
```
The v1 commands stay:
- `--fix "…"` (build note, clears qa/final);
- `--redo <phase> [--note]` (REVISION vs REWRITE);
- `--until`;
- `--approve` (also the UI button).

---

## 3. Agents (subagent distribution)
Rule (kept from v1): at most ONE subagent of each kind. Each gets its whole list in one message; more work goes through SendMessage to the same id. Subagents exist only when the CLI is claude.

| role | model / effort | tools | phase | input | output |
|---|---|---|---|---|---|
| director | opus (story) / project model | Read Write Edit Bash WebSearch WebFetch Agent SendMessage | all 4 | idea, user rules | script.md, shots.md, dispatch, fixes |
| researcher | haiku / low | WebSearch WebFetch Write | story | ALL questions | research.yaml (facts with sources) |
| stager | opus / low | Bash Read Write Edit | build | shots.md | design.yaml + script.yaml passing check, NEEDS list |
| animator | opus / low | Bash Read Write Edit | build | ALL widget needs | custom/widgets/*.tsx + still |
| blender | opus / low (+ Blender MCP) | Bash Read Write Edit | build | ALL motions + assets | custom/motions/*.py, custom/props… + stills |
| media | haiku / low | Bash Read WebSearch WebFetch | build | ALL media ids | media/ + research.yaml media (by command) |
| checker | sonnet / low | Bash Read | build, qa | ALL takes | `scene/take: OK \| problem (at Xs)` |
| curator | opus / medium | Bash Read Write Edit | dream only | one candidate item | parametrized catalog item + golden still |

v1's separate `qa.mjs` reviewer is merged into checker: the qa phase sends it grids, and the per-take check sends it frames. One manual covers both.

The user's PREFS (`rules.all` + `rules.direct`) go last into the director, stager, animator and blender prompts (as in v1). Researcher, media and checker do not get them.

### Prompt assembly (engine/agents/prompt.mjs)
```
prompt(role) = VIDEO SPEC + common.md + agents/<role>.md + refs(role) + PREFS(role) + project facts (paths, scenes) + [human mode: approval rule]
```
- No agent Reads a manual; everything is pasted.
- `<project>` and `<role>` are replaced.
- Size is printed in the log (budget per role).

### .md distribution (who gets what)

| file | director | researcher | stager | animator | blender | media | checker | curator |
|---|---|---|---|---|---|---|---|---|
| common.md | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| <role>.md (JOB/FAST PATH/RULES/INFO) | own | own | own | own | own | own | own | own |
| reference/keys.md | build only | | ✓ | | | | | |
| reference/widgets.md | | | | ✓ | | | | ✓ |
| reference/motions.md | | | | | ✓ | | | ✓ |
| reference/assets.md | | | | | ✓ | | | ✓ |
| reference/media.md | | | | | | ✓ | | |
| examples/script.md + shots.md | story only | | | | | | | |
| catalog/INDEX.md (lines) | story | | ✓ | names only | ✓ | | | ✓ |

Human docs: `README.md` only (overview, install, basic usage). USAGE.md, agentinfo.yaml, create_animation.md and create_asset.md disappear; their content moves into the files above.

### What each manual looks like

**agents/common.md**
```
IMPORTANT: take the direct path. be fast. if your task is X, do X. if you hit problems, finish, then report with feedback.
- project folder: projects/<project>/. write only the files your JOB names. new code/assets → projects/<project>/custom/
- engine/ is off limits. missing info → best guess, then feedback gap.
- commands: node posts.mjs check|scenes|still|lib|feedback <args>
- write files with the Write tool (no heredoc). long output: | tail -20
- reply: 1-3 lines
- feedback (one line per problem, before you finish):
  node posts.mjs feedback gap|bug|idea "<what> because <why>"
```

**agents/<role>.md** (same 4 sections for every role)
```
# stager
JOB: shots.md → design.yaml + script.yaml that pass `check`. Do not build anything.
FAST PATH:
1. read shots.md, script.md (once)
2. cast/sets/props: lib <words> → ids
3. write design.yaml, script.yaml → check → fix until OK
4. reply: OK + NEEDS list
RULES:
- nobody stands still (walk, hold/drop, do, point); ≥2 background movers; camera always moves
- pictures: key picture big (~60%), max 2 per beat, no overlap, never on faces/subtitles, hide: old ones
- portrait 9:16: place = fractions of 1080×1920
- charts as spot scenes (media: + actor: left|right); first shot shows actor + props
- spoken lines exact; missing widget/motion → NEEDS: widget <name> / motion <name> + the line to add
- re-stage: change only the named takes
INFO (you may need — grows from feedback, do not look it up):
- …
```

### INFO starting content (from agentinfo.yaml + feedback #12 #13)
- **all**
  - scene seconds: `posts scenes <p>`
  - write files with Write; long output `| tail -20`
- **director**
  - subagents: one of each, full list per message, more = SendMessage
  - built-in widgets: text bullets bar line stat tokens matrix heatmap formula flow code image video atoms arrow (+ project custom)
- **stager**
  - people/places/props: `posts lib <words>` (`--type character|prop|set`)
  - media ids = `media:` keys of research.yaml
  - character look is not your job
  - example full script: `tests/baselines/_baseline_story/script.yaml`
  - portrait 9:16 1080×1920 (#13)
- **animator**
  - widget = `custom/widgets/<name>.tsx`; args `{width, height, props, theme}`
  - full frame = `useVideoConfig()` (#12)
  - theme: chalk / accent / accent2 / board
  - `useCurrentFrame()` = frames since shown; spring/interpolate
  - auto-registered by filename
  - a picture next to it = a separate image item
  - data from the director, else grep one fact
  - test: check, then `still --scene --beat`
- **blender**
  - motion = `custom/motions/<name>.py` + `custom: {name: {args}}`
  - scope: bpy, math, Vector, kit, ta, ARGS, P, sc, N, FPS, rigs, props
  - P: talk / gestures / walks / shots
  - ta functions; kit functions; `_hand()`
  - frames 1..N, +z up, camera looks +y
  - a missing prop → add it from the library
  - asset flow: lib → asset new → yaml → build → thumb
- **media**
  - files land in `media/`; research.yaml is written by the command
  - `grab <n>` uses the last find; sfx: add 'sfx'; posters: `--source tmdb`
  - Read the file once
- **researcher**: write only the named yaml; schema
- **checker**
  - ffmpeg frame command
  - takes at `takes/<scene>/take-N.mp4`, newest N
- **curator**: (new) parametrize hardcoded text/colors/numbers into props with defaults; keep the origin output identical

---

## 4. Feedback module (core)
**Store:** `data/feedback.db` (node:sqlite)
```
feedback(id, at, run_id, project, who, kind, text, file, handled 0/1, resolution)
  kind: gap | bug | idea | lookup (auto, hook) | human (you, from UI)
  resolution: info:<role> | fix:<commit> | wontfix
```

**Commands** (`posts feedback …`):
- `"<text>"`
- `gap|bug|idea "<text>"`
- `list [--project] [--who] [--kind] [--all]`
- `done <ids> [--as info:<role>|fix:<sha>|wontfix]`
- `undone <ids>`
- `stats` (lookups per role per run, tokens read: v1 waste.mjs built in)
- `learn`

**Hook** (written by the engine into every session's settings, director windows included, so there are no `--settings` override bugs): on PostToolUse of a Read / Grep / Glob / Bash that touches `engine/` or `agents/`, it
1. inserts a `lookup` row;
2. returns `additionalContext`: "WARNING: engine/ is off limits. Check your INFO. If it was missing, report with feedback gap." It warns only, never blocks.

**Logs:** after each AI call, the director transcript and subagent transcripts (with meta) are copied to `projects/<p>/logs/ai/`. The run_id links them to feedback rows.

**Learn loop** (`posts feedback learn`):
1. Groups open gap and lookup rows by role.
2. Reads the matching transcript snippets.
3. Proposes INFO lines (an AI call, cheap model).
4. Shows the diff to `agents/<role>.md` INFO.
5. You accept, and they are marked `done --as info:<role>`.

**UI:** a Feedback panel (list, filter, mark done) and a "report" button on every project (kind human).

---

## 5. Catalog, project custom, dream
- **Resolution:** a project's `custom/<type>/<id>` is used first, then `catalog/<type>/<id>/<pinned v>`.
- **Lockfile:** on first use the latest version is pinned in `catalog.lock.yaml`. Old projects never break. `posts catalog upgrade <p> [<id>]` re-pins on purpose (after a golden check).
- **Built-in widgets and motions** live in the catalog as v1 items, so there is one resolver and no special-casing.
- **Agents create freely** in `projects/<p>/custom`. They never write to `catalog/`.
- **`posts dream [--dry] [--project p]`** (human command, run later):
  1. Scans every project's `custom/` for items with no `promoted:` mark.
  2. Groups duplicates and near-duplicates across projects (same name or hash).
  3. Lists the candidates. You pick which ones.
  4. For each pick, the curator agent:
     - parametrizes it (hardcoded text, colors and numbers become props/args with the origin values as defaults);
     - writes `item.yaml` (version, origin project, props, tags in English and Portuguese, license/source);
     - writes a thumb;
     - writes a golden still of the origin usage and compares it with the origin render (must match).
  5. The item is written to `catalog/<type>/<id>/<v+1>/`, the origin custom item gets `promoted: <id>@<v>`, and the catalog INDEX is rebuilt.
  6. Each promoted item is committed separately in git.

---

## 5b. UI: a control center (`posts ui`, http://localhost:4747)
The UI never renders anything itself: every action runs a CLI job (kept from v1). One job per project, and Stop kills the whole process tree.

**Dashboard** (home): one card per project.
- Shows: phase bar (story / build / qa / final), running or idle (by pid), mode, spec (format, length, language), pending approvals (badge), last error, disk used, cost and tokens of the last run, a feedback count.
- Global health:
  - free disk (warns below 2 GB, which v1 also required);
  - size of the cache, takes and versions per project, with **Clean** buttons;
  - Blender / ffmpeg / claude / phonon found;
  - API keys set (`keySet` booleans only).
- Buttons: **New video** (theme, mode, spec, model) and **Dream**.

**Approvals inbox:** every pending `posts_ask_for_approval` across projects, live, with previews and Approve / Change / Reject.

**Project page** (each project on its own):
- Run controls: start / continue / stop, model and effort (re-read each phase), mode switch, spec editor, `--fix` note, redo phase.
- Story: research, script.md and shots.md, viewable and editable.
- Cast & crew: lookdev photo, cast with voice picker, sets, props.
- Takes as they appear, with pick and retake (note).
- Layers: slots with preview/play and swap, voice lines with `say` edit and "another take", "Update preview".
- QA rounds, final + versions, language versions.
- The live transcript (director + subagents) with tokens.
- The project's feedback.
- The project's custom items, each with a "promote" mark.

**Dream:**
1. Lists unpromoted custom items from every project (duplicates grouped), each with a thumb or still.
2. You select some and run.
3. The curator's results come back through the approvals inbox (a golden still compare for each).

**Gallery:** all finals, language versions, srt.

**Assets:** catalog browser (versions, thumbs, which projects pin each one), user files, upload (fixes the v1 bug: an upload now runs `add`).

**Feedback:** all rows with filters by project, role and kind; mark done / resolution; **Learn** runs the learn loop and shows the INFO diffs to accept.

**Settings:** generated from the config SCHEMA (as in v1), including `rules.*`, `ai.view` and the default spec.

---

## 6. Basic usage (README)
```
posts new <p> --theme "…" [--mode ai|human] [--format portrait|landscape|square] [--seconds 60-90] [--lang pt]
posts run <p> [--until story|build|qa|final] [--model claude/opus] [--effort low] [--no-approval]
posts approve <p>                      # pre-final → final
posts answer <p> <id> ok | "note"      # answer a pending approval from a terminal
posts fix <p> "…"                      # AI changes takes, clears qa/final
posts redo <p> <phase> [--note "…"]
posts still <p> --scene s [--beat n]   # one frame, seconds
posts take <p> all|<scene> · pick · final [--draft] [--lang]
posts lib <words> · media find|grab|fetch|add
posts feedback list|done|stats|learn
posts dream [--dry]
posts ui                               # http://localhost:4747
posts test                             # baselines + golden catalog stills
```

---

## 7. Keep from v1 (strong points, rebuilt the same way)
1. **Layers:** one Remotion composite over cached Blender plates. Music, sfx, pictures, clips and widgets change without re-rendering actors; a voice change re-renders lip sync. The `dirty` flag drives "Update preview".
2. **Takes:** take n gets seed `base + 1000·(n-1)`; an identical hash is re-picked instead of re-rendered; the newest is auto-picked and `pick` overrides; drafts render at 0.5 scale with 4 samples.
3. **Final versions:** every final goes to `out/versions/vN` with `version.json` (picks, QA round); a matching signature reuses the previous version.
4. **voicefix.json:** per-line `as`/`redo` and per-word pronunciation fix the audio only, so subtitles and the script hash don't change.
5. **Comment-keeping YAML edits** (`parseDocument`) for every write; UI script edits only under `scenes.*`.
6. **Runs started anywhere** (CLI, UI, scheduler) are visible in the UI through `state.running.pid` and a log tail by offset. One job per project (409 when busy). Stop kills the whole process tree.
7. **Model and effort are re-read each phase.** Story forces opus on claude. The saved project model is reused on continue.
8. **Story checks:** the size gate with 2 re-asks; REVISION (continue the same session) vs REWRITE.
9. **QA rounds** are tied to the current picks signature; `fail_on: high`; `max_rounds`; issues carry a fix type and severity.
10. **Media:** `fetch` (direct file or yt-dlp with `--from/--to`), `find`/`grab` (numbered, last search kept), `reuse` across projects, credit warnings, "Fonte:" shown on screen.
11. **User assets:** kind from the extension, models decimated into props, `usage()` hints, credit and license.
12. **Languages** as sub-projects in `lang/<l>/` with fit vs own timing and `fit_max_tempo`.
13. **Cast & crew UI:** lookdev photos, voice picker (phonon/gradium by language), takes appearing live, layer slots with preview/play.
14. **Secrets:** the API exposes `keySet` booleans only; `/files` is restricted to allowed roots, with Range requests and mtime cache-busting.
15. **Claude runner:** the lean system prompt, `--strict-mcp-config`, sessions with resume and a fresh fallback, `MAX_MCP_OUTPUT_TOKENS`, full transcripts with per-tool timing and cost.
16. **Baselines** are the regression suite (`test`), plus golden stills in v2.
17. **User taste in config** (`rules.direct`), pasted last.
18. **Verbose errors forwarded, always.**
19. The engine rules in section 9 (timeline, subtitles, voice, plates, actors, cameras).

## 8. Remove (do not port)
- The whole old 11-stage pipeline and everything that serves it:
  - `pipeline.mjs`, `contracts.mjs`, `stages/*.json`, `pipeline.json`;
  - stage approval hashes, the refine stage, `handoff`;
  - `auto.mjs`, `fixPlan`, run.bat mode `auto`;
  - the `ai.*_model` "step 3/4/5" settings;
  - the old stage-name mapping (extra, postscript).
- Stale CLI messages (`research`, `approve`, `new`, `script`, `handoff`) and the duplicate `/direct` POST route.
- Every `.bak*` file (git replaces them) and `assets/_tests/`.
- USAGE.md, agentinfo.yaml, create_animation.md, create_asset.md (moved into `agents/`).
- The shared `custom/` folder and project widgets inside `video/src/widgets` (they go per project).
- The `noApproval` UI remnant (the pre-final approval is saved in `state.json`).
- Publishing stubs (rebuild only when real OAuth exists).
- The scheduler (schedule.mjs, schedule.bat, the schedule API): dropped.
- The other AI CLIs (agy, little-coder, gemini, codex): dropped. v2 is Claude only, behind an `engine/agents/adapter.mjs` interface (run, resume, transcript, cost) so another CLI can be added later.
- The v1 `ai.visible` setting and `POSTS_AI_INTERACTIVE` are replaced by `ai.view: ui | cli | both` (see section 2).
- The stale `package.json` scripts that point to `video/scripts/`.
- The `ai.*_model` settings and the `tts.speaker` setting, which nothing reads.
- Project-specific code in the core:
  - research ids hard-coded in script.mjs (`fossil_leaf_photo`, `tlou_hbo_poster` …);
  - hard-coded custom widget lists and enums;
  - widgets that pass check but never render (deathscompare, japanmap, caurisbars, hotplanet, fossiltime).

## 9. v1 business rules to port (engine)
Pipeline and director (from the director review):
- **Project name:** slug of the theme (accents stripped, words longer than 2 letters, first 4).
- **Default idea.md text:** "A short (30-90 s) video, fun and clear".
- **story prompt:** 3 visual ideas, pick one → screenplay → shots.md GLOBAL block (cast, places, props, sounds, media, mood, each marked exists/make/download/adapt) → every take: camera, blocking, actions while talking and listening, background action, exact line, the word each action starts on, sounds, intent, walk paths, ≥2 background movers, the EMPTY area for each picture, a fallback for risky ideas.
- **build:** re-read the story files (the user may have edited them) → stager → NEEDS to animator/blender → media (one at a time) → `voice` → `take all` → checker loop. If script.yaml can't express a take, extend the tool rather than drop the idea.
- **QA:** a round JSON (cut to 6000 characters) goes to the director with "fix what is right, ignore deliberate choices".
- **`--fix`:** the user's note → fresh build session → check + take all → clears qa/final/approved.
- **Checker** looks for: framing, faces, actions, readability, broken textures, cut people, floating objects, black frames.

Bugs found in v1 to fix:
- the take after a QA fix is never checked;
- QA is marked done even when it still fails;
- the header says one session per run, but each phase starts fresh;
- the text widget clips its last character;
- uploads stay in `.incoming` and are never indexed.

### Engine rules to port, with the v1 file as the spec
**Config** (config.mjs): priority is default < posts.config.yaml < design.yaml < script.yaml. An invalid value falls back to the default with a warning. `changed(sec)` feeds the hashes. Defaults:
- fps 30, karaoke subtitles, pace 1
- timing gap 0.25 / lead 0.35 / tail 0.6 / min_beat 1.2 / enter 2 / exit 2 / point 1–4 / camera 0.9
- audio music 0.06 / duck 12 dB / fades 1 and 1.5 / sfx 0.5 / sfx duck 6 / ramp 8 frames
- render samples 16 / draft 4 @ 0.5
- tts words_per_sec 2.6

**Formats:** portrait 1080×1920, landscape 1920×1080, square 1080×1080.
- Encoding: h264, JPEG frames at 80 (draft) / 90 (final), GPU, concurrency 75%, preset veryfast (draft) / fast (final).
- Remotion is bundled once per process, and `build/` is served with byte ranges.

**script.yaml schema** (script.mjs, catalog.mjs):
- Scene types: title, board, slide, presenter, set, media. Board scenes only work in lesson style.
- Per-type keys: cast / props / traffic / clock / screen only in set scenes; fit / from / to / volume / loop / zoom only in media scenes.
- A spot scene is a media scene with `actor: left|right`.
- Beats:
  - a plain string means `say`
  - `when` must be a word of the line
  - `who` carries over between beats
  - a cast member who is not in the scene speaks as a voice-over
  - `do` needs a body
- Items: exactly one widget key; `{id}` alone means image/video; `change/point/tap/hide/arrow/camera` must refer to items shown earlier.
- Did-you-mean suggestions use Levenshtein distance ≤ max(2, len/3).
- texFriendly keeps LaTeX backslashes.

**Timeline** (timeline.mjs):
- scene start: lead, or the entry walk time − 0.6 s
- beat = speech + gap + wait; a silent beat lasts its clip length or min_beat
- `when` matches a word prefix, else the word's proportional position
- points extend the beat to act + 1.2 s
- items fade at max(end of the last line that used them, from + 2.5 s)
- auto-place picks the first spot with overlap < 0.12; a lone item gets the full area
- auto set camera: wide → over/medium when the speaker changes → close on the same speaker's 3rd beat
- marks: an item means stand 0.9 m in front of it; a cast member means ±0.8 m beside them
- actions fire at act + 1, since Blender frames start at 1

**Subtitles:**
- A cue is at most 26 characters (40 in landscape). It never ends on a glue word, and a sentence end always starts a new cue.
- TTS word times are used only when their word count matches the line; otherwise words are spread with pauses of 5 after `.!?` and 2.5 after `,;:`.
- Text colour comes from the plate brightness band (≥25% brighter than 165 → dark text).
- Position 0.79·H, Montserrat 800, current word in the accent colour, scaled ×1.06. An `.srt` is always written.
- **v2 adds:** per-speaker colour, which replaces the accent for that speaker's cues.

**Voice:**
- provider contract `synth(jobs) → [{duration, words}]`
- cache `sha1(provider, cfg, text)`; v2 fixes the missing temperature / quant / gradium_model in the key
- trim silent tails (6% of peak, plus an 80 ms margin)
- `fit` timing: atempo up to ×1.35
- `redo` seed = + 7919·redo
- lip sync: RMS at the 90th percentile → 0 / 0.55 / 1, no single-frame flicker, an open/half/closed rhythm on long open stretches, CONSTANT keys
- providers: phonon (one Python process, `duration_delta`), gradium (WAV header patch, retries, 4 lines at a time), sapi, none (estimated duration)
- v1 silently swapped phonon for gradium; v2 makes this explicit

**Plates and takes:**
- plate hash = plan + script fingerprint + scale + samples + render settings
- v2 adds the custom motions, imported models and character.py to the fingerprint (v1 missed them)
- things outside the plan (music, sfx, subtitles, widgets, images) never re-render Blender
- 2 Blender processes in parallel; a run that exits 0 but printed a Traceback is a failure
- the take hash now includes sfx (v1 missed it)
- 2 GB free disk is required

**Widgets:**
- props `{width, height, props, prev, since, theme}`; `change` blends from `prev`; items fade out over 8 frames
- registered via require.context over the catalog-resolved and project custom folders, with no core edit
- the number format follows the language (v1 was pt-BR only), and years are not given thousands separators

**Blender actors** (port teacher_anim, build_set, build_shot and kit as they are):
- ta functions return their end frame, so calls chain
- walks at 0.7–1 m/s; speakers face 45% toward the audience; listeners look at the speaker; idle breathing after 30 silent frames
- hold uses a Child Of constraint on `hand.L`; v2 adds walking to the prop first and dropping it to the floor
- shot lenses: wide 24, two 35, medium 50, close 85, over 45; close/medium at a ±24° 3/4 angle
- camera fixes: fit_room, best_view, clear_view, follow walkers, push / pullback / insert, CONSTANT cuts, a head-in-frame warning
- lighting presets
- custom hooks run with all locals + ARGS
- idle motion uses a seeded hash, fixing v1's PYTHONHASHSEED non-determinism

**Assets:**
- Library schemas: character look enums, prop parts/shapes/pivots/model import (decimated above 8000 faces), sets (items, marks).
- Build hash plus thumb sizes (character 384×640 + face, set 768×512, prop 512×512).
- Lookdev at 540×960.
- Templates won't build while their description is still the placeholder.
- The sfx library is generated with lavfi at −20 dB.
- In v2 all of this sits behind the catalog resolver.

**check:**
- fails when a research image or video is never shown; v2 also counts `photo:`, `logo:`, `inset:`, `screen:` and `{id}` uses, which v1 missed
- fails when a set scene has nothing on screen for more than 3 s
- v2 adds a length check (min/max seconds)
- warnings: board full, point too soon, long code lines, credits

**Media:** probe cache by mtime and size. fetch writes YAML flow style. "Fonte:" is translated per language (v1 hard-coded it).

**Translation:** only non-KEEP strings are sent to the AI; rebuilt when its hash changes; voices mapped by gender and rank. v2 gives each `fit` language its own plates (v1 overwrote the source plates through the junction).

**v1 bugs that v2 must not repeat:**
- render settings that change hashes but nothing reads (`POSTS_CONFIG`);
- the prop colour hack that only recolours `#c0392b`;
- the guide promising hold walks that the code never did.

## 10. New in v2 (from the todo)
- `still` renders only its own frame.
- Subtitle color per speaker (narrator too): `design.yaml cast.<id>.color`, defaults from the theme, karaoke + srt, UI Cast panel.
- Better picture rules (stager + director): framing a poster / article / photo (fit, zoom, crop), and when to use a spot scene vs an on-screen item.
- Length enforced: `min_seconds`/`max_seconds` in the prompts, and check warns.
- Logs kept in each project.

## 11. Build order
1. Skeleton, git, config, `project.yaml`/state, logs, verbose errors.
2. Catalog resolver + lockfile + index; port the v1 assets as v1 items.
3. Feedback module + hook + log copy (before any agent runs).
4. Agents: manuals + prompt assembly + claude runner + sessions.
5. Engine: script schema/check/timeline → voice → blender plates → remotion composite/widgets → takes/final/versions → subtitles (per speaker).
6. Pipeline: 4 phases + VIDEO SPEC (ai mode first), then the approval MCP + human mode.
7. Server + UI (dashboard and health, approvals inbox, project page, dream, feedback, gallery, assets, settings).
8. QA/checker, languages.
9. `dream` + curator + golden tests.

## Verification
- `posts test`: the 3 baselines render a sheet, and the golden catalog stills match.
- No file in v2 references stages, contracts or pipeline.json (grep).
- One ai-mode video end to end: `feedback stats` shows fewer lookups than v1 (animator ~250k, blender ~260k, stager ~150k tokens read).
- One human-mode video:
  - every minimal step shows in the UI approvals inbox (the flower asset → its thumb);
  - Change redoes that step only;
  - the answer survives a session restart;
  - `posts answer` works from a terminal.
- VIDEO SPEC: a landscape ~45 s project renders at 1920×1080, every prompt log shows the spec block, and check warns when the length is off.
- The dashboard shows disk, phase, running state and approvals for every project; Clean and Dream work from it.
- Reading `engine/` produces a warning and a lookup row.
- `projects/<p>/logs` holds every transcript.
- `dream --dry` lists the test-project widgets; promoting one changes nothing in the origin project's render, and an old project still renders on its pinned version.
