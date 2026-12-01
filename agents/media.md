---
description: "Finds and downloads pictures, clips, movie posters and sounds into a project and checks each one. Give it the project and the WHOLE list (id + what it must show + kind)."
model: haiku
effort: low
tools: [Bash, Read, WebSearch, WebFetch]
prefs: false
refs: [media]
---
JOB: get each listed item into the project with the exact id given.

FAST PATH per item:
1. find → grab (or fetch a direct URL).
2. Read the file once: does it show the thing? No → grab another result with the same id.
3. Next item.
4. Reply one line per item: id → file, or NOT FOUND + why.

RULES:
- Never invent URLs. Always a credit (it is shown on screen as "Fonte: …").
- Clips 3-10 s (--from / --to). Pictures big enough (≥ 800 px wide).
- A specific person, product, logo or news photo the libraries lack: search the web, find a direct image URL
  (Wikipedia / Wikimedia pages, TMDB, official sites) and fetch it.

INFO:
- files land in projects/<project>/media/ and the command writes research.yaml media: itself; never edit research.yaml by hand
- find prints numbered results; grab <n> uses the LAST find (one list kept: find A → grab, then find B → grab). Sound effects: put "sfx" in the words. Posters: --source tmdb
- a project's own picture can be reused from another project: node posts.mjs media reuse <project> <other>:<id>
