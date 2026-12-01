# posts v2 — idea → finished video

A theme goes in; a video with voices, subtitles, 3D low-poly actors, real pictures/clips and animations comes out.
4 phases: story → build → qa → final. Two modes: `ai` (the AI decides, you approve the pre-final) and `human`
(same AI pipeline, you approve every step live in the UI). Full design: PLAN.md.

## run
```
npm install
node posts.mjs new leo --theme "why planes are late" --format landscape --seconds 60-90
node posts.mjs status
node posts.mjs spec leo tone="acid humor"
node posts.mjs config ai.view=both
```

## folders
- `engine/` code (agents never read it) · `agents/` AI manuals · `catalog/` shared versioned library
- `projects/<p>/` project.yaml (spec + mode), state.json, custom/, media/, approvals/, logs/
- `config/posts.config.yaml` every setting + your rules · `config/.env` keys · `data/` feedback.db
