KEYS — design.yaml + script.yaml. node posts.mjs check <project> after every edit; its errors say the fix.

research.yaml (media ids):
  media:
    poster:  { file: media/poster.jpg, credit: "Universal Pictures, 2023" }
    trinity: { file: media/trinity.mp4, from: 2, to: 8.5, credit: "Oppenheimer (2023)" }
  Files come from the media subagent (find / grab / fetch). Always a credit (shown as "Fonte: …"). Clips 3-10 s.

design.yaml:
  title: "O café"
  look:
    lighting: interior      # day sunset night interior studio overcast
    render: pretty          # pretty | plain (faster)
    font: clean             # clean | chalk
    theme: { accent: "#ffb703" }   # wall floor board boardFrame chalk accent accent2 accent3 backdrop
    music: { file: <music id> }
  cast:
    ana: { character: ana, voice: Isadora, role: "barista", color: "#ffd166" }   # color = her subtitle color
    narrador: { voice: Otávio, color: "#ffffff" }     # no character = voice-over only
  sets:
    cafe: { set: cafe }
    rua: { set: street_night, lighting: night }
  Format, language and length come from the VIDEO SPEC (project.yaml), not from here.
  Voices: node posts.mjs voices. Men: Davi Igor Vitor Otávio Marcelo. Women: Isadora Manuela-Lu Rafaela Débora Clarice Flávia.
  No props: here (props go per scene in script.yaml).

script.yaml top: gap: 0.1 (silence after each line, default 0.25 s; lower = shorter video) · pace: 1.1 (faster speech).
script.yaml scenes (play in order, hard cuts):
- title: "Text" (+ subtitle:): a title card.
- set: <set id>: a 3D place. cast: [ana, beto] or {ana: left, beto: counter} (marks, item ids, [x, y]).
  enter: {beto: right} · heading: "Café, 8h" · lighting: · traffic: true · clock: "11:58"
  props: { cup: { asset: coffee_cup, at: [x, y], rot: 0, color: "#hex" } } · screen: "#hex" | off | { <item>: <media id> }
- media: <id>: a picture / clip full screen. fit: cover|contain · zoom: in|out|none · from / to · volume: 0..2 · loop: true · heading:
  actor: left|right + who: <cast> = SPOT scene (the presenter in a lower corner; only who moves the mouth). No beats = clip length (image 3 s).
- slide: "Heading": a full-screen canvas with a voice-over (big charts, code, flows).
- board: / presenter: lesson style only.
- Any scene: id: (default s1, s2…) · end: cut (stop dead) · custom: { <motion name>: {args} }

beats: - "Olá" = - say: "Olá". A beat lasts its line + 0.25 s; actions fire at its start or at the word in when:.
- say: one sentence (digits for numbers, no "..."). who: the speaker (carries over; cast not in the scene = voice-over). caption: subtitle text override. wait: 1.5
- show: an item or a list · change: { id: m, <prop>: .. } (numbers animate) · hide: x | [x, y] | all (runs before show)
- do: wave|nod|shake|shrug · point: x (board/presenter: an item; set: the beat's who points at a prop | mark | cast id | [x, y, z]) · tap: x (board) · walk: <mark|item|prop|cast|[x, y]> or walk: {beto: right}
- hold: cup / hold: {cup: ana} (the actor walks to it) · drop: cup (falls to the floor)
- move: { car: [x, y] } or { car: { to: [x, y], in: 1.5 } } · explode: car | [x, y] · clock: "12:00"
- fx: sparks|flash|smoke|dust|glow|confetti|explosion or { sparks: car } or { kind: glow, at: ana, color: "#hex", sound: false }
- sfx: <sfx id | music id | research id | file> or { file: ding, volume: 0.3 }
- camera (set scenes): wide two medium <cast> close <cast> over <cast> push pullback insert <item|prop>. No camera = automatic cuts to the speaker.
  Board / slide: wide board card <item id> teacher push.

items (show:): one widget key + id: + place: + its props. show: "text" = a text item. Inline math: "$QK^T$".
- text (color, size s|m|l, align) · bullets: [..] (title) · stat: 42 (label, prefix, suffix, decimals)
- bar / line: { Seg: 3, Ter: 5 } (title, labels, values, highlight, unit)
- tokens: "a b c" (highlight, dim, colors) · matrix: [[1,2],[3,4]] / heatmap: (rows, cols, highlight_row|col|cell, mask: causal)
- formula: '\frac{a}{b}' (size, color) · flow: [a, b, c] (direction, highlight) · code: | (highlight = line from 1, language)
- image: <id> / video: <id> (caption, fit, zoom / from, to, volume, loop) · arrow: [a, b] (label) · atoms: dodge|hit|fusion
- a project widget: <name>: <value> + its props
- place: full top bottom left right top-left top-right bottom-left bottom-right center top-band middle-band bottom-band, or [x, y, w, h]
  slide / board / presenter: [x, y, w, h] and names are 0..1 of the item AREA (the slide, the board, the card).
  set / media scenes: [x, y, w, h] is 0..1 of the FRAME (e.g. a key picture [0.05, 0.08, 0.9, 0.45] = 90% wide in the top half,
  numbers [0.08, 0.06, 0.84, 0.22]); names and no place use the overlay band in the MIDDLE of the frame (portrait y 0.28-0.54,
  landscape y 0.2-0.68; image/video a bigger band, portrait y 0.2-0.62). Key pictures / widgets big: ~40-60% of the frame.
  To keep faces clear pick the empty part of THAT shot with a frame [x, y, w, h] (look at a still), or show items on wide / two shots.
  In set / media scenes items fade after their line (min 2.5 s).
- Numbers follow the language (pt: 1.250,5). Money: stat: 2594 + prefix: "R$ ".

music: music: { file: <id>, volume: 0.06, duck: 12, from: 0 } in script.yaml (or design look). Loops, fades in / out, dips under speech.

stage layout (sets): people stand around y 1.5, x -1.5..1.5; a portrait wide shot sees ~1 m past the cast. Each scene starts at its cast: spots.
A place that must change (a cat appears): a new set made from the old one (blender: asset new set rua_gato --from street_night), a new scene.

voice: say lines voice automatically. Wrong pronunciation: node posts.mjs pronounce <project> SDPA "esse dê pê á" or revoice <project> <n> --as "..".

YAML: quote text with : # { } [ ]. LaTeX in single quotes. Code as code: |. 2-space indent.
