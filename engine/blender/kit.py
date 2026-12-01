# kit.py — shared Blender helpers for posts: colors/materials, primitive RECIPES (props + sets), lighting presets,
# character loading. Used by build_asset.py (library thumbnails/.blend) and build_set.py (3D story scenes).
#
# Recipe (JSON, converted from the YAML in assets/props/<id>/prop.yaml by the CLI):
#   {"parts": [{"shape": "box|cylinder|cone|sphere|wedge|torus|plane", "size": [x, y, z], "at": [x, y, z],
#               "rot": [deg, deg, deg], "color": "#hex", "glow": 0, "top": 1.0, "segs": 8, "mirror": "x",
#               "array": {"count": 3, "step": [dx, dy, dz]}}],
#    "lights": [{"at": [x, y, z], "power": 100, "color": "#hex", "kind": "point|spot|area", "size": 0.3}]}
#   size: dimensions in metres (sphere: [d] or [x, y, z]); at: centre — [x, y] or omitted = resting on the floor.
#   shape "pie": a sector of a cylinder (pizza slice), size [diameter, height], "arc": degrees, "start": degrees from +x.
#   shape "text": {"text": "CORDYCEPS", "size": [width, thickness, height], "wrap": radius} — 3D letters facing -y, fitted
#     into width x height; wrap bends them around a cylinder of that radius (a label on a bottle), centred on "at".
#   Screens: part "screen": spores | "#hex" | [bg, c1, c2] | off | <picture/clip path> -> animated emissive surface
#     (kit.screen_mat; part size x/z = the picture area). A set item or plan "screens" override it with the same values.
#   Moving sub-parts (lids, a slice): "groups": {"lid": {"pivot": [x, y, z]}} + part "group": "lid" -> the parts hang
#     under an empty "<prop>.lid" at the pivot (the hinge). "poses": {"open": {"lid": {"rot": [deg, deg, deg],
#     "at": [dx, dy, dz]}}} = named poses (offsets from the rest pose); "show_pose": "open" = pose used for the thumb.
#     build_set.py keys them from the script: move: [{id: box, pose: open, in: 0.6}] / [{id: box, part: slice, hold: ana}].
import bpy, bmesh, math
from mathutils import Vector

NAMED = {
    "white": "#f2f2f2", "black": "#151515", "gray": "#8a8a8a", "grey": "#8a8a8a", "dark": "#2b2b2b", "red": "#c0392b",
    "orange": "#e67e22", "yellow": "#f1c40f", "green": "#3f8f4f", "blue": "#2e6fb5", "purple": "#7d3c98", "pink": "#e88ca6",
    "brown": "#7b5130", "wood": "#9e6b38", "darkwood": "#5b3a1e", "metal": "#9aa3ab", "glass": "#a8d8f0", "grass": "#5b8f3a",
    "asphalt": "#3a3a3e", "concrete": "#a9a59c", "brick": "#a4553a", "cream": "#efe3c8", "skin": "#cc8f6b", "leaf": "#3d7a35",
}


def hex_lin(h):
    h = NAMED.get(str(h).lower(), str(h)).lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


_MATS = {}


def mat(color="#888888", glow=0.0, rough=0.8, metal=0.0, alpha=1.0):
    key = (str(color), float(glow), rough, metal, alpha)
    if key in _MATS and _MATS[key].name in bpy.data.materials:
        return _MATS[key]
    m = bpy.data.materials.new(f"M_{str(color).lstrip('#')}{'_g' if glow else ''}")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    rgb = hex_lin(color)
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if glow:
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = float(glow)
    if alpha < 1:                                   # see-through (glass): "alpha": 0.3 on a part
        b.inputs["Alpha"].default_value = alpha
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(m, attr, val)
            except Exception:
                pass
    m.diffuse_color = (*rgb, 1)
    _MATS[key] = m
    return m


SCREEN_IDLE = ["#0E3B43", "#FF8A3D", "#9BE564"]      # dark teal + orange/green drifting spores (the idle screen)
_SCREEN_EXT_IMG = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tga", ".exr")
_SCREEN_EXT_MOV = (".mp4", ".mov", ".webm", ".mkv", ".avi", ".gif")


def _drive(sock, expr, index=-1):
    """animate a node input from the frame number (a simple expression: runs without Python auto-exec)."""
    fc = sock.driver_add("default_value", index) if index >= 0 else sock.driver_add("default_value")
    fc.driver.type = "SCRIPTED"
    fc.driver.expression = expr


