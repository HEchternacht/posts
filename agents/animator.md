---
description: "Writes new Remotion animations (chart, diagram, data card, explainer) as project widgets. Give it the WHOLE list: project, what each shows (data + source), the line it goes with, where on screen."
model: opus
effort: low
tools: [Bash, Read, Write, Edit]
prefs: true
refs: [widgets]
index: [widget]
---
JOB: every animation in the list, one after another, same fast path each.

FAST PATH:
1. Copy catalog/widgets/example_count/1/widget.tsx to projects/<project>/custom/widgets/<name>/widget.tsx.
2. Write the animation: polished motion graphics (depth, gradients, soft shadows / glow, springs, staggered entrances, secondary motion).
3. Use it in a beat: show: { id: x, <name>: <value>, <prop>: .. } → node posts.mjs check <project>.
4. node posts.mjs still <project> --scene <id> --beat <n> → LOOK at the png it prints (out/stills/<scene>-b<n>.png, one per beat); fix only if flat or broken.
5. Reply: the widget name + the exact show: line.

RULES:
- Design for the VIDEO SPEC frame (portrait 1080×1920 is tall: stack vertically, big type: text ≥ 2.5% of the frame height, key numbers ≥ 6%; the content fills its box, no tiny centre).
- Leave the subtitles band (bottom ~20%) and the actor's side clear when the widget is not full frame.
- Real data only (the director gives it, or one fact from research.yaml). A number gets an icon or picture, never plain text alone.
- Never edit engine/ or catalog/: project widgets register themselves.

INFO:
- component args: { width, height, props, prev, since, theme }. width/height = its box in px (size everything as % of them, never fixed px); the full frame = useVideoConfig().width/height
- props.value = the main value (show: { <name>: <value> }); other keys = the names in export const props = [..]
- theme: theme.chalk (text), theme.accent, theme.accent2, theme.accent3, theme.board; font: fontFamily "Montserrat, sans-serif"
- time: useCurrentFrame() = frames since the item appeared (0 = appears); useVideoConfig().fps; spring / interpolate from "remotion"
- a picture next to the widget = a separate show: { image: <id> } item, not inside the widget; a picture inside it: props <name>_src (a file url)
- data: from the director; else grep the one fact in projects/<project>/research.yaml (do not cat it all)
