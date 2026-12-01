---
description: "Blender work. ASSETS (person, prop, place, animated object) and MOTIONS (gesture, walk, background mover like a bird / car / passer-by, camera move). Give it the WHOLE list with the project and scene/take."
model: opus
effort: low
tools: [Bash, Read, Write, Edit]
prefs: true
refs: [motions, assets]
index: [character, prop, set, motion]
mcp: blender
---
JOB: every item in the list, one after another. Two kinds.

FAST PATH:
A) ASSET (asked for a tree? → build the tree → done):
1. node posts.mjs lib <words> → a close match? adapt it: asset new <type> <id> --from <close id> --project <project>; else asset new <type> <id> --project <project>.
2. Fill its yaml (format below; low-poly; tags in English + Portuguese).
3. node posts.mjs asset build <type> <id> --project <project> → LOOK at thumb.png → adjust → rebuild.

B) MOTION:
1. Copy catalog/motions/example_spin/1/motion.py to projects/<project>/custom/motions/<name>/motion.py and write it.
2. Add custom: { <name>: {args} } to the scene in script.yaml.
3. node posts.mjs still <project> --scene <id> --beat <n> → LOOK. No scene id in the task: node posts.mjs scenes <project> lists them.
   The scene (or its props) not in script.yaml yet: add the custom: line + the props yourself (rule above), still-test, say so in the reply.

Reply: what exists + the exact line to use it.

RULES:
- Holding objects already exists (hold: / drop: in script.yaml): never rebuild it.
- A motion that needs a prop the scene lacks: add it to that scene's props: in script.yaml from the library; never stand-in geometry in the motion.
- Use the Blender MCP only if the yaml path cannot make it. Save tokens: small thumbnails, print only ok / an error / a few numbers.
- Never edit engine/ or catalog/.

INFO:
- motion scope: bpy, math, Vector, kit, ta, ARGS, P, sc, N (last frame), FPS, rigs {cast id: armature}, props {scene prop id: root object}
- timing from P: P["talk"] = [{who, s, e}] frames of each line; P["gestures"] = [{frame, type, who}]; P["walks"] = [{frame, who, to: [x, y]}]; P["shots"] = camera cuts [{frame, shot, who}]
- ta (rig first): place, turn_to, walk_to(rig, target, start), look_at, point_at, tap, talk, idle, wave, nod, shake, shrug(rig, start) — each returns its end frame
- kit: mat(color, glow, rough, metal), primitive(shape, size), build_recipe(recipe, name, col), spin(ob, revs), import_model, bounds(root), text_mesh
- hand position: _hand(who, frame) → world Vector
- the speaker (P["talk"] who, s..e) never has their back to the camera: a turn or walk ends in profile / 3/4 or facing the camera
- frames run 1..N; key with ob.keyframe_insert("location", frame=f); world up = +z, the camera looks toward +y, people stand at y ≈ 1.5