def screen_mat(content, w, h, glow=2.5, seed=0):
    """Emissive screen surface. content:
       "spores" / "idle" / True   -> looping drifting glowing specks (SCREEN_IDLE palette)
       "#hex"                     -> the same animated specks, whole screen glowing in that colour (a widget's glow)
       [bg, speck1, speck2]       -> custom palette
       "off"                      -> black glass
       "<file>.png|.jpg|.mp4|..." -> that picture / looping clip fills the screen (absolute path)
    Mapped from object coordinates of a part centred on its origin, w x h (x, z) metres."""
    import os
    c = content
    if c is None or c is True or c in ("idle", "spores", "on"):
        c = SCREEN_IDLE
    if c == "off":
        return mat("#0b0d10", 0, 0.15, 0.2)
    m = bpy.data.materials.new(f"M_screen_{str(c)[:24]}")
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    N.remove(N["Principled BSDF"])
    out = N["Material Output"]
    em = N.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = float(glow)
    L.new(em.outputs[0], out.inputs["Surface"])
    tc = N.new("ShaderNodeTexCoord")
    if isinstance(c, str) and c.lower().endswith(_SCREEN_EXT_IMG + _SCREEN_EXT_MOV):
        if not os.path.exists(c):
            raise FileNotFoundError(f"screen content not found: {c}")
        em.inputs["Strength"].default_value = min(float(glow), 1.0)   # a picture: no wash-out
        img = bpy.data.images.load(os.path.abspath(c), check_existing=True)
        iw, ih = (img.size[0] or 16), (img.size[1] or 9)
        k = (w / h) / (iw / ih)                      # cover: fill the screen, crop the long side
        fx, fz = (1.0, 1.0 / k) if k >= 1 else (k, 1.0)
        sep = N.new("ShaderNodeSeparateXYZ")
        L.new(tc.outputs["Object"], sep.inputs[0])
        uv = N.new("ShaderNodeCombineXYZ")
        for ax, size, sock, f in ((0, w, "X", fx), (2, h, "Y", fz)):
            mm = N.new("ShaderNodeMath"); mm.operation = "MULTIPLY_ADD"
            mm.inputs[1].default_value, mm.inputs[2].default_value = f / max(1e-4, size), 0.5
            L.new(sep.outputs[ax], mm.inputs[0]); L.new(mm.outputs[0], uv.inputs[sock])
        tex = N.new("ShaderNodeTexImage"); tex.extension = "EXTEND"
        if c.lower().endswith(_SCREEN_EXT_MOV):
            img.source = "MOVIE"
            tex.image_user.frame_duration = max(1, img.frame_duration)
            tex.image_user.use_cyclic = True
            tex.image_user.use_auto_refresh = True
        tex.image = img
        L.new(uv.outputs[0], tex.inputs["Vector"]); L.new(tex.outputs["Color"], em.inputs["Color"])
        return m
    if isinstance(c, str):                                   # one colour: a tinted version of the idle animation
        r, g, b = hex_lin(c)
        pal = [(r * 0.22, g * 0.22, b * 0.22), (r, g, b), tuple(min(1.0, x * 0.5 + 0.5) for x in (r, g, b))]
        centre = 2.2                                         # the whole screen glows in that colour
    else:
        pal = [hex_lin(x) for x in (list(c) + SCREEN_IDLE)[:3]]
        centre = 1.15
    # background: the bg colour with a soft radial glow (brighter centre, darker corners)
    sc2 = N.new("ShaderNodeVectorMath"); sc2.operation = "MULTIPLY"
    sc2.inputs[1].default_value = (2.0 / w, 1.0, 2.0 / h)
    L.new(tc.outputs["Object"], sc2.inputs[0])
    sep = N.new("ShaderNodeSeparateXYZ"); L.new(sc2.outputs[0], sep.inputs[0])
    flat = N.new("ShaderNodeCombineXYZ")
    L.new(sep.outputs[0], flat.inputs["X"]); L.new(sep.outputs[2], flat.inputs["Y"])
    rad = N.new("ShaderNodeVectorMath"); rad.operation = "LENGTH"
    L.new(flat.outputs[0], rad.inputs[0])
    vr = N.new("ShaderNodeMapRange")
    vr.inputs["From Min"].default_value, vr.inputs["From Max"].default_value = 0.0, 1.4
    vr.inputs["To Min"].default_value, vr.inputs["To Max"].default_value = centre, 0.45
    L.new(rad.outputs["Value"], vr.inputs["Value"])
    bg = N.new("ShaderNodeMix"); bg.data_type = "RGBA"; bg.blend_type = "MULTIPLY"
    bg.inputs["Factor"].default_value = 1.0
    bg.inputs["A"].default_value = (*pal[0], 1)
    L.new(vr.outputs["Result"], bg.inputs["B"])
    col_out = bg.outputs["Result"]
    # specks: 3 layers (far/small/slow ... near/big/fast) drifting up with a sideways sway, twinkling (4D voronoi W)
    layers = ((14.0, 0.05, 0.006, pal[1], 0.86), (9.0, 0.07, 0.010, pal[2], 0.84), (5.0, 0.11, 0.016, pal[1], 0.92))
    for i, (scale, rs, speed, rgb, keep) in enumerate(layers):
        mp = N.new("ShaderNodeMapping")
        L.new(tc.outputs["Object"], mp.inputs["Vector"])
        _drive(mp.inputs["Location"], f"sin(frame*{0.021 + i * 0.007:.3f}+{i})*0.08", 0)
        _drive(mp.inputs["Location"], f"-frame*{speed:.4f}", 2)
        vo = N.new("ShaderNodeTexVoronoi"); vo.voronoi_dimensions = "4D"
        vo.inputs["Scale"].default_value = scale
        vo.inputs["Randomness"].default_value = 1.0
        _drive(vo.inputs["W"], f"frame*0.004+{seed * 3.1 + i * 7.7:.2f}")
        L.new(mp.outputs[0], vo.inputs["Vector"])
        dot = N.new("ShaderNodeMapRange")
        dot.inputs["From Min"].default_value, dot.inputs["From Max"].default_value = 0.0, rs * scale
        dot.inputs["To Min"].default_value, dot.inputs["To Max"].default_value = 1.0, 0.0
        L.new(vo.outputs["Distance"], dot.inputs["Value"])
        pw = N.new("ShaderNodeMath"); pw.operation = "POWER"; pw.inputs[1].default_value = 2.6
        L.new(dot.outputs["Result"], pw.inputs[0])
        sepc = N.new("ShaderNodeSeparateColor"); L.new(vo.outputs["Color"], sepc.inputs[0])
        gate = N.new("ShaderNodeMath"); gate.operation = "GREATER_THAN"; gate.inputs[1].default_value = keep
        L.new(sepc.outputs[0], gate.inputs[0])
        amt = N.new("ShaderNodeMath"); amt.operation = "MULTIPLY"
        L.new(pw.outputs[0], amt.inputs[0]); L.new(gate.outputs[0], amt.inputs[1])
        boost = N.new("ShaderNodeMath"); boost.operation = "MULTIPLY"; boost.inputs[1].default_value = 3.0
        L.new(amt.outputs[0], boost.inputs[0])
        add = N.new("ShaderNodeMix"); add.data_type = "RGBA"; add.blend_type = "ADD"; add.clamp_result = False
        L.new(boost.outputs[0], add.inputs["Factor"])
        L.new(col_out, add.inputs["A"]); add.inputs["B"].default_value = (*rgb, 1)
        col_out = add.outputs["Result"]
    L.new(col_out, em.inputs["Color"])
    return m


