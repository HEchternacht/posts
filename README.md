# posts v2 — idea → finished video

A theme goes in; a video with voices, subtitles, 3D low-poly actors, real pictures/clips and animations comes out.
4 phases: story → build → qa → final. Two modes: `ai` (the AI decides, you approve the pre-final) and `human`
(same AI pipeline, you approve every step live in the studio). Full design: PLAN.md.

## install
```
npm install                      # Node 24+. Blender 5.1+ (or BLENDER=<blender.exe>), Claude Code on PATH
node posts.mjs ui                # the studio: http://localhost:4747
```
Keys go in `config/.env` (GRADIUM_API_KEY, TMDB_KEY, PEXELS_KEY …); the studio only shows whether each is set.

## basic usage
```
node posts.mjs enhance "<theme + instructions>" [--lang pt] [--seconds 45]   # the AI expands your brief (keeps all you wrote); UI: ✨ enhance
node posts.mjs new <p> --theme "…" [--mode ai|human] [--format portrait|landscape|square] [--seconds 45 (= 38-52) | 60-90] [--lang pt] [--languages en,es]
node posts.mjs run <p> [--until story|build|qa|final] [--model claude/opus] [--effort low] [--no-approval]
node posts.mjs approve <p>                      # pre-final → final
node posts.mjs answer <p> <id> ok | "note"      # answer a pending approval from a terminal (or in the studio)
node posts.mjs fix <p> "…"                      # the AI changes the takes; QA and final run again
node posts.mjs redo <p> <phase> [--note "…"]    # story + note = revise, story alone = rewrite
node posts.mjs stop <p> · status · spec <p> key=value · config section.key=value
node posts.mjs still <p> --scene s [--beat n]   # one frame, seconds
node posts.mjs voice <p> · reword <p> <n> "words" · revoice <p> <n> [--as "…"|--again] · pronounce <p> <word> "sounds like"   # UI tab "lines": listen + edit
node posts.mjs verdict <p> <scene>/take-<n> OK|"problems" · verdict <p> --open   # the checker gate
node posts.mjs take <p> all|<scene> · retake · pick · final [--draft] · lang <p> · qa <p> · storage <p>
node posts.mjs lib <words> · media find|grab|fetch|reuse|list|add · sfx · fx
node posts.mjs feedback list|done|stats         # what the agents and you reported
node posts.mjs report <p> [--json]              # time, tokens, cost, agents + subagents (errors, retries, rework), feedback; UI tab "report"
node posts.mjs dream promote|feedback|both [--dry]   # an opus session: promote custom items to the catalog / fix the feedback
node posts.mjs test [--check]                   # the baselines (tests/baselines) · npm test = unit tests
```
`node posts.mjs help` lists every command.

## folders
- `engine/` code (agents never read it) · `agents/` AI manuals, pasted into the prompts · `ui/` the studio
- `catalog/<kind>/<id>/<v>/` the shared versioned library · `projects/<p>/catalog.lock.yaml` the versions it uses
- `projects/<p>/` project.yaml (VIDEO SPEC + mode), state.json, idea/script/shots.md, design/script.yaml, custom/, media/,
  approvals/, takes/, out/ (finals + versions/vN), lang/<l>/, logs/ (every command, AI transcript, run.log)
- `config/posts.config.yaml` every setting + your rules (pasted last into the prompts) · `data/feedback.db`
