# rig_teacher.py — run AFTER gen_teacher.py. Builds armature "Teacher", parents every part rigidly to a bone,
# adds Point/Look aim constraints, marks the collection as an asset and writes teacher.blend.
#
# Bone convention (all deform-free, rigid parenting):
#   every bone's local Y runs along the bone, local Z points FORWARD (or UP for forward-pointing bones).
#   => rotation_euler.x > 0 swings the bone tip forward (legs/arms forward, head/spine nod forward).
import bpy
import math
from mathutils import Vector, Matrix

OUT = r"C:\Users\henri\OneDrive\Área de Trabalho\posts\assets\characters\teacher\teacher.blend"
col = bpy.data.collections["Teacher"]
vl = bpy.context.view_layer
vl.update()

if bpy.context.object and bpy.context.object.mode != "OBJECT":
    bpy.ops.object.mode_set(mode="OBJECT")

# --- bones: name: (head, tail, parent) — positions match gen_teacher.py geometry ----------------
V = Vector
SL, EL, HL = V((0.25, 0.02, 1.38)), V((0.29, 0.04, 1.08)), V((0.28, -0.02, 0.82))
SR, ER, HR = V((-0.25, 0.02, 1.38)), V((-0.30, 0.03, 1.09)), V((-0.38, -0.24, 1.14))
STICK = V((-0.62, -0.55, 0.56)).normalized()
BONES = {
    "hips":        (V((0, 0, 0.86)), V((0, 0, 1.00)), None),
    "spine":       (V((0, 0, 1.00)), V((0, 0, 1.20)), "hips"),
    "chest":       (V((0, 0, 1.20)), V((0, 0, 1.42)), "spine"),
    "neck":        (V((0, 0, 1.42)), V((0, -0.03, 1.52)), "chest"),
    "head":        (V((0, -0.03, 1.52)), V((0, -0.05, 1.86)), "neck"),
    "jaw":         (V((0, 0.06, 1.60)), V((0, -0.13, 1.40)), "head"),  # pivot near ears -> chin drops
    "upper_arm.L": (SL, EL, "chest"),
    "forearm.L":   (EL, HL, "upper_arm.L"),
    "hand.L":      (HL, HL + V((0, 0, -0.08)), "forearm.L"),
    "upper_arm.R": (SR, ER, "chest"),
    "forearm.R":   (ER, HR, "upper_arm.R"),
    "hand.R":      (HR, HR + STICK * 0.10, "forearm.R"),
}
for s, x in (("L", 0.10), ("R", -0.10)):
    BONES[f"thigh.{s}"] = (V((x * 0.95, 0, 0.86)), V((x, 0, 0.47)), "hips")
    BONES[f"shin.{s}"] = (V((x, 0, 0.47)), V((x, 0, 0.08)), f"thigh.{s}")
    BONES[f"foot.{s}"] = (V((x, 0, 0.08)), V((x, -0.15, 0.03)), f"shin.{s}")

# mesh object name prefix -> bone (first match wins)
PARENTS = [
    ("Shoe.L", "foot.L"), ("Shoe.R", "foot.R"), ("Shin.L", "shin.L"), ("Shin.R", "shin.R"),
    ("Thigh.L", "thigh.L"), ("Thigh.R", "thigh.R"),
    ("Jacket", "spine"), ("Belly", "spine"),
    ("Shirt", "chest"), ("Tie", "chest"), ("Shoulders", "chest"), ("Neck", "neck"),
    ("Beard", "jaw"),  # Beard + BeardTip move when talking
    ("UpperArm.L", "upper_arm.L"), ("ElbowPatch.L", "upper_arm.L"), ("Forearm.L", "forearm.L"), ("Hand.L", "hand.L"),
    ("UpperArm.R", "upper_arm.R"), ("ElbowPatch.R", "upper_arm.R"), ("Forearm.R", "forearm.R"), ("Hand.R", "hand.R"),
    ("Pointer", "hand.R"),
    ("", "head"),  # everything else (head, face, hair, glasses, ears, brows, mustache)
]

# --- armature --------------------------------------------------------------------------------
arm = bpy.data.armatures.new("Teacher_Rig")
arm.display_type = "OCTAHEDRAL"
rig = bpy.data.objects.new("Teacher_Rig", arm)
rig.show_in_front = True
col.objects.link(rig)
for o in vl.objects:
    o.select_set(False)
vl.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
FWD, UP = V((0, -1, 0)), V((0, 0, 1))
for name, (h, t, par) in BONES.items():
    eb = arm.edit_bones.new(name)
    eb.head, eb.tail = h, t
    d = (t - h).normalized()
    eb.align_roll(UP if abs(d.dot(FWD)) > 0.7 else FWD)
    eb.use_deform = False