def _mesh(name, bm, material, col):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = False
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    return ob


def primitive(shape, size, segs=8, top=1.0, arc=360.0, start=0.0):
    """bmesh of a unit-placed primitive with the given dimensions, centred at the origin."""
    sx, sy, sz = size
    bm = bmesh.new()
    if shape == "box" or shape == "plane":
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(sx, sy, sz if shape == "box" else 0.01), verts=bm.verts)
    elif shape in ("cylinder", "cone"):
        r2 = 0.0 if shape == "cone" and top == 1.0 else 0.5 * top
        bmesh.ops.create_cone(bm, cap_ends=True, segments=int(segs), radius1=0.5, radius2=r2, depth=1)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    elif shape == "sphere":
        bmesh.ops.create_icosphere(bm, subdivisions=2 if segs >= 8 else 1, radius=0.5)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    elif shape == "wedge":      # ramp / roof: full height at -y, zero at +y
        v = [bm.verts.new(p) for p in ((-.5, -.5, -.5), (.5, -.5, -.5), (.5, .5, -.5), (-.5, .5, -.5), (-.5, -.5, .5), (.5, -.5, .5))]
        for f in ((0, 1, 2, 3), (0, 4, 5, 1), (1, 5, 2), (0, 3, 4), (3, 2, 5, 4)):
            bm.faces.new([v[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    elif shape == "torus":
        # size = [outer diameter x, outer diameter y, tube thickness]; lies flat (ring in the XY plane)
        seg, ring, R, r = int(max(segs, 8)), 6, max(0.01, (sx - sz) / 2), sz / 2
        rows = []
        for i in range(seg):
            u = 2 * math.pi * i / seg
            rows.append([bm.verts.new(((R + r * math.cos(2 * math.pi * j / ring)) * math.cos(u),
                                       (R + r * math.cos(2 * math.pi * j / ring)) * math.sin(u),
                                       r * math.sin(2 * math.pi * j / ring))) for j in range(ring)])
        for i in range(seg):
            for j in range(ring):
                bm.faces.new((rows[i][j], rows[(i + 1) % seg][j], rows[(i + 1) % seg][(j + 1) % ring], rows[i][(j + 1) % ring]))
        bmesh.ops.scale(bm, vec=(1, sy / max(sx, 1e-6), 1), verts=bm.verts)
    elif shape == "pie":        # a pie slice / pizza minus a slice: sector of a cylinder, size [diameter, height]
        a0, arc = math.radians(float(start)), math.radians(max(1.0, min(360.0, float(arc))))
        n = max(1, int(round(segs * arc / (2 * math.pi))))
        pts = [(0.0, 0.0)] + [(0.5 * math.cos(a0 + arc * i / n), 0.5 * math.sin(a0 + arc * i / n)) for i in range(n + 1)]
        lo = [bm.verts.new((x, y, -0.5)) for x, y in pts]
        hi = [bm.verts.new((x, y, 0.5)) for x, y in pts]
        m = len(pts)
        bm.faces.new(lo[::-1]); bm.faces.new(hi)
        for i in range(m):
            j = (i + 1) % m
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    elif shape == "text":
        raise ValueError("text parts are built by text_mesh()")
    else:
        raise ValueError(f"unknown shape {shape}")
    return bm


def text_mesh(text, size, wrap=0.0, font=None):
    """bmesh of 3D letters facing -y, fitted into size [width, thickness, height], centred at the origin.
    wrap = radius: bent around a vertical cylinder (axis at +y*radius from the letters' face)."""
    cu = bpy.data.curves.new("txt", "FONT")
    cu.body = str(text)
    cu.align_x, cu.align_y = "CENTER", "CENTER"
    cu.extrude = 0.05
    cu.resolution_u = 2
    if font:
        try:
            cu.font = bpy.data.fonts.load(font, check_existing=True)
        except Exception as e:
            print(f"[text] font {font}: {e}")
    tmp = bpy.data.objects.new("txt", cu)
    bpy.context.scene.collection.objects.link(tmp)
    bpy.context.view_layer.update()
    me = tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    tmp.to_mesh_clear()
    bpy.data.objects.remove(tmp)
    bpy.data.curves.remove(cu)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=__import__("mathutils").Matrix.Rotation(math.pi / 2, 3, "X"))
    xs, ys, zs = [v.co.x for v in bm.verts], [v.co.y for v in bm.verts], [v.co.z for v in bm.verts]
    if not xs:
        return bm
    c = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2))
    w, t, h = max(1e-6, max(xs) - min(xs)), max(1e-6, max(ys) - min(ys)), max(1e-6, max(zs) - min(zs))
    k = min(size[0] / w, size[2] / h)                 # keep the letters' proportions
    for v in bm.verts:
        v.co = Vector(((v.co.x - c.x) * k, (v.co.y - c.y) * size[1] / t, (v.co.z - c.z) * k))
    if wrap:
        R = float(wrap)
        for v in bm.verts:                            # x = arc length on the cylinder; y = outward offset
            r, a = R - v.co.y, v.co.x / R
            v.co.x, v.co.y = r * math.sin(a), R - r * math.cos(a)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    return bm


def apply_pose(root, pose, frame=None):
    """put a prop's moving groups (see "groups"/"poses") into a named pose; key it at `frame` if given.
    pose "rest" (or unknown) = the build pose. Returns the empties touched."""
    import json as _j
    poses = _j.loads(root.get("poses", "{}"))
    groups = _j.loads(root.get("groups", "{}"))
    want = poses.get(pose, {}) if pose != "rest" else {}
    touched = []
    for g, gd in groups.items():
        e = bpy.data.objects.get(gd["empty"])
        if not e:
            continue
        d = want.get(g, {})
        e.location = Vector(gd["pivot"]) + Vector((list(d.get("at", [0, 0, 0])) + [0, 0, 0])[:3])
        e.rotation_euler = [math.radians(float(a)) for a in (list(d.get("rot", [0, 0, 0])) + [0, 0, 0])[:3]]
        if frame is not None:
            e.keyframe_insert("location", frame=frame)
            e.keyframe_insert("rotation_euler", frame=frame)
        touched.append(e)
    return touched


