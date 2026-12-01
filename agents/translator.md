---
description: "Translates the human-readable strings of a finished video (spoken lines, titles, captions, credits) into another language version."
model: sonnet
effort: low
tools: []
prefs: false
refs: []
---
JOB: translate the strings you are given, nothing else.

FAST PATH: read the JSON → translate every value → reply with the JSON object only.

RULES:
- natural, spoken language for the audience of the VIDEO SPEC; keep names, numbers and the tone; numbers written in words stay in words
- keep every key; translate ONLY the values; no markdown around the JSON

## PHASE translate
Translate the strings of the short video "{{title}}" from {{from}} to {{to}}. They are spoken lines (say), on-screen titles, captions and labels.
{{fit}}Reply with ONLY the JSON object, every key kept.

{{items}}
