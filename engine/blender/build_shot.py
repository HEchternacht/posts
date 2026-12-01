# build_shot.py — renders ONE teacher scene from a compiled plan as a transparent PNG sequence + shot.json.
#
#   blender -b --factory-startup --python build_shot.py -- <plan.json> <outDir> [--scale 0.5] [--samples 16]
#
# Called by the `posts` CLI (video/cli/blender.mjs) — authors never write plans by hand.
# plan = {kind: board|presenter, fps, width, height, frames, theme, stage, seed,
#         enter, enterFrames, exit, exitStart, points:[{frame, hold, target, tap}], talk:[[s,e]],
#         gestures:[{frame, type}]}
#   board:     point target = [x,y,w,h] slot on the board (0..1, top-left origin)
#   presenter: point target = [fx, fy] point in the frame (0..1)
# The board surface is a HOLDOUT (transparent hole): Remotion draws the board + items behind this layer.
# shot.json gives Remotion the geometry: board rect, teacher + face rect on screen.
import bpy, sys, json, math, os
from pathlib import Path
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

HERE = Path(__file__).resolve().parent
TEACHER = Path(os.environ["TEACHER_ASSET"])     # catalog/characters/teacher/<v> (set by the CLI)
sys.path.insert(0, str(HERE))
import teacher_anim as ta
import kit

argv = sys.argv[sys.argv.index("--") + 1:]
P, OUT = json.loads(Path(argv[0]).read_text(encoding="utf8")), Path(argv[1])
def flag(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
SCALE, SAMPLES = flag("--scale", 1.0), flag("--samples", 16)

FPS, W, H, N = P["fps"], P["width"], P["height"], P["frames"]
PORTRAIT = H >= W
THEME = {"wall": "#cbb89a", "floor": "#8a6a4a", "boardFrame": "#6b4423", **P.get("theme", {})}
OUT.mkdir(parents=True, exist_ok=True)
for p in OUT.glob("*.png"):
    p.unlink()

# ------------------------------------------------------------------ scene
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
r = sc.render
r.engine = "BLENDER_EEVEE"
r.fps, r.resolution_x, r.resolution_y = FPS, W, H
r.resolution_percentage = max(1, round(SCALE * 100))
r.film_transparent = True
r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGBA"
r.filepath = str(OUT) + os.sep
sc.frame_start, sc.frame_end = 1, N
sc.view_settings.view_transform = "Standard"
try:
    sc.eevee.taa_render_samples = SAMPLES
except AttributeError:
    pass

world = bpy.data.worlds.new("W"); world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.75, 0.75, 0.8, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.7
sc.world = world
sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
sun.data.energy, sun.rotation_euler = 3.0, (math.radians(55), 0, math.radians(-25))
sc.collection.objects.link(sun)
kit.pretty(sc, (0, 0, 0), P.get("render", "pretty") != "plain", post=False)


def hex_lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def mat(name, rgb=None, holdout=False):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree
    if holdout:
        nt.nodes.remove(nt.nodes["Principled BSDF"])
        nt.links.new(nt.nodes.new("ShaderNodeHoldout").outputs[0], nt.nodes["Material Output"].inputs[0])
    else:
        nt.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1)
        nt.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    return m


def box(name, size, loc, material):
    import bmesh
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bm.to_mesh(me); bm.free(); me.materials.append(material)
    o = bpy.data.objects.new(name, me); o.location = loc; sc.collection.objects.link(o)
    return o


def camera(loc, lens):
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens, cam.data.sensor_fit, cam.data.sensor_width = lens, "HORIZONTAL", 36
    cam.location, cam.rotation_euler = loc, (math.radians(90), 0, 0)   # looks straight down +Y (no keystone)
    sc.collection.objects.link(cam); sc.camera = cam
    return cam


def to_screen(cam, p):
    """world point -> normalized screen (x right, y DOWN), like CSS."""
    v = world_to_camera_view(sc, cam, Vector(p))
    return v.x, 1 - v.y


def rect_of(cam, a, b):
    x0, y0 = to_screen(cam, a)
    x1, y1 = to_screen(cam, b)
    return {"x": min(x0, x1), "y": min(y0, y1), "w": abs(x1 - x0), "h": abs(y1 - y0)}


# ------------------------------------------------------------------ teacher
CHAR = P.get("character") or {"blend": str(TEACHER / "teacher.blend"), "collection": "Teacher"}   # any library character
with bpy.data.libraries.load(CHAR["blend"], link=False) as (_s, d):
    d.collections = [CHAR["collection"]]
sc.collection.children.link(d.collections[0])
rig = next(o for o in d.collections[0].objects if o.type == "ARMATURE")
SEED = P.get("seed", 0)
shot = {"kind": P["kind"], "frames": N, "scale": SCALE}


def face_camera(at):
    loc, _ = ta._state(rig, at)
    return ta.turn_to(rig, (loc.x, loc.y - 5), at, 10)