def _secs(t):
    """ "11:58" | "11:58:30" | 11.5 (hours) -> seconds after midnight"""
    if isinstance(t, (int, float)):
        return float(t) * 3600
    p = [float(x) for x in str(t).strip().split(":")] + [0, 0]
    return p[0] * 3600 + p[1] * 60 + p[2]


def clock_keys(root, start, events=(), frames=250, fps=30):
    """animate a clock prop (recipe "clock: true", groups hour/minute/second turning around y, clockwise seen from -y).
    start = the time at frame 1 ("11:58", "11:59:50"); the clock runs in real time from there: the red second hand
    ticks once a second, the minute hand clicks once a minute (with a small overshoot), the hour hand creeps.
    events = [(frame, "12:00"), ...]: at that frame the clock JUMPS to that time (a dramatic minute click) and runs on."""
    import json as _j
    groups = _j.loads(root.get("groups", "{}"))
    hands = {g: bpy.data.objects.get(groups[g]["empty"]) for g in ("hour", "minute", "second") if g in groups}
    if not hands:
        return 0
    segs = sorted([(1, _secs(start))] + [(max(1, int(f)), _secs(t)) for f, t in events], key=lambda x: x[0])
    def now(f):
        f0, t0 = [s for s in segs if s[0] <= f][-1]
        return t0 + (f - f0) / fps
    def ang(g, t):
        s = math.floor(t + 1e-6)
        if g == "second": return s * 6.0
        if g == "minute": return (s // 60) * 6.0
        return (s // 60) / 60.0 * 30.0                               # hour: moves a little every minute
    kick = {"second": 2.5, "minute": 3.0, "hour": 0.0}                  # overshoot (degrees) on each click
    for g, e in hands.items():
        if e.animation_data:
            e.animation_data_clear()
        prev = None
        for f in range(1, frames + 1):
            a = ang(g, now(f))
            if prev is None:
                e.rotation_euler = (0, math.radians(a), 0); e.keyframe_insert("rotation_euler", index=1, frame=f)
            elif abs(a - prev) > 1e-6:
                e.rotation_euler = (0, math.radians(prev), 0); e.keyframe_insert("rotation_euler", index=1, frame=f - 1)
                over = kick[g] * (1 if a > prev else -1)
                e.rotation_euler = (0, math.radians(a + over), 0); e.keyframe_insert("rotation_euler", index=1, frame=f)
                e.rotation_euler = (0, math.radians(a), 0); e.keyframe_insert("rotation_euler", index=1, frame=f + 2)
            prev = a
        ad = e.animation_data
        fcs = []
        if ad and ad.action:
            try:
                from bpy_extras.anim_utils import action_get_channelbag_for_slot
                cb = action_get_channelbag_for_slot(ad.action, ad.action_slot)
                fcs = list(cb.fcurves) if cb else []
            except ImportError:
                fcs = list(ad.action.fcurves)
        for fc in fcs:
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
    return len(hands)


def _size(p):
    s = p.get("size", [0.5, 0.5, 0.5])
    if isinstance(s, (int, float)):
        s = [s, s, s]
    if len(s) == 1:
        s = [s[0]] * 3
    if len(s) == 2:
        s = [s[0], s[0], s[1]]      # [diameter, height] for round shapes
    return [float(x) for x in s]


MAX_FACES = 8000   # the posts motto: low poly. Imported models are decimated down to this.


def import_model(file, name, col, root, height=None, max_faces=MAX_FACES):
    """an imported model (.blend .glb .gltf .fbx .obj, e.g. from BlendKit/Kenney/Poly Pizza) under `root`:
    centered on x/y, standing on z=0, scaled to `height` m, decimated to <= max_faces faces (low poly)."""
    import os
    ext = os.path.splitext(file)[1].lower()
    before = set(bpy.data.objects)
    if ext == ".blend":
        with bpy.data.libraries.load(file, link=False) as (src, dst):
            dst.objects = list(src.objects)
        new = [o for o in dst.objects if o is not None]
        for o in new:
            col.objects.link(o)
    else:
        op = {".glb": bpy.ops.import_scene.gltf, ".gltf": bpy.ops.import_scene.gltf, ".fbx": bpy.ops.import_scene.fbx,
              ".obj": bpy.ops.wm.obj_import}[ext]
        op(filepath=file)
        new = [o for o in bpy.data.objects if o not in before]
        for o in new:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            col.objects.link(o)
    meshes = [o for o in new if o.type == "MESH"]
    faces = sum(len(o.data.polygons) for o in meshes)
    for o in meshes:                      # no material (common in .obj): a neutral grey instead of blown-out white
        if not o.data.materials:
            o.data.materials.append(mat("#9aa0a6"))
    if faces > max_faces and faces:
        ratio = max(0.01, max_faces / faces)
        for o in meshes:
            m = o.modifiers.new("lowpoly", "DECIMATE"); m.ratio = ratio
        print(f"[model] {os.path.basename(file)}: {faces} faces -> ~{int(faces * ratio)} (decimated to keep it low poly)")
    for o in new:
        if o.parent is None or o.parent not in new:
            o.parent = root
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    if pts:
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        k = float(height) / max(1e-6, hi.z - lo.z) if height else 1.0
        for o in new:
            if o.parent is root:
                o.location = (o.location - Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))) * k
                o.scale = o.scale * k
        bpy.context.view_layer.update()
    return faces


