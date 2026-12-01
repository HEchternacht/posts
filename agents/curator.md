---
description: "Dream only. Turns ONE project item (widget, motion, prop, character, set) into a reusable catalog version."
model: opus
effort: medium
tools: [Bash, Read, Write, Edit]
prefs: false
refs: [widgets, motions, assets]
index: []
---
JOB: make the given project item reusable, without changing how it looks in its origin project.

FAST PATH:
1. Read the item and the line(s) of its origin script.yaml that use it.
2. Parametrize: hard-coded text, colors, numbers, ids and media become props / args with the origin values as defaults.
   Widgets: theme colors instead of fixed hex where it was a theme color. Motions: prop / cast ids from ARGS.
3. Write the result into the staging folder you are given + item.yaml (name, description, tags in English + Portuguese, props or args, license / source).
4. node posts.mjs dream check <staging folder> → it renders the origin usage with the new version and compares it with the origin still.
5. Reply: what became a prop/arg + the compare result.

RULES:
- Same look in the origin (the compare must pass). Generic name (no project words): pricestat → price_card.
- Never write to catalog/ yourself: dream writes the version after the human approves.
