# character.py — builds a low-poly character from a `look` dict, with the SAME rig as the teacher
# (bone names, conventions, constraints, joint limits), so teacher_anim.py animates every character.
#
#   import character; col, rig = character.build(look, "Ana"); character.save(col, path)
#
# look keys (all optional; defaults = the teacher):
#   skin "#hex" | hair: {style: wild|short|long|bun|ponytail|curly|buzz|bald, color} | beard: none|full|mustache|goatee
#   glasses: true/false | hat: none|cap|beanie|bowler (+ hat_color) | top: jacket|sweater|tshirt|apron|dress
#   colors: {top, shirt, tie (or "none"), pants, shoes, apron, accent} | bottom: pants|skirt
#   hold: pointer|cup|book|phone|none | belly 0..1 | height 0.8..1.15 (scale) | seed (hair randomness)
import bpy, bmesh, math, random
from mathutils import Vector, Matrix

TEACHER = {
    "skin": "#cc8f6b", "hair": {"style": "wild", "color": "#ebebe6"}, "beard": "full", "glasses": True,
    "hat": "none", "top": "jacket", "bottom": "pants", "hold": "pointer", "belly": 1.0, "height": 1.0, "seed": 7,
    "colors": {"top": "#42260f", "shirt": "#e6e0d1", "tie": "#801414", "pants": "#1c1c21", "shoes": "#1a0f0a",
               "patch": "#33210f", "apron": "#f2efe6", "accent": "#c0392b", "hat": "#2d3436"},
}


def _hex(h):
    h = str(h).lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


# neutral defaults for new characters (the teacher's own look is TEACHER above)
DEFAULT = {**TEACHER, "hair": {"style": "short", "color": "#3b2a1a"}, "beard": "none", "glasses": False, "hold": "none",
           "belly": 0.3, "top": "sweater", "brows": "friendly"}


def merge(look):
    out = {**DEFAULT, **(look or {})}
    out["colors"] = {**DEFAULT["colors"], **((look or {}).get("colors") or {})}
    hair = (look or {}).get("hair", DEFAULT["hair"])
    out["hair"] = {**DEFAULT["hair"], **(hair if isinstance(hair, dict) else {"style": hair})}
    return out