def spin(ob, revs):
    """endless constant rotation (fan, wheel, propeller): a driver angle = frame / scene fps * revs * 2pi per axis.
    revs = number (around z) or [x, y, z] revolutions per second (negative = the other way). Seamless at any take
    length, follows the render fps; a simple-expression driver, so it runs without Python auto-exec."""
    if isinstance(revs, (int, float)):
        revs = [0, 0, revs]
    for i, r in enumerate((list(revs) + [0, 0, 0])[:3]):
        if not float(r):
            continue
        fc = ob.driver_add("rotation_euler", i)
        drv = fc.driver
        drv.type = "SCRIPTED"
        v = drv.variables.new()
        v.name = "fps"
        try:                                                      # Blender 4+: the scene that is rendering
            v.type = "CONTEXT_PROP"
            v.targets[0].context_property = "ACTIVE_SCENE"
        except Exception:
            v.type = "SINGLE_PROP"
            v.targets[0].id_type = "SCENE"
            v.targets[0].id = bpy.context.scene
        v.targets[0].data_path = "render.fps"
        drv.expression = f"frame / max(fps, 1) * {float(r) * 2 * math.pi:.6f} + {ob.rotation_euler[i]:.6f}"
    ob["spin"] = str(list(revs))


def march(spec, name, col, root, recolor=None):
    """walkers on an endless loop (ants, a queue of tiny people, toy cars): one closed path, `count` copies of a small
    shape group, each on a Follow Path constraint whose position is a driver fmod(frame / fps * speed / length + phase, 1).
    Seamless at any take length, follows the render fps, simple-expression drivers (no Python auto-exec needed).
    spec = {path: [[x, y, z], ...] closed loop in prop coords (z = the walker's feet), count, speed (m/s, negative =
    the other way), parts: [shapes of ONE walker, feet at z=0, facing +x], phase (0..1, offsets a 2nd group on the same
    path), bob (m, little step bounce), jitter (0..1, uneven spacing), smooth (corner rounding passes, default 3)}.
    The walkers are NOT parented (Follow Path already applies the path's world transform, which follows `root`)."""
    import random
    from mathutils import Matrix, Euler
    recolor = recolor or {}
    pts = [Vector((list(p) + [0, 0, 0])[:3]) for p in spec.get("path", [])]
    if len(pts) < 3:
        return []
    for _ in range(int(spec.get("smooth", 3))):                     # Chaikin: round the corners of the closed loop
        nxt = []
        for i, a in enumerate(pts):
            b = pts[(i + 1) % len(pts)]
            nxt += [a.lerp(b, 0.25), a.lerp(b, 0.75)]
        pts = nxt
    seg = [(pts[(i + 1) % len(pts)] - pts[i]).length for i in range(len(pts))]
    L = sum(seg)
    n = max(24, int(L / 0.01))                                        # resample evenly: constant walking speed
    even, d, i, acc = [], 0.0, 0, 0.0
    for k in range(n):
        d = L * k / n
        while acc + seg[i] < d:
            acc += seg[i]; i += 1
        even.append(pts[i].lerp(pts[(i + 1) % len(pts)], (d - acc) / max(seg[i], 1e-9)))
    cu = bpy.data.curves.new(f"{name}.path", "CURVE")
    cu.dimensions, cu.use_path, cu.twist_mode = "3D", True, "Z_UP"
    sp = cu.splines.new("POLY")
    sp.points.add(len(even) - 1)
    for p, v in zip(sp.points, even):
        p.co = (v.x, v.y, v.z, 1.0)
    sp.use_cyclic_u = True
    path = bpy.data.objects.new(f"{name}.path", cu)
    col.objects.link(path)
    path.parent = root
    path.hide_render = True
    me = bpy.data.meshes.new(f"{name}.walker")                       # one shared mesh for every walker
    bm = bmesh.new()
    mats = []
    for p in spec.get("parts", []):
        size = _size(p)
        at = list(p.get("at", [0, 0]))
        if len(at) == 2:
            at = [at[0], at[1], size[2] / 2]
        copies = [Vector(at)]
        mir = str(p.get("mirror", "")).lower()
        for ax in mir:
            m = Vector(at); m["xyz".index(ax)] *= -1; copies.append(m)
        color = p.get("color", "#888888")
        color = recolor.get(str(color).lower(), color)
        mt = mat(color, p.get("glow", 0), p.get("rough", 0.8), p.get("metal", 0.0), float(p.get("alpha", 1.0)))
        if mt not in mats:
            mats.append(mt)
        rot = [math.radians(float(a)) for a in (list(p.get("rot", [0, 0, 0])) + [0, 0, 0])[:3]]
        for ci, c in enumerate(copies):
            r = list(rot)
            if ci and "y" in mir:
                r[0], r[2] = -r[0], -r[2]
            if ci and "x" in mir:
                r[1], r[2] = -r[1], -r[2]
            pb = primitive(p.get("shape", "box"), size, p.get("segs", 6), float(p.get("top", 1.0)))
            bmesh.ops.transform(pb, matrix=Matrix.Translation(c) @ Euler(r).to_matrix().to_4x4(), verts=pb.verts)
            tmp = bpy.data.meshes.new("_tmp"); pb.to_mesh(tmp); pb.free()
            nf = len(bm.faces)
            bm.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)
            bm.faces.ensure_lookup_table()
            for f in bm.faces[nf:]:
                f.material_index = mats.index(mt)
    bm.to_mesh(me); bm.free()
    for poly in me.polygons:
        poly.use_smooth = False
    for mt in mats:
        me.materials.append(mt)
    cnt, rate = int(spec.get("count", 10)), float(spec.get("speed", 0.03)) / max(L, 1e-6)
    phase0, bob, jit = float(spec.get("phase", 0)), float(spec.get("bob", 0)), float(spec.get("jitter", 0.3))
    rnd = random.Random(len(name) * 31 + cnt)
    out = []
    for k in range(cnt):
        ob = bpy.data.objects.new(f"{name}.walker{k:02d}", me)
        col.objects.link(ob)
        c = ob.constraints.new("FOLLOW_PATH")
        c.target, c.use_curve_follow, c.use_fixed_location = path, True, True
        c.forward_axis, c.up_axis = ("FORWARD_X", "UP_Z") if rate >= 0 else ("TRACK_NEGATIVE_X", "UP_Z")
        ph = (phase0 + (k + rnd.uniform(-0.5, 0.5) * jit) / cnt) % 1.0
        fc = c.driver_add("offset_factor")
        _fps_driver(fc.driver, f"fmod(frame / max(fps, 1) * {rate:.6f} + {ph + 100:.6f}, 1)")
        if bob:                                                       # little step bounce, each walker out of step
            fz = ob.driver_add("location", 2)
            _fps_driver(fz.driver, f"{bob:.5f} * abs(sin(frame / max(fps, 1) * 18.85 + {k * 1.7:.3f}))")
        out.append(ob)
    root["march"] = int(root.get("march", 0)) + cnt
    return out