def walk_in(start_x, tx, ty, frames):
    """walk from start_x to (tx, ty) so that walking + facing the camera takes `frames`."""
    ta.place(rig, (start_x, ty), facing=(tx, ty), frame=1)
    speed = min(2.0, max(0.5, abs(tx - start_x) / max(0.3, (frames - 11) / FPS)))
    f = ta.walk_to(rig, (tx, ty), start=1, speed=speed, turn_frames=0)
    return face_camera(f)


def walk_out(to_x, ty, start):
    loc, _ = ta._state(rig, start)
    frames = max(14, N - start - 2)
    speed = min(2.0, max(0.5, abs(to_x - loc.x) / ((frames - 10) / FPS)))
    ta.walk_to(rig, (to_x, ty), start=start, speed=speed, turn_frames=10)


def screen_rects(cam, tx, ty):
    """teacher (whole body) + face rects on screen when standing at (tx, ty) facing the camera."""
    hz = rig.data.bones["head"].head_local.z + 0.14
    shot["teacher"] = rect_of(cam, (tx - 0.45, ty, hz + 0.25), (tx + 0.45, ty, 0))
    shot["face"] = rect_of(cam, (tx - 0.2, ty, hz + 0.25), (tx + 0.2, ty, hz - 0.25))


def animate(target_of, stand_from, stand_until):
    """points, talk, gestures, idle — shared by both kinds."""
    pts = sorted(P.get("points", []), key=lambda p: p["frame"])
    free = stand_from
    actual = []
    for i, p in enumerate(pts):
        tgt = target_of(p["target"])
        if P["kind"] == "board" and STEP:       # step along the board so the target is up-left/right of him
            loc, _ = ta._state(rig, free)
            nx = STEP(loc.x, tgt[0])
            if abs(nx - loc.x) > 0.15:
                n = round(abs(nx - loc.x) / 1.3 * FPS) + 1
                ws = max(free, p["frame"] - 14 - n - 20)
                f2 = ta.walk_to(rig, (nx, loc.y), start=ws, speed=1.3, step=0.42, turn_frames=8)
                free = face_camera(f2)
        f = max(free, p["frame"] - 14)          # turn (10) + blend so the stick arrives at p.frame
        loc, _ = ta._state(rig, f)
        if P["kind"] == "board":                 # open the body 60% toward the board, stay readable
            hc = ta._heading_to(loc, (loc.x, loc.y - 5))
            h = hc + ta._wrap(ta._heading_to(loc, tgt) - hc) * 0.6
            ta.turn_to(rig, (loc.x + math.sin(h), loc.y - math.cos(h)), f, 10)
        f += 6
        if p.get("tap"):
            end = ta.tap(rig, tgt, start=f, taps=3, face=False)
        else:
            end = ta.point_at(rig, tgt, start=f, duration=max(16, p["hold"]), face=False)
        actual.append(f + 8)
        nxt = pts[i + 1]["frame"] - 14 if i + 1 < len(pts) else 10 ** 9
        free = face_camera(end) if (P["kind"] == "board" and nxt - end > 20) else end
    shot["pointFrames"] = actual
    lip = bool(P.get("mouth"))
    for i, (s, e) in enumerate(P.get("talk", [])):
        if e - s > 6:
            ta.talk(rig, max(1, s), min(N, e), seed=SEED + i, flap=not lip)
    for m in P.get("mouth", []):                 # lip flap from the voice (audio loudness / syllables)
        ta.mouth(rig, max(1, m["start"]), m["values"][: max(0, N - m["start"])], scale=rig.get("jaw_scale", 1.35))
    for g in P.get("gestures", []):
        fn = {"wave": ta.wave, "nod": ta.nod, "shake": ta.shake, "shrug": ta.shrug}[g["type"]]
        fn(rig, start=max(1, g["frame"]))
    if stand_until - max(free, stand_from) > 24:
        ta.idle(rig, max(free, stand_from), stand_until, seed=SEED)