def build(look, name="Character"):
    L = merge(look)
    C = L["colors"]
    rnd = random.Random(L.get("seed", 7))
    old = bpy.data.collections.get(name)
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(old)
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    root = bpy.data.objects.new(name + "_root", None)
    col.objects.link(root)

    mats = {}
    def M(key, hexv, rough=0.8):
        k = (key, hexv)
        if k not in mats:
            m = bpy.data.materials.new(f"{name}_{key}")
            m.use_nodes = True
            b = m.node_tree.nodes.get("Principled BSDF")
            b.inputs["Base Color"].default_value = (*_hex(hexv), 1)
            b.inputs["Roughness"].default_value = rough
            m.diffuse_color = (*_hex(hexv), 1)
            mats[k] = m
        return mats[k]

    skin, hairc = M("skin", L["skin"]), M("hair", L["hair"]["color"])
    top = M("top", C["top"])
    shirt, pants = M("shirt", C["shirt"]), M("pants", C["pants"])
    shoes, dark = M("shoes", C["shoes"], 0.4), M("dark", "#080808", 0.3)
    wood, patch = M("wood", "#9e6b38", 0.6), M("patch", C["patch"])
    style = L["top"]
    sleeve = top if style != "tshirt" else top
    forearm_m = skin if style in ("tshirt", "dress") else top

    def finish(nm, bm, material, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
        me = bpy.data.meshes.new(nm)
        bm.to_mesh(me); bm.free()
        for p in me.polygons:
            p.use_smooth = False
        me.materials.append(material)
        ob = bpy.data.objects.new(nm, me)
        ob.location, ob.rotation_euler, ob.scale = loc, rot, scale
        col.objects.link(ob)
        ob.parent = root
        return ob

    def ico(nm, r, material, loc, scale=(1, 1, 1), sub=1, rot=(0, 0, 0)):
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
        return finish(nm, bm, material, loc, rot, scale)

    def box(nm, size, material, loc, rot=(0, 0, 0)):
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=size, verts=bm.verts)
        return finish(nm, bm, material, loc, rot)

    def cone(nm, r1, r2, depth, material, loc, rot=(0, 0, 0), segs=8, scale=(1, 1, 1)):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r1, radius2=r2, depth=depth)
        return finish(nm, bm, material, loc, rot, scale)

    def limb(nm, a, b, r1, r2, material, segs=6):
        a, b = Vector(a), Vector(b)
        d = b - a
        return cone(nm, r1, r2, d.length, material, (a + b) / 2, d.to_track_quat("Z", "Y").to_euler(), segs)

    def torus(nm, R, r, material, loc, rot):
        bm = bmesh.new(); seg, ring = 10, 4; rows = []
        for i in range(seg):
            u = 2 * math.pi * i / seg
            rows.append([bm.verts.new(((R + r * math.cos(2 * math.pi * j / ring)) * math.cos(u),
                                       (R + r * math.cos(2 * math.pi * j / ring)) * math.sin(u),
                                       r * math.sin(2 * math.pi * j / ring))) for j in range(ring)])
        for i in range(seg):
            for j in range(ring):
                bm.faces.new((rows[i][j], rows[(i + 1) % seg][j], rows[(i + 1) % seg][(j + 1) % ring], rows[i][(j + 1) % ring]))
        return finish(nm, bm, material, loc, rot)

    # ---- legs / skirt
    for s, side in ((-1, "R"), (1, "L")):
        x = 0.10 * s
        box(f"Shoe.{side}", (0.11, 0.25, 0.08), shoes, (x, -0.04, 0.04))
        legm = skin if L["bottom"] == "skirt" or style == "dress" else pants
        limb(f"Shin.{side}", (x, 0, 0.08), (x, 0, 0.50), 0.06 if legm is skin else 0.075, 0.07 if legm is skin else 0.085, legm)
        limb(f"Thigh.{side}", (x, 0, 0.45), (x * 0.95, 0, 0.86), 0.075 if legm is skin else 0.085, 0.095, legm)
    if L["bottom"] == "skirt" or style == "dress":
        cone("Belly.Skirt", 0.27, 0.19, 0.42, pants if style != "dress" else top, (0, 0.0, 0.70), segs=8, scale=(1, 0.8, 1))

    # ---- torso
    belly = float(L.get("belly", 1.0))
    cone("Jacket", 0.21, 0.24, 0.62, top, (0, 0.01, 1.13), (math.radians(-4), 0, 0), segs=8, scale=(1, 0.72, 1))
    if belly > 0.05:
        ico("Belly", 0.17 * (0.6 + 0.4 * belly), top, (0, -0.035 * belly, 1.0), (1.0, 0.55 + 0.15 * belly, 0.8), sub=2)
    if style == "jacket":
        cone("Shirt", 0.09, 0.0, 0.26, shirt, (0, -0.155, 1.31), (math.radians(180 - 6), 0, 0), segs=3, scale=(1, 0.25, 1))
        if str(C.get("tie", "none")) != "none":
            box("Tie", (0.035, 0.02, 0.24), M("tie", C["tie"]), (0, -0.17, 1.27), (math.radians(-8), 0, 0))
            box("TieKnot", (0.045, 0.03, 0.035), M("tie", C["tie"]), (0, -0.16, 1.40))
    elif style == "apron":
        box("Shirt.Apron", (0.28, 0.03, 0.58), M("apron", C["apron"]), (0, -0.175, 1.08), (math.radians(-4), 0, 0))
    elif style in ("sweater", "tshirt", "dress"):
        cone("Shirt.Collar", 0.075, 0.07, 0.05, top, (0, -0.02, 1.43), segs=8)
    ico("Shoulders", 0.13, top, (0, 0.02, 1.40), (2.0, 0.85, 0.55))

    # ---- head
    HEAD = Vector((0, -0.045, 1.62))
    limb("Neck", (0, 0.0, 1.42), (0, -0.03, 1.52), 0.055, 0.05, skin)
    ico("Head", 0.14, skin, HEAD, (0.95, 1.0, 1.12), sub=2)
    cone("Nose", 0.028, 0.0, 0.07, skin, HEAD + Vector((0, -0.15, -0.01)), (math.radians(90), 0, 0), segs=4)
    for s, side in ((-1, "R"), (1, "L")):
        e = HEAD + Vector((0.05 * s, -0.125, 0.025))
        ico(f"Eye.{side}", 0.014, dark, e, sub=1)
        if L.get("glasses"):
            torus(f"Glasses.{side}", 0.036, 0.006, dark, e + Vector((0, -0.015, 0)), (math.radians(90), 0, 0))
        ico(f"Ear.{side}", 0.035, skin, HEAD + Vector((0.135 * s, 0.0, 0.0)), (0.4, 0.8, 1.1))
        brow = -12 if L.get("brows") == "angry" else 7 if L.get("brows", "friendly") == "friendly" else 0
        box(f"Brow.{side}", (0.05, 0.02, 0.015), hairc, e + Vector((0, -0.005, 0.048)), (0, math.radians(brow * s), 0))
    if L.get("glasses"):
        limb("Glasses.Bridge", HEAD + Vector((-0.014, -0.142, 0.025)), HEAD + Vector((0.014, -0.142, 0.025)), 0.005, 0.005, dark, 4)
    beard = L.get("beard", "none")
    if beard == "full":
        ico("Mouth", 0.035, dark, HEAD + Vector((0, -0.108, -0.078)), (1.2, 0.3, 0.95))
        ico("Beard", 0.13, hairc, HEAD + Vector((0, -0.05, -0.09)), (0.95, 0.7, 0.85))
        cone("BeardTip", 0.09, 0.0, 0.16, hairc, HEAD + Vector((0, -0.08, -0.2)), (math.radians(195), 0, 0), segs=6, scale=(1, 0.7, 1))
    else:
        # dark mouth just in front of the face, covered by a skin chin (on the jaw bone): closed = thin line,
        # jaw drops = the chin slides down and the dark mouth shows (cartoon flap)
        ico("Mouth", 0.038, M("mouth", "#3a0d0d", 0.5), HEAD + Vector((0, -0.112, -0.075)), (1.0, 0.18, 0.5), sub=2)
        ico("BeardChin", 0.055, skin, HEAD + Vector((0, -0.098, -0.112)), (1.05, 0.42, 0.65), sub=2)
        if beard == "goatee":
            cone("BeardGoatee", 0.035, 0.0, 0.07, hairc, HEAD + Vector((0, -0.125, -0.15)), (math.radians(195), 0, 0), segs=5)
    if beard in ("full", "mustache"):
        for s, side in ((-1, "R"), (1, "L")):
            ico(f"Mustache.{side}", 0.04, hairc, HEAD + Vector((0.035 * s, -0.14, -0.045)), (1.2, 0.5, 0.45), rot=(0, math.radians(20 * s), 0))

    # ---- hair
    hs = L["hair"]["style"]
    n = 0
    def tuft(p, d, length, r):
        nonlocal n
        a = p - d * 0.02
        limb(f"Hair.{n:02d}", a, a + d.normalized() * length, r, 0.0, hairc, 4); n += 1
    if hs == "wild":
        for i in range(60):
            d = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.3, 1))).normalized()
            if (d.y < -0.35 and d.z < 0.75) or (d.z > 0.85 and d.y < 0.2):
                continue
            p = HEAD + Vector((d.x * 0.135, d.y * 0.14, d.z * 0.155))
            tip = d + Vector((rnd.uniform(-.5, .5), rnd.uniform(-.5, .5), rnd.uniform(-.2, .5)))
            tuft(p, tip, rnd.uniform(0.07, 0.14), rnd.uniform(0.03, 0.05))
            if n >= 34:
                break
    elif hs in ("short", "buzz", "long", "bun", "ponytail", "curly"):
        k = 1.0 if hs != "buzz" else 0.97
        cap = ico("Hair.Cap", 0.148 * k, hairc, HEAD + Vector((0, 0.012, 0.03 if hs != "buzz" else 0.02)), (0.98, 1.0, 1.08), sub=2)
        # cut the face out of the cap: flatten front verts behind the face
        for v in cap.data.vertices:
            if v.co.y < -0.06 and v.co.z < 0.06:
                v.co.y = -0.06 + (v.co.y + 0.06) * 0.2
                v.co.z = max(v.co.z, 0.04)
        if hs == "short":
            box("Hair.Fringe", (0.2, 0.06, 0.05), hairc, HEAD + Vector((0.02, -0.11, 0.12)), (math.radians(-20), 0, math.radians(-8)))
        if hs == "long":
            cone("Hair.Back", 0.15, 0.17, 0.36, hairc, HEAD + Vector((0, 0.06, -0.14)), (math.radians(8), 0, 0), segs=8, scale=(1.05, 0.65, 1))
            for s, side in ((-1, "R"), (1, "L")):
                cone(f"Hair.Lock.{side}", 0.045, 0.03, 0.3, hairc, HEAD + Vector((0.125 * s, -0.04, -0.1)), segs=6)
        if hs == "bun":
            ico("Hair.Bun", 0.07, hairc, HEAD + Vector((0, 0.1, 0.15)), sub=2)
        if hs == "ponytail":
            limb("Hair.Tail", HEAD + Vector((0, 0.14, 0.06)), HEAD + Vector((0, 0.22, -0.22)), 0.05, 0.02, hairc)
        if hs == "curly":
            for i in range(26):
                d = Vector((rnd.uniform(-1, 1), rnd.uniform(-0.2, 1), rnd.uniform(-0.1, 1))).normalized()
                if d.y < -0.3 and d.z < 0.6:
                    continue
                ico(f"Hair.Curl{i:02d}", rnd.uniform(0.045, 0.06), hairc, HEAD + Vector((d.x * 0.15, d.y * 0.15, d.z * 0.16 + 0.02)))

    hat = L.get("hat", "none")
    hatm = M("hat", C["hat"])
    if hat == "cap":
        ico("Hat.Cap", 0.152, hatm, HEAD + Vector((0, 0.015, 0.1)), (1.0, 1.02, 0.6), sub=2)
        box("Hat.Brim", (0.19, 0.12, 0.015), hatm, HEAD + Vector((0, -0.165, 0.125)), (math.radians(-10), 0, 0))
    elif hat == "beanie":
        ico("Hat.Beanie", 0.158, hatm, HEAD + Vector((0, 0.01, 0.07)), (1.0, 1.0, 0.85), sub=2)
    elif hat == "bowler":
        cone("Hat.Brim", 0.2, 0.2, 0.015, hatm, HEAD + Vector((0, 0, 0.12)), segs=12)
        ico("Hat.Crown", 0.12, hatm, HEAD + Vector((0, 0, 0.17)), (1.0, 1.0, 0.8), sub=2)

    # head pivot (stylized bigger head, scaled around the neck top) — same as the teacher
    HEAD_PARTS = ("Head", "Mouth", "Nose", "Eye.", "Glasses", "Ear.", "Brow.", "Beard", "Mustache.", "Hair.", "Hat.")
    pivot = bpy.data.objects.new(name + "_HeadPivot", None)
    pivot.location = (0, -0.03, 1.5)
    col.objects.link(pivot)
    pivot.parent = root
    inv = Matrix.Translation(pivot.location).inverted()
    for o in col.objects:
        if o is not pivot and o.name.startswith(HEAD_PARTS):
            o.parent = pivot
            o.matrix_parent_inverse = inv
    pivot.scale = (1.2, 1.2, 1.2)

    # ---- arms (same joints as the teacher; right forearm bent forward)
    SL, EL, HL = Vector((0.25, 0.02, 1.38)), Vector((0.29, 0.04, 1.08)), Vector((0.28, -0.02, 0.82))
    SR, ER, HR = Vector((-0.25, 0.02, 1.38)), Vector((-0.30, 0.03, 1.09)), Vector((-0.38, -0.24, 1.14))
    limb("UpperArm.L", SL, EL, 0.07, 0.06, sleeve)
    limb("Forearm.L", EL, HL + Vector((0, 0, 0.04)), 0.06 if forearm_m is top else 0.045, 0.05 if forearm_m is top else 0.04, forearm_m)
    ico("Hand.L", 0.045, skin, HL, (0.8, 0.9, 1.1))
    limb("UpperArm.R", SR, ER, 0.07, 0.06, sleeve)
    limb("Forearm.R", ER, HR + Vector((0, 0.04, 0)), 0.06 if forearm_m is top else 0.045, 0.05 if forearm_m is top else 0.04, forearm_m)
    ico("Hand.R", 0.048, skin, HR, (0.9, 1.1, 0.85))
    if style == "jacket":
        ico("ElbowPatch.L", 0.04, patch, EL + Vector((0.01, 0.045, 0)), (0.9, 0.4, 1.2))
        ico("ElbowPatch.R", 0.04, patch, ER + Vector((-0.01, 0.05, -0.01)), (0.9, 0.4, 1.2))

    hold = L.get("hold", "none")
    if hold == "pointer":
        direction = Vector((-0.62, -0.55, 0.56)).normalized()
        start, end = HR - direction * 0.12, HR + direction * 0.85
        limb("Pointer", start, end, 0.012, 0.007, wood, 6)
        limb("PointerTip", end, end + direction * 0.04, 0.008, 0.002, dark, 6)
    elif hold == "cup":
        cone("Pointer.Cup", 0.04, 0.05, 0.1, M("cup", C.get("accent", "#ffffff")), HR + Vector((0, -0.03, 0.07)), segs=8)
    elif hold == "book":
        box("Pointer.Book", (0.04, 0.16, 0.22), M("book", C.get("accent", "#c0392b")), HR + Vector((0.02, -0.02, 0.05)))
    elif hold == "phone":
        box("Pointer.Phone", (0.02, 0.08, 0.15), dark, HR + Vector((0.01, -0.03, 0.06)), (math.radians(-30), 0, 0))

    rig = _rig(col, name, root, pivot)
    rig["jaw_scale"] = 1.35 if beard == "full" else 0.5      # build_shot/build_set read it for the mouth flap
    h = float(L.get("height", 1.0))
    rig.scale = (h, h, h)
    return col, rig