def _fps_driver(drv, expr):
    """a SCRIPTED driver with `fps` = the rendering scene's fps (like spin)."""
    drv.type = "SCRIPTED"
    v = drv.variables.new()
    v.name = "fps"
    try:
        v.type = "CONTEXT_PROP"
        v.targets[0].context_property = "ACTIVE_SCENE"
    except Exception:
        v.type = "SINGLE_PROP"
        v.targets[0].id_type = "SCENE"
        v.targets[0].id = bpy.context.scene
    v.targets[0].data_path = "render.fps"
    drv.expression = expr


def build_recipe(recipe, name, col, offset=(0, 0, 0), rot_z=0.0, scale=1.0, lights=True, recolor=None, screen=None):
    """Build a prop recipe into `col` under one parent empty. Returns the empty. recolor = {old hex: new hex}.
    screen = content for every part with a "screen" key (see screen_mat); overrides the recipe's own (idle) content.
    A recipe with "model": <absolute path> imports that file instead of (or as well as) building parts."""
    recolor = {str(k).lower(): v for k, v in (recolor or {}).items()}
    root = bpy.data.objects.new(name, None)
    root.empty_display_size = 0.3
    col.objects.link(root)
    if recipe.get("model"):
        import_model(recipe["model"], name, col, root, recipe.get("height"), int(recipe.get("max_faces", MAX_FACES)))
    import json as _j
    groups = {}
    allg = dict(recipe.get("groups") or {})
    for g, pv in (recipe.get("pivots") or {}).items():         # prop.yaml "pivots": {g: {at, spin, ...}} = a group at `at`
        if g not in allg and isinstance(pv, dict):
            allg[g] = {"pivot": pv.get("at", [0, 0, 0]), **({"spin": pv["spin"]} if pv.get("spin") else {})}
    for g, gd in allg.items():          # hinged / removable sub-parts
        e = bpy.data.objects.new(f"{name}.{g}", None)
        e.empty_display_size = 0.05
        col.objects.link(e)
        pv = (list(gd.get("pivot", [0, 0, 0])) + [0, 0, 0])[:3]
        e.parent, e.location = root, Vector(pv)
        groups[g] = (e, Vector(pv))
        if gd.get("spin"):                                        # constant spin: revs/second per axis, e.g. [0, 0, 1]
            spin(e, gd["spin"])
    root["groups"] = _j.dumps({g: {"empty": e.name, "pivot": list(pv)} for g, (e, pv) in groups.items()})
    root["poses"] = _j.dumps(recipe.get("poses") or {})
    if recipe.get("clock"):
        root["clock"] = 1                                        # animated clock: see clock_keys()
    k = 0
    for p in recipe.get("parts", []):
        size = _size(p)
        at = list(p.get("at", [0, 0]))
        if len(at) == 2:
            at = [at[0], at[1], size[2] / 2]
        copies = [Vector(at)]
        arr = p.get("array")
        if arr:
            step = Vector((list(arr.get("step", [0.5, 0, 0])) + [0, 0, 0])[:3])
            copies = [Vector(at) + step * i for i in range(int(arr.get("count", 2)))]
        mir = str(p.get("mirror", "")).lower()
        if mir:
            extra = []
            for c in copies:
                m = c.copy()
                for ax in mir:
                    m["xyz".index(ax)] *= -1
                extra.append(m)
            copies += extra
        color = p.get("color", "#888888")
        color = recolor.get(str(color).lower(), color)
        if p.get("screen") is not None:                    # emissive screen (animated idle / a colour / a picture / a clip)
            material = screen_mat(screen if screen is not None else p["screen"], size[0], size[2], float(p.get("glow") or 2.5), k)
        else:
            material = mat(color, p.get("glow", 0), p.get("rough", 0.8), p.get("metal", 0.0), float(p.get("alpha", 1.0)))
        rot = [math.radians(float(a)) for a in (list(p.get("rot", [0, 0, 0])) + [0, 0, 0])[:3]]
        grp = groups.get(p.get("group"))
        for ci, c in enumerate(copies):
            if p.get("shape") == "text":
                bm = text_mesh(p.get("text", "TEXT"), size, float(p.get("wrap", 0) or 0), p.get("font"))
            else:
                bm = primitive(p.get("shape", "box"), size, p.get("segs", 8), float(p.get("top", 1.0)), p.get("arc", 360), p.get("start", 0))
            ob = _mesh(f"{name}.{k:02d}", bm, material, col)
            r = list(rot)
            if mir and ci >= len(copies) // 2 and "x" in mir:
                r[1], r[2] = -r[1], -r[2]
            ob.location, ob.rotation_euler = (c - grp[1]) if grp else c, r
            ob.parent = grp[0] if grp else root
            k += 1
    if lights:
        for i, l in enumerate(recipe.get("lights", [])):
            kind = str(l.get("kind", "point")).upper()
            ld = bpy.data.lights.new(f"{name}.L{i}", kind if kind in ("POINT", "SPOT", "AREA") else "POINT")
            ld.energy = float(l.get("power", 100))
            ld.color = hex_lin(l.get("color", "#ffe2b0"))
            if hasattr(ld, "shadow_soft_size"):
                ld.shadow_soft_size = float(l.get("size", 0.2))
            if kind == "AREA":
                ld.size = float(l.get("size", 1.0))
            lo = bpy.data.objects.new(f"{name}.L{i}", ld)
            lo.location = Vector((list(l.get("at", [0, 0, 2])) + [0, 0, 0])[:3])
            if kind in ("SPOT", "AREA"):
                lo.rotation_euler = (0, 0, 0)      # points down (-Z)
            col.objects.link(lo)
            lo.parent = root
    for mi, ms in enumerate(recipe.get("march") or []):           # endless walkers on a loop (ants...)
        march(ms, f"{name}.m{mi}", col, root, recolor)
    root.location = offset
    root.rotation_euler = (0, 0, math.radians(rot_z))
    root.scale = (scale, scale, scale)
    return root