for name, (h, t, par) in BONES.items():
    if par:
        eb = arm.edit_bones[name]
        eb.parent = arm.edit_bones[par]
        eb.use_connect = False
bpy.ops.object.mode_set(mode="OBJECT")
for pb in rig.pose.bones:
    pb.rotation_mode = "XYZ"

# --- rigid-parent meshes to bones, keeping world transforms ----------------------------------
meshes = [o for o in col.objects if o.type == "MESH"]
saved = {o: o.matrix_world.copy() for o in meshes}
for o in meshes:
    bone = next(b for p, b in PARENTS if o.name.startswith(p))
    o.parent = rig
    o.parent_type = "BONE"
    o.parent_bone = bone
    o.matrix_parent_inverse = Matrix.Identity(4)
vl.update()
for o in meshes:
    o.matrix_world = saved[o]

for n in ("HeadPivot", "Teacher"):
    if n in col.objects:
        bpy.data.objects.remove(col.objects[n], do_unlink=True)
rig.name = "Teacher"

# --- aim targets + constraints (influence 0 = off; animation lib keys them) --------------------
def target(name, loc):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "SPHERE"
    e.empty_display_size = 0.06
    e.location = loc
    col.objects.link(e)
    return e

pt = target("Teacher_PointTarget", (-1.5, -1.5, 1.7))
lt = target("Teacher_LookTarget", (0, -3, 1.6))
for b in ("upper_arm.R", "forearm.R", "hand.R"):
    c = rig.pose.bones[b].constraints.new("DAMPED_TRACK")
    c.name, c.target, c.track_axis, c.influence = "Point", pt, "TRACK_Y", 0.0
c = rig.pose.bones["head"].constraints.new("DAMPED_TRACK")
c.name, c.target, c.track_axis, c.influence = "Look", lt, "TRACK_Z", 0.0

# --- joint limits (degrees, bone-local, XYZ euler; X = swing fwd(+)/back(-), Y = twist around bone,
# Z = side bend). Added LAST so they also clamp the Point/Look aim constraints. -----------------------
LIMITS = {
    "hips":        ((-30, 30), (-45, 45), (-20, 20)),
    "spine":       ((-20, 35), (-30, 30), (-20, 20)),
    "chest":       ((-20, 30), (-30, 30), (-20, 20)),
    "neck":        ((-20, 30), (-30, 30), (-15, 15)),
    "head":        ((-35, 40), (-60, 60), (-25, 25)),   # yaw ±60: no owl turns
    "jaw":         ((-20, 5), (0, 0), (0, 0)),
    "upper_arm.L": ((-60, 170), (-90, 90), (-100, 100)),
    "upper_arm.R": ((-60, 170), (-90, 90), (-100, 100)),
    "forearm.L":   ((-5, 150), (-80, 80), (-30, 30)),    # elbow bends forward only
    "forearm.R":   ((-95, 60), (-80, 80), (-30, 30)),    # rest pose already bent ~90°
    "hand.L":      ((-70, 70), (-80, 80), (-40, 40)),
    "hand.R":      ((-70, 70), (-80, 80), (-40, 40)),
    "thigh.L":     ((-40, 110), (-30, 30), (-35, 35)),
    "thigh.R":     ((-40, 110), (-30, 30), (-35, 35)),
    "shin.L":      ((-150, 0), (0, 0), (0, 0)),          # knee bends backward only
    "shin.R":      ((-150, 0), (0, 0), (0, 0)),
    "foot.L":      ((-45, 45), (-20, 20), (-20, 20)),
    "foot.R":      ((-45, 45), (-20, 20), (-20, 20)),
}
for b, axes in LIMITS.items():
    c = rig.pose.bones[b].constraints.new("LIMIT_ROTATION")
    c.name, c.owner_space = "Limit", "LOCAL"
    for ax, (lo, hi) in zip("xyz", axes):
        setattr(c, f"use_limit_{ax}", True)
        setattr(c, f"min_{ax}", math.radians(lo))
        setattr(c, f"max_{ax}", math.radians(hi))

# --- save as asset ----------------------------------------------------------------------------
col.asset_mark()
col.asset_data.description = "Low-poly old teacher, rigged (rigid parts). See README.md + animations/teacher_anim.py"
for tag in ("character", "lowpoly", "rigged"):
    if tag not in col.asset_data.tags:
        col.asset_data.tags.new(tag)
bpy.data.libraries.write(OUT, {col}, fake_user=True, compress=True)
print(f"rig: {len(rig.pose.bones)} bones, {len(meshes)} parts parented, saved {OUT}")