def _rig(col, name, root, pivot):
    V = Vector
    vl = bpy.context.view_layer
    vl.update()
    SL, EL, HL = V((0.25, 0.02, 1.38)), V((0.29, 0.04, 1.08)), V((0.28, -0.02, 0.82))
    SR, ER, HR = V((-0.25, 0.02, 1.38)), V((-0.30, 0.03, 1.09)), V((-0.38, -0.24, 1.14))
    STICK = V((-0.62, -0.55, 0.56)).normalized()
    BONES = {
        "hips": (V((0, 0, 0.86)), V((0, 0, 1.00)), None), "spine": (V((0, 0, 1.00)), V((0, 0, 1.20)), "hips"),
        "chest": (V((0, 0, 1.20)), V((0, 0, 1.42)), "spine"), "neck": (V((0, 0, 1.42)), V((0, -0.03, 1.52)), "chest"),
        "head": (V((0, -0.03, 1.52)), V((0, -0.05, 1.86)), "neck"), "jaw": (V((0, 0.06, 1.60)), V((0, -0.13, 1.40)), "head"),
        "upper_arm.L": (SL, EL, "chest"), "forearm.L": (EL, HL, "upper_arm.L"), "hand.L": (HL, HL + V((0, 0, -0.08)), "forearm.L"),
        "upper_arm.R": (SR, ER, "chest"), "forearm.R": (ER, HR, "upper_arm.R"), "hand.R": (HR, HR + STICK * 0.10, "forearm.R"),
    }
    for s, x in (("L", 0.10), ("R", -0.10)):
        BONES[f"thigh.{s}"] = (V((x * 0.95, 0, 0.86)), V((x, 0, 0.47)), "hips")
        BONES[f"shin.{s}"] = (V((x, 0, 0.47)), V((x, 0, 0.08)), f"thigh.{s}")
        BONES[f"foot.{s}"] = (V((x, 0, 0.08)), V((x, -0.15, 0.03)), f"shin.{s}")
    PARENTS = [
        ("Shoe.L", "foot.L"), ("Shoe.R", "foot.R"), ("Shin.L", "shin.L"), ("Shin.R", "shin.R"),
        ("Thigh.L", "thigh.L"), ("Thigh.R", "thigh.R"), ("Jacket", "spine"), ("Belly", "spine"),
        ("Shirt", "chest"), ("Tie", "chest"), ("Shoulders", "chest"), ("Neck", "neck"), ("Beard", "jaw"),
        ("UpperArm.L", "upper_arm.L"), ("ElbowPatch.L", "upper_arm.L"), ("Forearm.L", "forearm.L"), ("Hand.L", "hand.L"),
        ("UpperArm.R", "upper_arm.R"), ("ElbowPatch.R", "upper_arm.R"), ("Forearm.R", "forearm.R"), ("Hand.R", "hand.R"),
        ("Pointer", "hand.R"), ("", "head"),
    ]
    arm = bpy.data.armatures.new(name + "_Rig")
    rig = bpy.data.objects.new(name + "_Rig", arm)
    rig.show_in_front = True
    col.objects.link(rig)
    for o in vl.objects:
        o.select_set(False)
    vl.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    FWD, UP = V((0, -1, 0)), V((0, 0, 1))
    for bn, (h, t, par) in BONES.items():
        eb = arm.edit_bones.new(bn)
        eb.head, eb.tail = h, t
        eb.align_roll(UP if abs((t - h).normalized().dot(FWD)) > 0.7 else FWD)
        eb.use_deform = False
    for bn, (h, t, par) in BONES.items():
        if par:
            arm.edit_bones[bn].parent = arm.edit_bones[par]
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in rig.pose.bones:
        pb.rotation_mode = "XYZ"
    meshes = [o for o in col.objects if o.type == "MESH"]
    saved = {o: o.matrix_world.copy() for o in meshes}
    for o in meshes:
        o.parent = rig
        o.parent_type = "BONE"
        o.parent_bone = next(b for p, b in PARENTS if o.name.startswith(p))
        o.matrix_parent_inverse = Matrix.Identity(4)
    vl.update()
    for o in meshes:
        o.matrix_world = saved[o]
    for o in (pivot, root):
        bpy.data.objects.remove(o, do_unlink=True)
    rig.name = name

    def target(nm, loc):
        e = bpy.data.objects.new(nm, None)
        e.empty_display_type = "SPHERE"; e.empty_display_size = 0.06; e.location = loc
        col.objects.link(e)
        return e
    pt = target(name + "_PointTarget", (-1.5, -1.5, 1.7))
    lt = target(name + "_LookTarget", (0, -3, 1.6))
    for b in ("upper_arm.R", "forearm.R", "hand.R"):
        c = rig.pose.bones[b].constraints.new("DAMPED_TRACK")
        c.name, c.target, c.track_axis, c.influence = "Point", pt, "TRACK_Y", 0.0
    c = rig.pose.bones["head"].constraints.new("DAMPED_TRACK")
    c.name, c.target, c.track_axis, c.influence = "Look", lt, "TRACK_Z", 0.0
    LIMITS = {
        "hips": ((-30, 30), (-45, 45), (-20, 20)), "spine": ((-20, 35), (-30, 30), (-20, 20)),
        "chest": ((-20, 30), (-30, 30), (-20, 20)), "neck": ((-20, 30), (-30, 30), (-15, 15)),
        "head": ((-35, 40), (-60, 60), (-25, 25)), "jaw": ((-20, 5), (0, 0), (0, 0)),
        "upper_arm.L": ((-60, 170), (-90, 90), (-100, 100)), "upper_arm.R": ((-60, 170), (-90, 90), (-100, 100)),
        "forearm.L": ((-5, 150), (-80, 80), (-30, 30)), "forearm.R": ((-95, 60), (-80, 80), (-30, 30)),
        "hand.L": ((-70, 70), (-80, 80), (-40, 40)), "hand.R": ((-70, 70), (-80, 80), (-40, 40)),
        "thigh.L": ((-40, 110), (-30, 30), (-35, 35)), "thigh.R": ((-40, 110), (-30, 30), (-35, 35)),
        "shin.L": ((-150, 0), (0, 0), (0, 0)), "shin.R": ((-150, 0), (0, 0), (0, 0)),
        "foot.L": ((-45, 45), (-20, 20), (-20, 20)), "foot.R": ((-45, 45), (-20, 20), (-20, 20)),
    }
    for b, axes in LIMITS.items():
        c = rig.pose.bones[b].constraints.new("LIMIT_ROTATION")
        c.name, c.owner_space = "Limit", "LOCAL"
        for ax, (lo, hi) in zip("xyz", axes):
            setattr(c, f"use_limit_{ax}", True)
            setattr(c, f"min_{ax}", math.radians(lo))
            setattr(c, f"max_{ax}", math.radians(hi))
    return rig


def save(col, path, description=""):
    col.asset_mark()
    col.asset_data.description = description or "posts character (teacher rig)"
    for tag in ("character", "lowpoly", "rigged"):
        if tag not in col.asset_data.tags:
            col.asset_data.tags.new(tag)
    bpy.data.libraries.write(str(path), {col}, fake_user=True, compress=True)