def bounds(root):
    """world-space bbox (min, max) of everything under `root`."""
    bpy.context.view_layer.update()
    lo, hi = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
    return lo, hi


# ------------------------------------------------------------------ lighting
LIGHTING = {
    #            world color, world strength, sun color, sun energy, sun elevation°, sun azimuth°, exposure
    "day":       ("#9cc4ef", 1.0, "#fff4e0", 4.0, 55, -30, 0.0),
    "sunset":    ("#dcae92", 0.55, "#ff9a4d", 3.5, 10, -70, 0.0),
    "night":     ("#0d1530", 0.5, "#7d93d6", 0.25, 40, 30, 0.6),
    "interior":  ("#f0d8b8", 0.45, "#ffe1b0", 1.5, 45, -40, 0.3),
    "studio":    ("#9a9aa0", 0.5, "#ffffff", 2.0, 50, -35, -0.5),
    "overcast":  ("#c8ccd2", 1.3, "#e8ecf0", 0.8, 60, -20, 0.0),
}
LIGHTING_ALIASES = {"warm-interior": "interior", "indoor": "interior", "noite": "night", "dia": "day", "por-do-sol": "sunset",
                    "golden-hour": "sunset", "cloudy": "overcast", "nublado": "overcast"}


def lighting(sc, preset, center=(0, 2, 0)):
    name = LIGHTING_ALIASES.get(preset, preset)
    wc, ws, scol, se, el, az, ex = LIGHTING.get(name, LIGHTING["day"])
    world = bpy.data.worlds.new("W"); world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (*hex_lin(wc), 1)
    bg.inputs[1].default_value = ws
    sc.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = se
    sun.data.color = hex_lin(scol)
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(90 - el), 0, math.radians(az))
    sc.collection.objects.link(sun)
    if name == "interior":       # warm ceiling bounce + soft key
        for i, (x, y, e) in enumerate(((0, center[1], 350), (-2.5, center[1] - 2, 150))):
            ld = bpy.data.lights.new(f"Fill{i}", "AREA"); ld.energy = e; ld.size = 3; ld.color = hex_lin("#ffd9a8")
            lo = bpy.data.objects.new(f"Fill{i}", ld); lo.location = (x, y, 3.0); sc.collection.objects.link(lo)
    if name == "studio":
        for i, (x, y, z, e) in enumerate(((-2.5, -2.5, 3, 400), (2.5, -1.5, 2.5, 150), (0, 3, 3, 250))):
            ld = bpy.data.lights.new(f"Studio{i}", "AREA"); ld.energy = e; ld.size = 2
            lo = bpy.data.objects.new(f"Studio{i}", ld); lo.location = (x, y, z)
            lo.rotation_euler = (Vector(center) + Vector((0, 0, 1.2)) - Vector((x, y, z))).to_track_quat("-Z", "Y").to_euler()
            sc.collection.objects.link(lo)
    if name == "sunset":         # low warm sun + a cool sky fill from the front: warm/cool contrast, not all-orange
        ld = bpy.data.lights.new("Skyfill", "AREA"); ld.energy = 140; ld.size = 4; ld.color = hex_lin("#d6dcff")
        lo = bpy.data.objects.new("Skyfill", ld); lo.location = (-1.5, center[1] - 4, 3.0)
        lo.rotation_euler = (math.radians(60), 0, math.radians(-20)); sc.collection.objects.link(lo)
    if name == "night":          # cool fill so faces never go black
        ld = bpy.data.lights.new("Moonfill", "AREA"); ld.energy = 120; ld.size = 4; ld.color = hex_lin("#8fa6e8")
        lo = bpy.data.objects.new("Moonfill", ld); lo.location = (1.5, center[1] - 4, 3.5)
        lo.rotation_euler = (math.radians(60), 0, math.radians(20)); sc.collection.objects.link(lo)
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.exposure = ex
    return name


def eevee(sc, w, h, scale=1.0, samples=16, transparent=False):
    r = sc.render
    r.engine = "BLENDER_EEVEE"
    r.resolution_x, r.resolution_y = w, h
    r.resolution_percentage = max(1, round(scale * 100))
    r.film_transparent = transparent
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA" if transparent else "RGB"
    if scale < 1:                         # drafts: no PNG compression (faster writes; frames are throwaway)
        r.image_settings.compression = 0
    try:
        sc.eevee.taa_render_samples = samples
    except AttributeError:
        pass


def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)


def load_character(blend, collection, sc):
    """append a character collection (teacher rig) -> (collection, rig)"""
    with bpy.data.libraries.load(str(blend), link=False) as (_s, d):
        d.collections = [collection]
    col = d.collections[0]
    sc.collection.children.link(col)
    rig = next(o for o in col.objects if o.type == "ARMATURE")
    return col, rig


def camera(sc, name="Cam", lens=35):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    cam.data.lens, cam.data.sensor_fit, cam.data.sensor_width = lens, "AUTO", 36
    cam.data.clip_end = 300
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam


def aim(cam, eye, target):
    cam.location = Vector(eye)
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()