STEP = None   # board: fn(current_x, target_x) -> where to stand
st = P.get("stage", {})
# ================================================================== BOARD
if P["kind"] == "board":
    BW, BH = st.get("boardWidth", 2.4), st.get("boardHeight", 1.85 if PORTRAIT else 1.4)
    BZ = st.get("boardCenterZ", 2.82 if PORTRAIT else 1.75)   # portrait: board bottom is above his head
    BY = 1.0
    lens = st.get("lens", 35)
    Wv = BW / (0.86 if PORTRAIT else 0.55)                    # visible width at the board plane
    D = Wv / (2 * 18 / lens)
    Hv = Wv * H / W
    zc = BZ - 0.16 * Hv if PORTRAIT else 1.35
    cam = camera((0, BY - D, zc), lens)
    TX = st.get("teacherX", 0.42 * BW / 2 if PORTRAIT else BW / 2 + 0.55)
    TY = BY - 0.45

    wall, wood = mat("Wall", hex_lin(THEME["wall"])), mat("Wood", hex_lin(THEME["boardFrame"]))
    box("WallPlane", (20, 0.02, 12), (0, BY + 0.04, 5), wall)
    box("Floor", (20, 12, 0.02), (0, BY - 6, -0.01), mat("Floor", hex_lin(THEME["floor"])))
    box("BoardHole", (BW, 0.01, BH), (0, BY, BZ), mat("Holdout", holdout=True))
    t = 0.07
    for name, size, loc in (("FrameT", (BW + 2 * t, 0.05, t), (0, BY - 0.02, BZ + BH / 2 + t / 2)),
                            ("FrameB", (BW + 2 * t, 0.05, t), (0, BY - 0.02, BZ - BH / 2 - t / 2)),
                            ("FrameL", (t, 0.05, BH), (-BW / 2 - t / 2, BY - 0.02, BZ)),
                            ("FrameR", (t, 0.05, BH), (BW / 2 + t / 2, BY - 0.02, BZ)),
                            ("Ledge", (BW * 0.9, 0.09, 0.03), (0, BY - 0.06, BZ - BH / 2 - t - 0.01))):
        box(name, size, loc, wood)
    bpy.context.view_layer.update()
    shot["board"] = rect_of(cam, (-BW / 2, BY, BZ + BH / 2), (BW / 2, BY, BZ - BH / 2))
    screen_rects(cam, TX, TY)

    def board_point(slot):
        x, y, w, h = slot
        return (-BW / 2 + (x + w / 2) * BW, BY - 0.02, BZ + BH / 2 - (y + h / 2) * BH)

    off = Wv * (D - (BY - TY)) / D / 2 + 0.6                   # just outside the frame at his depth
    side = lambda s: off * (1 if s == "right" else -1)
    xmax = off - 0.6 - 0.45                                     # keep his body inside the frame

    def STEP(cx, tx):
        """stay if the target is 0.55..1.6 m to either side, else stand 0.85 m right (or left) of it"""
        if 0.55 <= abs(tx - cx) <= 1.6:
            return cx
        r = min(tx + 0.85, xmax)                                # prefer his right of the target
        return r if r - tx >= 0.45 else max(-xmax, tx - 0.85)
    stand = walk_in(side(P["enter"]), TX, TY, P["enterFrames"]) if P.get("enter", "none") != "none" \
        else ta.place(rig, (TX, TY), facing=(TX, TY - 5), frame=1)
    until = P.get("exitStart") or N
    animate(board_point, stand, until)
    if P.get("exit", "none") != "none":
        walk_out(side(P["exit"]), TY, until)

# ================================================================== PRESENTER (chest-up)
elif P["kind"] == "presenter":
    Hv = st.get("frameHeight", 1.7 if PORTRAIT else 1.1)    # metres visible at the teacher plane
    bottom = st.get("frameBottom", 0.95 if PORTRAIT else 1.0)
    lens = st.get("lens", 50)
    Wv = Hv * W / H
    D = Wv / (2 * 18 / lens)
    zc = bottom + Hv / 2
    cam = camera((0, -D, zc), lens)
    TX = st.get("teacherX", Wv * 0.1 if PORTRAIT else -Wv * 0.22)
    bpy.context.view_layer.update()
    screen_rects(cam, TX, 0)

    def unproject(target, depth_y=-0.3):
        nx, ny = target
        d = depth_y - cam.location.y
        return (cam.location.x + (nx - 0.5) * Wv * d / D, depth_y, zc + (0.5 - ny) * Hv * d / D)

    off = Wv / 2 + 0.7
    side = lambda s: off * (1 if s == "right" else -1)
    stand = walk_in(side(P["enter"]), TX, 0, P["enterFrames"]) if P.get("enter", "none") != "none" \
        else ta.place(rig, (TX, 0), facing=(TX, -5), frame=1)
    until = P.get("exitStart") or N
    animate(unproject, stand, until)
    if P.get("exit", "none") != "none":
        walk_out(side(P["exit"]), 0, until)
else:
    raise SystemExit(f"kind '{P['kind']}' is not rendered by Blender")


def render_frames():
    """--frames 1,40,90: render only those frames (contact sheets); else the whole animation"""
    fl = flag("--frames", "")
    if not fl:
        bpy.ops.render.render(animation=True)
        return
    for f in sorted({int(x) for x in fl.split(",") if x}):
        sc.frame_set(min(max(f, 1), N))
        sc.render.filepath = str(OUT / f"{f:04d}.png")
        bpy.ops.render.render(write_still=True)


(OUT / "shot.json").write_text(json.dumps(shot, indent=2), encoding="utf8")
# a motion (projects/<p>/custom/motions/<name>/motion.py or catalog/motions/<name>/<v>/motion.py, resolved by the CLI into
# P["motion_files"]): the scene's custom: { <name>: {args} } runs it here, after the scene is built and
# before rendering, with every name of this file in scope (P, sc, N, FPS, kit, ta, rigs/props or rig) + ARGS. No core edit needed.
for _name, _args in (P.get("custom") or {}).items():
    _f = Path((P.get("motion_files") or {}).get(_name, ""))
    if not _f.is_file():
        raise SystemExit(f"motion {_name}: file not resolved by the CLI ({_f})")
    exec(compile(_f.read_text(encoding="utf8"), str(_f), "exec"), {**globals(), "ARGS": _args or {}})


render_frames()
print(f"SHOT {OUT.name}: {N} frames -> {OUT}")
