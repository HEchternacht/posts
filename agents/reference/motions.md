MOTIONS — Blender Python that runs inside one scene's render, after the scene is built and before frames render.
- File: projects/<project>/custom/motions/<name>/motion.py (copy catalog/motions/example_spin/1/motion.py). Optional item.yaml { description, args }.
- Use it: the scene key custom: { <name>: { <arg>: <value> } } in script.yaml. ARGS = that dict.
- Test: node posts.mjs still <project> --scene <id> --beat <n> (renders only that scene's frame) → look at the png.

example (spins a prop):
  import math
  ob = props[ARGS["prop"]]
  ob.rotation_euler.z = 0; ob.keyframe_insert("rotation_euler", index=2, frame=1)
  ob.rotation_euler.z = math.tau * ARGS.get("turns", 1); ob.keyframe_insert("rotation_euler", index=2, frame=N)

- A background mover (bird, car, passer-by): build it with kit.build_recipe / kit.primitive, or add a library prop to the scene's props:
  and move it here (keyframes from frame 1 to N, loop by wrapping its x).
- An actor gesture: ta functions on rigs[<cast id>] at the frames of P["talk"] / P["gestures"].
- Print one line at the end: print("SHOT custom <name> ok").