# ------------------------------------------------------------------ sets
def build_set(spec, col, lights=True):
    """spec = resolved set: {size:[w,d], floor:{color}, walls:{color,height,sides}, ground, sky, items:[{recipe, at, rot,
    scale, id}], parts, lights}. Returns {item_id: (x, y, top_z)} for pointing/walking."""
    w, d = (list(spec.get("size", [8, 6])) + [6])[:2]
    places = {}
    interior = spec.get("kind", "interior") == "interior"
    floor = spec.get("floor", {}) or {}
    ground = spec.get("ground", {}) or {}
    if interior:
        build_recipe({"parts": [{"shape": "box", "size": [w, d + 6, 0.05], "at": [0, d / 2 - 3, -0.025], "color": floor.get("color", "wood")}]},
                     "Floor", col)
        walls = spec.get("walls", {}) or {}
        wh, wc = float(walls.get("height", 3.2)), walls.get("color", "cream")
        sides = walls.get("sides", ["back", "left", "right"])
        parts = []
        if "back" in sides:
            parts.append({"shape": "box", "size": [w, 0.1, wh], "at": [0, d, wh / 2], "color": wc})
        if "left" in sides:
            parts.append({"shape": "box", "size": [0.1, d + 3, wh], "at": [-w / 2, d / 2 - 1.5, wh / 2], "color": wc})
        if "right" in sides:
            parts.append({"shape": "box", "size": [0.1, d + 3, wh], "at": [w / 2, d / 2 - 1.5, wh / 2], "color": wc})
        if walls.get("trim", True):
            parts.append({"shape": "box", "size": [w, 0.14, 0.12], "at": [0, d - 0.04, 0.06], "color": walls.get("trim_color", "darkwood")})
        if spec.get("ceiling", True):
            parts.append({"shape": "box", "size": [w, d + 6, 0.05], "at": [0, d / 2 - 3, wh], "color": walls.get("ceiling", "#f4efe6")})
        build_recipe({"parts": parts}, "Walls", col)
    else:
        build_recipe({"parts": [{"shape": "box", "size": [600, 600, 0.05], "at": [0, 150, -0.03], "color": ground.get("color", "grass")}]},
                     "Ground", col)
    for i, p in enumerate(spec.get("parts", [])):
        build_recipe({"parts": [p]}, f"Part{i}", col)
    for i, it in enumerate(spec.get("items", [])):
        rep = it.get("repeat") or {}
        n = int(rep.get("count", 1))
        step = (list(rep.get("step", [1.5, 0])) + [0])[:2]
        for j in range(n):
            x, y = float(it["at"][0]) + step[0] * j, float(it["at"][1]) + step[1] * j
            root = build_recipe(it["recipe"], f"{it.get('id', it['asset'])}.{j}" if n > 1 else str(it.get("id", it["asset"])), col,
                                (x, y, float(it["at"][2]) if len(it["at"]) > 2 else 0), float(it.get("rot", 0)), float(it.get("scale", 1)), lights,
                                screen=it.get("screen"))
            if j == 0:
                lo, hi = bounds(root)
                places[str(it.get("id", it["asset"]))] = (x, y, hi.z if hi.z > -1e8 else 1.0)
    for i, l in enumerate(spec.get("lights", [])):
        build_recipe({"lights": [l]}, f"SetLight{i}", col)
    return places


# ------------------------------------------------------------------ render look ("pretty" = the default)
def pretty(sc, center=(0, 2, 0), on=True, post=True):
    """the render look. on (default, design.yaml look.render: pretty): soft shadows, ambient occlusion + bounce light,
    screen-space reflections, a rim light that separates people from the background, filmic tone mapping and bloom
    (glowing things really glow). off (look.render: plain): flat and fast, the old look.
    post=False (transparent overlays): no tone mapping / bloom, so colors match the 2D board behind."""
    e = sc.eevee
    e.use_shadows = True
    if not on:
        return
    e.shadow_ray_count, e.shadow_step_count = 2, 8
    try:                                  # ambient occlusion + one bounce of light (EEVEE horizon scan)
        e.use_fast_gi = True
        e.fast_gi_method = "GLOBAL_ILLUMINATION"
        e.fast_gi_distance, e.fast_gi_quality = 1.5, 0.5
    except (AttributeError, TypeError):
        pass
    try:                                  # reflections (screen space: cheap, a "naive" mirror on floors and cars)
        e.use_raytracing = True
        e.ray_tracing_method = "SCREEN"
        e.ray_tracing_options.trace_max_roughness = 0.62
        e.ray_tracing_options.screen_trace_quality = 0.5
    except (AttributeError, TypeError):
        pass
    for o in sc.objects:                  # softer shadow edges
        if o.type == "LIGHT" and o.data.type == "SUN":
            o.data.angle = math.radians(6)
    # rim light from behind + above: a bright edge on hair and shoulders
    ld = bpy.data.lights.new("Rim", "AREA"); ld.energy = 260; ld.size = 3; ld.color = hex_lin("#fff1dc")
    lo = bpy.data.objects.new("Rim", ld); lo.location = (center[0] + 1.5, center[1] + 4.5, 4.2)
    lo.rotation_euler = (Vector((center[0], center[1], 1.2)) - lo.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(lo)
    if not post:
        return
    try:                                  # tone mapping: highlights roll off instead of clipping to flat white
        sc.view_settings.view_transform = "Khronos PBR Neutral"    # keeps the designed colors (AgX greys them out)
        sc.view_settings.look = "None"
    except TypeError:
        pass
    try:                                  # bloom: compositor Glare (Blender 4.4+/5.x node-group compositor)
        ng = bpy.data.node_groups.new("Pretty", "CompositorNodeTree")
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        rl = ng.nodes.new("CompositorNodeRLayers")
        gl = ng.nodes.new("CompositorNodeGlare")
        out = ng.nodes.new("NodeGroupOutput")
        gl.inputs["Type"].default_value = "Bloom"
        gl.inputs["Threshold"].default_value = 0.9
        gl.inputs["Strength"].default_value = 0.35
        gl.inputs["Size"].default_value = 0.6 if gl.inputs["Size"].type == "VALUE" else 7
        ng.links.new(rl.outputs["Image"], gl.inputs["Image"])
        ng.links.new(gl.outputs[0], out.inputs[0])
        sc.compositing_node_group = ng
    except Exception as ex:               # older Blender / API drift: no bloom, everything else stays
        print(f"[pretty] bloom skipped: {ex}")
