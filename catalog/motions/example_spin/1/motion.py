# custom Blender hook example — runs after the scene is built, before render. Usage in script.yaml (scene level):
#   custom: { example_spin: { prop: xicara, turns: 2 } }
# In scope: ARGS (the args above), P (plan), sc (scene), N (frames), FPS, kit, ta (actor animation), rigs + props (set scenes).
import math
ob = props[ARGS["prop"]]
ob.rotation_euler.z = 0; ob.keyframe_insert("rotation_euler", index=2, frame=1)
ob.rotation_euler.z = math.tau * ARGS.get("turns", 1); ob.keyframe_insert("rotation_euler", index=2, frame=N)
print("SHOT custom example_spin ok")
