# gen_teacher.py — builds the low-poly "Teacher" character into collection "Teacher".
# Old man, white messy hair + beard, round glasses, tweed jacket w/ elbow patches, tie, pointer stick.
# Faces -Y, Z up, ~1.75 m tall. Parts are separate objects parented to empty "Teacher" (rig-ready).
import bpy, bmesh, math, random
from mathutils import Vector, Matrix

random.seed(7)
NAME = "Teacher"

# --- reset previous build -------------------------------------------------
old = bpy.data.collections.get(NAME)
if old:
    for o in list(old.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.data.collections.remove(old)
col = bpy.data.collections.new(NAME)
bpy.context.scene.collection.children.link(col)

root = bpy.data.objects.new(NAME, None)
root.empty_display_type = "PLAIN_AXES"
col.objects.link(root)

# --- materials -------------------------------------------------------------
def mat(name, rgb, rough=0.8):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    m.diffuse_color = (*rgb, 1)
    return m

M = {
    "skin":    mat("T_Skin",    (0.80, 0.56, 0.42)),
    "hair":    mat("T_Hair",    (0.92, 0.92, 0.90)),
    "jacket":  mat("T_Tweed",   (0.26, 0.15, 0.07)),
    "patch":   mat("T_Patch",   (0.20, 0.13, 0.08)),
    "pants":   mat("T_Pants",   (0.11, 0.11, 0.13)),
    "shoes":   mat("T_Shoes",   (0.10, 0.06, 0.04), 0.4),
    "shirt":   mat("T_Shirt",   (0.90, 0.88, 0.82)),
    "tie":     mat("T_Tie",     (0.50, 0.08, 0.08)),
    "dark":    mat("T_Dark",    (0.03, 0.03, 0.03), 0.3),
    "wood":    mat("T_Wood",    (0.62, 0.42, 0.22), 0.6),
    "lens":    mat("T_Lens",    (0.70, 0.80, 0.85), 0.1),
}

# --- mesh helpers (bmesh, no ops -> works in any context) ------------------
def finish(name, bm, material, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = False
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    ob.location, ob.rotation_euler, ob.scale = loc, rot, scale
    col.objects.link(ob)
    ob.parent = root
    return ob

def ico(name, r, material, loc, scale=(1, 1, 1), sub=1, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    return finish(name, bm, material, loc, rot, scale)

def box(name, size, material, loc, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return finish(name, bm, material, loc, rot)

def cone(name, r1, r2, depth, material, loc, rot=(0, 0, 0), segs=8, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r1, radius2=r2, depth=depth)
    return finish(name, bm, material, loc, rot, scale)

def limb(name, a, b, r1, r2, material, segs=6):
    """Tapered cylinder from point a to point b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    rot = d.to_track_quat("Z", "Y").to_euler()
    return cone(name, r1, r2, d.length, material, (a + b) / 2, rot, segs)

def torus(name, R, r, material, loc, rot):
    bm = bmesh.new()
    seg, ring = 10, 4
    rows = []
    for i in range(seg):
        u = 2 * math.pi * i / seg
        row = []
        for j in range(ring):
            v = 2 * math.pi * j / ring
            row.append(bm.verts.new(((R + r * math.cos(v)) * math.cos(u),
                                     (R + r * math.cos(v)) * math.sin(u),
                                     r * math.sin(v))))
        rows.append(row)
    for i in range(seg):
        for j in range(ring):
            bm.faces.new((rows[i][j], rows[(i + 1) % seg][j],
                          rows[(i + 1) % seg][(j + 1) % ring], rows[i][(j + 1) % ring]))
    return finish(name, bm, material, loc, rot)

# --- legs & shoes ----------------------------------------------------------
for s, side in ((-1, "R"), (1, "L")):
    x = 0.10 * s
    box(f"Shoe.{side}", (0.11, 0.25, 0.08), M["shoes"], (x, -0.04, 0.04))
    limb(f"Shin.{side}", (x, 0, 0.08), (x, 0, 0.50), 0.075, 0.085, M["pants"])
    limb(f"Thigh.{side}", (x, 0, 0.45), (x * 0.95, 0, 0.86), 0.085, 0.095, M["pants"])

# --- torso (jacket with a little belly, slight hunch) -----------------------
cone("Jacket", 0.21, 0.24, 0.62, M["jacket"], (0, 0.01, 1.13), (math.radians(-4), 0, 0), segs=8, scale=(1, 0.72, 1))
ico("Belly", 0.17, M["jacket"], (0, -0.035, 1.0), (1.0, 0.7, 0.8), sub=2)
cone("Shirt", 0.09, 0.0, 0.26, M["shirt"], (0, -0.155, 1.31), (math.radians(180 - 6), 0, 0), segs=3, scale=(1, 0.25, 1))
box("Tie", (0.035, 0.02, 0.24), M["tie"], (0, -0.17, 1.27), (math.radians(-8), 0, 0))
box("TieKnot", (0.045, 0.03, 0.035), M["tie"], (0, -0.16, 1.40))
ico("Shoulders", 0.13, M["jacket"], (0, 0.02, 1.40), (2.0, 0.85, 0.55))

# --- neck & head -----------------------------------------------------------
HEAD = Vector((0, -0.045, 1.62))
limb("Neck", (0, 0.0, 1.42), (0, -0.03, 1.52), 0.055, 0.05, M["skin"])
ico("Head", 0.14, M["skin"], HEAD, (0.95, 1.0, 1.12), sub=2)
cone("Nose", 0.028, 0.0, 0.07, M["skin"], HEAD + Vector((0, -0.15, -0.01)), (math.radians(90), 0, 0), segs=4)
for s, side in ((-1, "R"), (1, "L")):
    e = HEAD + Vector((0.05 * s, -0.125, 0.025))
    ico(f"Eye.{side}", 0.014, M["dark"], e, sub=1)
    torus(f"Glasses.{side}", 0.036, 0.006, M["dark"], e + Vector((0, -0.015, 0)), (math.radians(90), 0, 0))
    ico(f"Ear.{side}", 0.035, M["skin"], HEAD + Vector((0.135 * s, 0.0, 0.0)), (0.4, 0.8, 1.1))
    # bushy brows
    box(f"Brow.{side}", (0.055, 0.025, 0.02), M["hair"], e + Vector((0, -0.005, 0.045)), (0, math.radians(-12 * s), 0))
limb("Glasses.Bridge", HEAD + Vector((-0.014, -0.142, 0.025)), HEAD + Vector((0.014, -0.142, 0.025)), 0.005, 0.005, M["dark"], 4)

# --- mouth (dark, hidden behind mustache/beard; revealed when the jaw drops) ---
ico("Mouth", 0.035, M["dark"], HEAD + Vector((0, -0.108, -0.078)), (1.2, 0.3, 0.95))

# --- beard & mustache ------------------------------------------------------
ico("Beard", 0.13, M["hair"], HEAD + Vector((0, -0.05, -0.09)), (0.95, 0.7, 0.85))
cone("BeardTip", 0.09, 0.0, 0.16, M["hair"], HEAD + Vector((0, -0.08, -0.2)), (math.radians(180 + 15), 0, 0), segs=6, scale=(1, 0.7, 1))
for s, side in ((-1, "R"), (1, "L")):
    ico(f"Mustache.{side}", 0.04, M["hair"], HEAD + Vector((0.035 * s, -0.14, -0.045)), (1.2, 0.5, 0.45),
        rot=(0, math.radians(20 * s), 0))

# --- messy hair: random tufts on sides/back/top, bald-ish front ------------
hair_n = 0
for i in range(60):
    d = Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(-0.3, 1))).normalized()
    if d.y < -0.35 and d.z < 0.75:      # keep the face clear
        continue
    if d.z > 0.85 and d.y < 0.2:        # thinner on top front
        continue
    p = HEAD + Vector((d.x * 0.135, d.y * 0.14, d.z * 0.155))
    tip = d + Vector((random.uniform(-.5, .5), random.uniform(-.5, .5), random.uniform(-.2, .5)))
    length = random.uniform(0.07, 0.14)
    a = p - d * 0.02
    limb(f"Hair.{hair_n:02d}", a, a + tip.normalized() * length, random.uniform(0.03, 0.05), 0.0, M["hair"], 4)
    hair_n += 1
    if hair_n >= 34:
        break

# --- head pivot: stylized bigger head, scaled around neck top (also a rig handle) ---
HEAD_PARTS = ("Head", "Mouth", "Nose", "Eye.", "Glasses", "Ear.", "Brow.", "Beard", "Mustache.", "Hair.")
pivot = bpy.data.objects.new("HeadPivot", None)
pivot.empty_display_size = 0.1
pivot.location = (0, -0.03, 1.5)
col.objects.link(pivot)
pivot.parent = root
inv = Matrix.Translation(pivot.location).inverted()
for o in col.objects:
    if o is not pivot and o.name.startswith(HEAD_PARTS):
        o.parent = pivot
        o.matrix_parent_inverse = inv
pivot.scale = (1.2, 1.2, 1.2)

# --- arms ------------------------------------------------------------------
# character's left (+X): hanging relaxed
SL = Vector((0.25, 0.02, 1.38)); EL = Vector((0.29, 0.04, 1.08)); HL = Vector((0.28, -0.02, 0.82))
limb("UpperArm.L", SL, EL, 0.07, 0.06, M["jacket"])
limb("Forearm.L", EL, HL + Vector((0, 0, 0.04)), 0.06, 0.05, M["jacket"])
ico("ElbowPatch.L", 0.04, M["patch"], EL + Vector((0.01, 0.045, 0)), (0.9, 0.4, 1.2))
ico("Hand.L", 0.045, M["skin"], HL, (0.8, 0.9, 1.1))

# character's right (-X): elbow bent, holding pointer forward/up
SR = Vector((-0.25, 0.02, 1.38)); ER = Vector((-0.30, 0.03, 1.09)); HR = Vector((-0.38, -0.24, 1.14))
limb("UpperArm.R", SR, ER, 0.07, 0.06, M["jacket"])
limb("Forearm.R", ER, HR + Vector((0, 0.04, 0)), 0.06, 0.05, M["jacket"])
ico("ElbowPatch.R", 0.04, M["patch"], ER + Vector((-0.01, 0.05, -0.01)), (0.9, 0.4, 1.2))
ico("Hand.R", 0.048, M["skin"], HR, (0.9, 1.1, 0.85))

# --- pointer stick ---------------------------------------------------------
direction = Vector((-0.62, -0.55, 0.56)).normalized()
start = HR - direction * 0.12
end = HR + direction * 0.85
limb("Pointer", start, end, 0.012, 0.007, M["wood"], 6)
limb("PointerTip", end, end + direction * 0.04, 0.008, 0.002, M["dark"], 6)

print(f"Teacher built: {len(col.objects)} objects, {sum(len(o.data.polygons) for o in col.objects if o.type == 'MESH')} faces")
