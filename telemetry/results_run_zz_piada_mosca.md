# run zz_piada_mosca — e2e #1 (ai mode, ~10 s, pt-BR joke)

Status: IN PROGRESS (dream feedback running; then fix → QA → pre-final → final → dream promote)

## Ask
~10 s, ≥2 takes, 2 actors, 5 props, 2 scenes, pt-BR joke ("garçom, tem uma mosca na minha sopa"), pictures + sfx, ai mode,
`--view both` (Claude window + UI). Then dream feedback, then dream promote. Report: time, tokens, feedback, agents/subagents rework.

## Timeline
| step | result |
|---|---|
| attempt 0 | `--view both` window spawn died: ENAMETOOLONG (78k-char inline `--agents`). Fixed: manuals written to `<base>.<agent>.manual.md`, inline JSON only points to them; winclaude writes the error to the exit file so posts never waits forever. |
| attempt 0b | interactive `claude` rejects an `--agents` file path (only with `-p`). Fixed: back to inline JSON (pointers, small). |
| attempt 0c | window said "Transcript saving is off — inherited CLAUDE_CODE_CHILD_SESSION" → no transcripts for the report. Fixed: PARENT_VARS strips every parent Claude Code session var. Run restarted (aborted project kept in scratchpad). |
| story | 2m31s opus — ok |
| build | 8m14s sonnet — 2 scenes (s1, s2), ≥2 takes each, 3 images, sfx pop/whoosh/applause/ding. Custom: props fly/menu/soup_bowl/spoon, motions door_swing/fly_buzz/lamp_sway, widgets insect_eaters/wingbeat_stat |
| qa | 3 rounds: 6 / 5 / 6 issues → phase failed (fail_on high), run stopped. Length 13.9 s vs spec 8–12 s |

## Problems found (and fix)
1. **Every picture/chart/number tiny** (human feedback #69, bug #70). Root cause: set-scene items were drawn inside the overlay strip (`LAYOUT.overlay` h .26) and pictures were mapped again through `LAYOUT.pictures`. → dream 41cde75: `place` = fractions of the whole frame; manuals say big key pictures. Manuals now give every size as % of the frame (dd9fd65).
2. **Director finished QA with known open problems** ("the checker found problems and I did not fix them"). → ffd77c3: director/common manuals: every checker/reviewer problem is fixed (work around it), feedback says how it was fixed in this run.
3. **Missing sounds** (fly buzz, laugh / ba-dum-tss) — feedback #68 → to redo in the `fix` step.
4. **Length 13.9 s over spec** → dream 8be0d29: `check` prints total = speech + pauses, how to shorten; script `gap:`.
5. Dream's Edit tool wrote CRLF (whole-file diffs) → dream 7b05670 restored LF; `.gitattributes` added (`eol=lf`).
6. Report tool bugs found while babysitting (Grep path ignored, finished window shown "running", baseline read counted as rework) → cd2ef8f.

## Dream feedback commits (so far)
41cde75 place = frame fractions (#70 #69 #62 #64) · 9b5cb4f license once (#59) · 7b05670 LF · a95f3d8 find/grab (#60) ·
ecddbe4 still per scene/beat files (#63) · bbd3035 subtitles never faint (#66) · 8be0d29 gap + length in check (#65 #58)

## Telemetry so far (`node posts.mjs report zz_piada_mosca`)
time 14m47s wall · 13m42s in AI calls · tokens in 2.15M (fresh 270k) out 50k · 6 subagent runs · 152 tool calls · 0 errors ·
0 retries · 3 rework · check x13 · feedback 21

## Dream feedback — done
21 open rows → 12 commits (dd9fd65..3d0d5b8), npm test 51/51, baselines check OK. Extra commits after it:
0e4d2b4 point: in set scenes (#57 #53) · 66823d2 blender manual scenes/props (#61) · 108e232 director: still+checker before take,
named sounds downloaded not swapped (#67 #68) · 8ed19a9 researcher sourcing (#50 #51 #54) · 3d0d5b8 idea.md wins over prefs (#55).
My changes after it: 9085c43 .gitattributes eol=lf + renormalize · 8af438a dream JOB line per scope + classify each feedback row
(instructions | engine | both | one-off) · 8e19694 length room (--seconds 45 = 38–52, never cut words / add filler).

## fix step (director-fix, sonnet, window session ced39f9a)
Note: sounds named by the story (fly buzz, rimshot/laugh), BIG items in % of frame, 8–12 s, fix every QA/checker point.
Observations while babysitting:
- director ran media find itself (3 finds chained) instead of the media subagent; first grab used the wrong list and a junk id "x",
  then it guessed `media drop` and cleaned research.yaml by hand → rework.
- animator filed feedback in the new format: "…; fixed here by sizing text with useVideoConfig().height" ✔ (new manual rule works).
- **fix ended with an open problem**: "s2 take 6 retaken without re-checking" — the manual rule alone did not hold.
  → eb796f7 engine **checker gate**: the checker records `posts verdict <p> <scene>/take-N OK|problems`; build / fix / QA cannot
  end (and QA cannot start) while a picked take has no OK; the director is sent back (build-verify) up to 2×, then the phase fails.
- gate re-ask ignored twice ("nothing to rebuild"): on a resumed session the engine re-sent the whole 27k manual with the 3-line
  task buried at line 190. → d9ca459: a continued conversation gets only the new task (413 chars). Re-run: the checker recorded
  s1 OK, s2 problems (poster over Marcos's head, Zeca cut at top) ✔.
- `take` crashed `null.kind`: my `npm test` ran during the pipeline; unit tests add/remove zz_test items in the real catalog/.
  → d9ca459 listAssets skips an item removed while listing. Lesson: no `npm test` during a live run (tests should get a temp catalog).
- **the joke was CUT, not badly written** (user noticed it rushed): the stager wrote the story's full lines; then the checker called
  "Porra…" off-brief (judging words is not its job; the user's rules ask for palavrões) and the fix director, at 12.1 s vs 8–12 s,
  trimmed words: "Tem uma mosca" → "Mosca", dropped "senão" (the punchline's logic), "Conta aí" → "Conta!". My own fix note said
  "trim lines" and the old check message said "cut lines". → 8e19694 length room ±15%, never cut words; 4dabf70 `check` notes every
  line that is not the story's words (all 4 caught, baselines clean), director/stager/checker rules. Spec widened to 8–13 s.
- fix #2 started: restore the 4 lines word for word, length via pauses, fix the s2 checker problems, verdict OK on every take.
