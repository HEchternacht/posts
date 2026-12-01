# build_set.py — renders ONE 3D story scene ("set" scene) from a compiled plan: a library set, its cast (teacher-rig
# characters), lighting, walks, talking + lip flap, gestures, who-looks-at-whom, and camera shots (cuts).
#
#   blender -b --factory-startup --python build_set.py -- <plan.json> <outDir> [--scale 0.5] [--samples 16]
#
# plan = {kind: "set", fps, width, height, frames, seed, set (resolved spec), lighting, enterFrames,
#         cast: [{id, blend, collection, at: [x, y], enter}], talk: [{who, s, e}], mouth: [{who, start, values}],
#         gestures: [{who, frame, type (+ point: at [x, y, z] | {cast}, hold)}], walks: [{who, frame, to: [x, y]}], shots: [{frame, shot, who}]}
# Shots: wide | two | medium <who> | close <who> | over <who> (who seen over the other's shoulder) | push | pullback.
# Clock: clock {time: "11:58", events: [{frame, time}]} sets every clock prop (ticking; jumps at the events).
# Insert shot: shots [{shot: insert, who: <set item / prop id>}] = a big close-up of that object (slow push).
# Extras: props [{id, recipe, at, rot}] + moves [{id, frame, to, dur}] (props that drive/slide), traffic {lanes:[{y, dir,
# speed, gap}], recipe, colors} (looping cars), fx [{frame, kind: explosion|sparks|flash|smoke|dust|glow|confetti, at, color?}], camera pullback (fast zoom-out).
import bpy, sys, json, math, os, zlib
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kit
import teacher_anim as ta

argv = sys.argv[sys.argv.index("--") + 1:]
P, OUT = json.loads(Path(argv[0]).read_text(encoding="utf8")), Path(argv[1])
def flag(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
SCALE, SAMPLES = flag("--scale", 1.0), flag("--samples", 16)
FPS, W, H, N = P["fps"], P["width"], P["height"], P["frames"]
PORTRAIT = H > W
SEED = P.get("seed", 0)
OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob("*.png"):
    f.unlink()

sc = bpy.context.scene
kit.clear_scene()
col = bpy.data.collections.new("Set")
sc.collection.children.link(col)
kit.build_set(P["set"], col)
kit.lighting(sc, P.get("lighting", "day"), center=(0, 2, 0))
kit.eevee(sc, W, H, SCALE, SAMPLES, transparent=False)
kit.pretty(sc, (0, 2, 0), P.get("render", "pretty") != "plain")
sc.render.fps = FPS
sc.frame_start, sc.frame_end = 1, N
sc.render.filepath = str(OUT) + os.sep

# ------------------------------------------------------------------ cast
rigs, cast = {}, {c["id"]: c for c in P["cast"]}
for c in P["cast"]:
    _, rig = kit.load_character(c["blend"], c["collection"], sc)
    rigs[c["id"]] = rig
xs = [c["at"][0] for c in P["cast"]]
CX = sum(xs) / len(xs)


def home_facing(x, y):
    """face the camera, turned toward the group's centre (reads as talking to each other)"""
    return (CX if len(xs) > 1 else x, y - 1.6)


half_w = 4.5 if not PORTRAIT else 3.0
for i, c in enumerate(P["cast"]):
    rig, (x, y) = rigs[c["id"]], c["at"]
    if c.get("enter", "none") != "none":
        sx = half_w * (1 if c["enter"] == "right" else -1)
        ta.place(rig, (sx, y), facing=(x, y), frame=1)
        frames = max(20, P.get("enterFrames", 60))
        speed = min(2.0, max(0.5, abs(x - sx) / max(0.3, (frames - 11) / FPS)))
        f = ta.walk_to(rig, (x, y), start=1, speed=speed, turn_frames=0)
        ta.turn_to(rig, home_facing(x, y), f, 10)
    else:
        ta.place(rig, (x, y), facing=home_facing(x, y), frame=1)

def _prop_xy(pid, f):
    """a scene prop's floor position at frame f (plan: at + the moves that started before f)"""
    pr = next((x for x in P.get("props", []) if x["id"] == pid), None)
    if not pr:
        return None
    xy = list(pr["at"][:2])
    for mv in sorted(P.get("moves", []), key=lambda m: m["frame"]):
        if mv["id"] == pid and mv["frame"] <= f:
            xy = list(mv["to"][:2])
    return xy


# hold: the holder first walks to the prop when it is out of reach (v1 only teleported it into the hand)
HOLD_AT = {}          # index in P["holds"] -> the frame the hand really takes it
_events = [("walk", w["frame"], w) for w in P.get("walks", [])]
_events += [("hold", h["frame"], (i, h)) for i, h in enumerate(P.get("holds", [])) if h.get("who") in rigs]
for kind, _f, ev in sorted(_events, key=lambda e: (e[1], e[0] == "hold")):
    if kind == "walk":
        rig = rigs[ev["who"]]
        f = ta.walk_to(rig, tuple(ev["to"]), start=max(1, ev["frame"]), speed=1.0, turn_frames=8)
        ta.turn_to(rig, home_facing(*ev["to"]), f, 10)
        continue
    i, h = ev
    rig, f = rigs[h["who"]], max(2, h["frame"])
    xy = _prop_xy(h["id"], f)
    if xy is None:
        continue
    loc, _ = ta._state(rig, f)
    d = Vector((xy[0] - loc.x, xy[1] - loc.y, 0))
    if d.length > 0.9:
        stop = Vector((xy[0], xy[1], 0)) - d.normalized() * 0.55      # an arm's length in front of it
        f = ta.walk_to(rig, (stop.x, stop.y), start=f, speed=1.0, turn_frames=6) + 2
    HOLD_AT[i] = f


def pos(who, f):
    loc, _ = ta._state(rigs[who], max(1, min(N, f)))
    return Vector((loc.x, loc.y, 0))


def head(who, f):
    s = rigs[who].scale.z
    return pos(who, f) + Vector((0, 0, 1.66 * s))


def nearest_other(who, f):
    others = [o for o in rigs if o != who]
    return min(others, key=lambda o: (pos(o, f) - pos(who, f)).length) if others else None


# ------------------------------------------------------------------ props that move, traffic, effects
import random
extra = bpy.data.collections.new("Extras")
sc.collection.children.link(extra)
props = {}
for pr in P.get("props", []):
    at = list(pr["at"]) + [0] * (3 - len(pr["at"]))
    ob = kit.build_recipe(pr["recipe"], pr["id"], extra, rot_z=math.radians(pr.get("rot", 0)), recolor=pr.get("recolor"), lights=False)
    ob.location = Vector(at)
    ob.rotation_euler.z = math.radians(pr.get("rot", 0))
    ob.keyframe_insert("location", frame=1)
    props[pr["id"]] = ob


for mv in sorted(P.get("moves", []), key=lambda m: m["frame"]):
    ob = props.get(mv["id"])
    if not ob:
        continue
    f0, f1 = max(1, mv["frame"]), max(2, mv["frame"] + max(1, mv["dur"]))
    sc.frame_set(f0)
    ob.keyframe_insert("location", frame=f0)
    to = list(mv["to"]) + [ob.location.z] * (3 - len(mv["to"]))
    ob.location = Vector(to)
    ob.keyframe_insert("location", frame=f1)
# clocks (props/set items built with "clock: true"): show the scene's time, tick, jump on a beat (plan clock)
CLK = P.get("clock") or {}
for ob in [o for o in bpy.data.objects if o.get("clock")]:
    kit.clock_keys(ob, CLK.get("time", "10:10"), [(e["frame"], e["time"]) for e in CLK.get("events", [])], N, FPS)

kit_lin = []          # objects whose keys must be LINEAR (driving at constant speed)
kit_lin += list(props.values())

TR = P.get("traffic")
if TR:
    rnd = random.Random(SEED * 7 + 3)
    colors = TR.get("colors") or ["#c0392b", "#2e86de", "#f1c40f", "#27ae60", "#ecf0f1", "#8e44ad", "#e67e22", "#34495e"]
    span = 34.0                                         # cars run x in [-span/2, span/2] and wrap around
    for li, lane in enumerate(TR["lanes"]):
        gap, v, d = lane.get("gap", 9.0), lane.get("speed", 12.0), lane.get("dir", 1)
        n = max(1, int(span // gap))
        step = span / n
        for k in range(n):
            ob = kit.build_recipe(TR["recipe"], f"car{li}_{k}", extra, recolor={TR.get("body", "#c0392b"): rnd.choice(colors)}, lights=False)
            ob.rotation_euler.z = 0 if d > 0 else math.pi
            x0 = -span / 2 + k * step + rnd.uniform(-0.3, 0.3) * step
            for f in range(1, N + 1):
                x = (x0 + d * v * (f - 1) / FPS + span / 2) % span - span / 2
                ob.location = Vector((x, lane["y"], 0))
                ob.keyframe_insert("location", frame=f)          # every frame: a wrap is a 1-frame jump off-screen
            kit_lin.append(ob)


def explosion(at, f0):
    """nuclear-style blast at frame f0: white flash, a boiling fireball of puffs that rises into a stem + mushroom cap
    of darker smoke, and a ground shockwave ring. Everything is hidden (scale ~0) before f0."""
    import bmesh
    x, y = at[0], at[1]
    rnd = random.Random(int(f0) * 31 + 7)
    F = lambda s: f0 + max(1, int(s * FPS))
    objs = []

    def puff(name, color, glow):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.5)
        for v in bm.verts:                      # lumpy, not a perfect ball
            v.co *= 1 + rnd.uniform(-0.12, 0.12)
        me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(name, me); ob.data.materials.append(kit.mat(color, glow, 1.0)); extra.objects.link(ob)
        objs.append(ob)
        return ob

    def keys(ob, seq):                          # seq = [(frame, (x, y, z), scale)]; hidden until the first real key
        seq = [(1, seq[0][1], 0.001), (seq[0][0] - 1 if seq[0][0] > 2 else 1, seq[0][1], 0.001)] + seq
        for f, loc, s in seq:
            ob.location = Vector(loc); ob.scale = Vector(s if isinstance(s, (tuple, list)) else (s, s, s))
            ob.keyframe_insert("location", frame=f); ob.keyframe_insert("scale", frame=f)

    # flash: a white sphere that pops and vanishes
    keys(puff("Flash", "#ffffff", 40), [(f0, (x, y, 1.2), 0.5), (F(0.08), (x, y, 1.6), 7), (F(0.35), (x, y, 2.5), 9), (F(0.6), (x, y, 3), 0.001)])
    # fireball: hot puffs that boil outward, then ride up into the cap
    TOP = 15.0
    for i in range(14):
        a = rnd.uniform(0, 6.283); r0 = rnd.uniform(0.3, 1.6); r1 = rnd.uniform(3.5, 8.0)
        hot = i % 3 == 0
        ob = puff(f"Fire{i}", "#fff0a0" if hot else ("#ff8a1e" if i % 2 else "#ff4d12"), 22 if hot else 12)
        p0 = (x + math.cos(a) * r0, y + math.sin(a) * r0 * 0.6, 1.0 + rnd.uniform(0, 1.2))
        p1 = (x + math.cos(a) * r0 * 1.8, y + math.sin(a) * r0, 3.0 + rnd.uniform(0, 2.5))
        p2 = (x + math.cos(a) * r1, y + math.sin(a) * r1 * 0.5, TOP + rnd.uniform(-1.5, 2.0))
        s1, s2 = rnd.uniform(3.0, 5.0), rnd.uniform(4.5, 7.5)
        keys(ob, [(F(0.02), p0, 0.6), (F(0.5), p1, s1), (F(2.0), ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, (p1[2] + p2[2]) / 2), s1 * 1.2), (F(4.5), p2, s2 * (0.7 if hot else 1.0))])
    # stem: a rising column of glowing dust
    for i in range(7):
        z = 1.5 + i * (TOP - 3) / 6
        ob = puff(f"Stem{i}", "#d9662c" if i < 4 else "#b8573a", 6)
        keys(ob, [(F(0.4 + i * 0.12), (x + rnd.uniform(-0.4, 0.4), y, 0.8), 1.0), (F(1.2 + i * 0.15), (x, y, z * 0.6), 2.4), (F(4.5), (x + rnd.uniform(-0.6, 0.6), y, z), 3.2 - i * 0.15)])
    # cap: darker smoke rolling around the top
    for i in range(12):
        a = 6.283 * i / 12 + rnd.uniform(-0.2, 0.2); r = rnd.uniform(6.0, 10.0)
        ob = puff(f"Smoke{i}", "#6d5048" if i % 2 else "#8a5a3c", 1.2)
        keys(ob, [(F(1.4), (x + math.cos(a) * 2, y + math.sin(a) * 1.2, TOP - 6), 2.0), (F(4.5), (x + math.cos(a) * r, y + math.sin(a) * r * 0.5, TOP + rnd.uniform(0.5, 3.5)), rnd.uniform(6, 9))])
    # shockwave: a bright ring racing across the ground
    bm = kit.primitive("torus", (1.0, 1.0, 0.08), 40)
    me = bpy.data.meshes.new("Shockwave"); bm.to_mesh(me); bm.free()
    ring = bpy.data.objects.new("Shockwave", me); ring.data.materials.append(kit.mat("#ffe2b0", 3)); extra.objects.link(ring)
    objs.append(ring)
    keys(ring, [(f0, (x, y, 0.3), (2, 2, 2)), (F(1.4), (x, y, 0.4), (55, 55, 6)), (F(2.0), (x, y, 0.4), (75, 75, 0.2))])
    # light from the blast (bright, not blinding)
    ld = bpy.data.lights.new("Blast", "POINT"); ld.color = kit.hex_lin("#ffc27a"); ld.shadow_soft_size = 4
    lo = bpy.data.objects.new("Blast", ld); lo.location = (x, y, 9); extra.objects.link(lo)
    for f, e in ((1, 0), (f0, 0), (F(0.08), 1.5e5), (F(0.6), 5e4), (F(4), 3e4)):
        ld.energy = e; ld.keyframe_insert("energy", frame=f)
    return objs


def small_fx(kind, at, f0, color=None):
    """small 3D effects at [x, y] (or [x, y, z]) from frame f0: sparks, flash, smoke, dust, glow, confetti.
    Everything is hidden (scale ~0) before f0. Returns the objects (eased like the blast)."""
    import bmesh
    x, y = at[0], at[1]
    z0 = at[2] if len(at) > 2 else 1.0
    rnd = random.Random(int(f0) * 17 + sum(map(ord, kind)))
    F = lambda s: f0 + max(1, int(s * FPS))
    objs = []

    def blob(name, col, glow, shape="ico", size=0.5):
        if shape == "box":
            bm = kit.primitive("box", (size, size * 0.6, size * 0.08), 4)
        else:
            bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=2, radius=size)
        me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(name, me); ob.data.materials.append(kit.mat(col, glow)); extra.objects.link(ob)
        objs.append(ob)
        return ob

    def keys(ob, seq, rot=None):
        seq = [(1, seq[0][1], 0.001), (max(1, seq[0][0] - 1), seq[0][1], 0.001)] + seq
        for f, loc, s in seq:
            ob.location = Vector(loc); ob.scale = Vector((s, s, s))
            ob.keyframe_insert("location", frame=f); ob.keyframe_insert("scale", frame=f)
        if rot:
            for f, r in rot:
                ob.rotation_euler = r; ob.keyframe_insert("rotation_euler", frame=f)

    def light(col, peak, dur, z=z0 + 0.5):
        ld = bpy.data.lights.new(f"FxL{f0}", "POINT"); ld.color = kit.hex_lin(col); ld.shadow_soft_size = 0.5
        lo = bpy.data.objects.new(f"FxL{f0}", ld); lo.location = (x, y - 0.5, z); extra.objects.link(lo)
        for f, e in ((1, 0), (f0, 0), (F(0.05), peak), (F(dur), 0)):
            ld.energy = e; ld.keyframe_insert("energy", frame=f)

    if kind == "sparks":                      # hot dots flying out and falling, shrinking
        c = color or "#ffd166"
        for i in range(26):
            a = rnd.uniform(0, 6.283); v = rnd.uniform(2.0, 4.5); up = rnd.uniform(1.0, 3.5)
            ob = blob(f"Spark{f0}_{i}", c if i % 3 else "#ffffff", 30, size=0.05)
            pts = []
            for k in range(6):
                t = 0.15 * k
                pts.append((F(0.02 + t), (x + math.cos(a) * v * t, y + math.sin(a) * v * t * 0.5, max(0.05, z0 + up * t - 4.9 * t * t)), 1.0 - k / 6 + 0.001))
            keys(ob, pts)
        light(c, 2500, 0.5)
    elif kind == "flash":                     # a bright pop
        c = color or "#ffffff"
        keys(blob(f"Flash{f0}", c, 40, size=0.5), [(f0, (x, y, z0), 0.3), (F(0.08), (x, y, z0), 2.6), (F(0.3), (x, y, z0), 0.001)])
        light(c, 9000, 0.35)
    elif kind in ("smoke", "dust"):           # puffs that grow and drift (smoke rises, dust spreads low)
        c = color or ("#8a8a90" if kind == "smoke" else "#b49a76")
        for i in range(10):
            a = rnd.uniform(0, 6.283); r = rnd.uniform(0.6, 1.8)
            z1 = z0 + rnd.uniform(1.5, 3.0) if kind == "smoke" else rnd.uniform(0.2, 0.6)
            ob = blob(f"Puff{f0}_{i}", c, 0.3, size=0.5)
            keys(ob, [(F(0.02 + i * 0.03), (x, y, z0 * 0.5 if kind == "dust" else z0), 0.3),
                      (F(0.6), (x + math.cos(a) * r * 0.6, y + math.sin(a) * r * 0.3, (z0 + z1) / 2), rnd.uniform(0.9, 1.4)),
                      (F(2.2), (x + math.cos(a) * r, y + math.sin(a) * r * 0.5, z1), 0.001)])
    elif kind == "glow":                      # a soft pulsing halo (magic, energy, an idea)
        c = color or "#8ecae6"
        ob = blob(f"Glow{f0}", c, 12, size=0.5)
        keys(ob, [(f0, (x, y, z0), 0.2), (F(0.3), (x, y, z0), 1.2), (F(0.8), (x, y, z0), 0.9), (F(1.3), (x, y, z0), 1.3), (F(2.0), (x, y, z0), 0.001)])
        light(c, 1800, 2.0)
    elif kind == "confetti":                  # colored paper raining down, spinning
        cols = ["#e63946", "#ffb703", "#06d6a0", "#118ab2", "#ef476f", "#ffffff"]
        for i in range(40):
            a = rnd.uniform(0, 6.283); r = rnd.uniform(0.3, 2.6)
            ob = blob(f"Conf{f0}_{i}", cols[i % len(cols)], 1.5, shape="box", size=0.16)
            px, py = x + math.cos(a) * r, y + math.sin(a) * r * 0.5
            keys(ob, [(F(0.02), (x, y, z0 + 0.5), 0.5), (F(0.35), (px * 0.7 + x * 0.3, py, z0 + 2.4 + rnd.uniform(0, 1)), 1.0),
                      (F(2.6), (px + rnd.uniform(-0.5, 0.5), py, 0.05), 1.0), (F(3.2), (px, py, 0.02), 0.001)],
                 rot=[(F(0.02), (0, 0, 0)), (F(2.6), (rnd.uniform(4, 12), rnd.uniform(4, 12), rnd.uniform(0, 6)))])
    return objs


blast = []
for fx in P.get("fx", []):
    if fx.get("kind") == "explosion":
        blast += explosion(fx["at"], max(1, fx["frame"]))
    else:
        blast += small_fx(fx["kind"], fx["at"], max(1, fx["frame"]), fx.get("color"))
FX0 = min([fx["frame"] for fx in P.get("fx", [])], default=None)

# ------------------------------------------------------------------ performance
talking = {k: [] for k in rigs}
for i, t in enumerate(P.get("talk", [])):
    if t["who"] not in rigs or t["e"] - t["s"] < 6:
        continue
    rig = rigs[t["who"]]
    ta.talk(rig, max(1, t["s"]), min(N, t["e"]), seed=SEED + i, flap=False)
    talking[t["who"]].append((t["s"], t["e"]))
    other = nearest_other(t["who"], t["s"])
    if other:   # speaker looks between the listener and the audience (face stays readable); listeners look at the speaker
        h0 = head(t["who"], t["s"])
        tgt = head(other, t["s"]).lerp(Vector((h0.x, h0.y - 3, h0.z)), 0.45)
        ta.look_at(rig, tgt, start=max(1, t["s"]), duration=max(12, t["e"] - t["s"]), blend=8, turn_body=False)
        for o in rigs:
            if o != t["who"]:
                ta.look_at(rigs[o], head(t["who"], t["s"]), start=max(1, t["s"] - 4), duration=max(12, t["e"] - t["s"]), blend=10, turn_body=False)
for m in P.get("mouth", []):
    if m.get("who") in rigs:
        rig = rigs[m["who"]]
        ta.mouth(rig, max(1, m["start"]), m["values"][: max(0, N - m["start"])], scale=rig.get("jaw_scale", 1.35))
GEST = {"wave": ta.wave, "nod": ta.nod, "shake": ta.shake, "shrug": ta.shrug}
for g in P.get("gestures", []):
    if g.get("who") not in rigs:
        continue
    if g["type"] == "point":                     # point: <prop | mark | cast> — turn to it, arm + head aim at it
        at = g["at"]
        tgt = head(at["cast"], g["frame"]) if isinstance(at, dict) else Vector(at)
        ta.point_at(rigs[g["who"]], tuple(tgt), start=max(1, g["frame"]), duration=max(16, g.get("hold", 30)), face=True)
    else:
        GEST[g["type"]](rigs[g["who"]], start=max(1, g["frame"]))
# hold / drop: a prop follows an actor's left hand (Child Of on hand.L, keyed influence), and stays where it is dropped
def _radius(ob):
    """half the footprint (x/y) of a prop: its mesh parts in their own space, scaled"""
    pts = [c.matrix_local @ Vector(v) for c in ob.children_recursive if c.type == "MESH" for v in c.bound_box]
    if not pts:
        return 0.2
    return max(max(p.x for p in pts) - min(p.x for p in pts), max(p.y for p in pts) - min(p.y for p in pts)) / 2 * max(ob.scale)


def _hand(who, f):
    sc.frame_set(f)
    rig = rigs[who]
    return (rig.matrix_world @ rig.pose.bones["hand.L"].matrix).translation.copy()
_held, _who = {}, {}   # prop id -> constraint currently on; constraint -> who
for _i, h in sorted(enumerate(P.get("holds", [])), key=lambda m: HOLD_AT.get(m[0], m[1]["frame"])):
    ob, f = props.get(h["id"]), HOLD_AT.get(_i, max(2, h["frame"]))
    if not ob or (h["who"] and h["who"] not in rigs):
        continue
    prev = _held.pop(h["id"], None)
    if prev is not None:      # let go: off, at the hand's place
        where = _hand(_who[id(prev)], f)
        prev.influence = 1; prev.keyframe_insert("influence", frame=f - 1)
        prev.influence = 0; prev.keyframe_insert("influence", frame=f)
        ob.keyframe_insert("location", frame=f - 1)
        ob.location = Vector((where.x, where.y, max(0.0, where.z - 0.05))); ob.keyframe_insert("location", frame=f)
        # it falls to the floor (v1 left it hanging in the air): keys on a gravity curve, z = h·(1 - t²)
        z0 = ob.location.z
        body, _ = ta._state(rigs[_who[id(prev)]], f)               # land clear of the feet: body radius + the prop's own half size
        clear = 0.3 + _radius(ob)
        away = Vector((where.x - body.x, where.y - body.y, 0))
        away.y = -abs(away.y)                                       # the camera looks +y: land on the side we see, not behind them
        if away.length < clear:
            away = (away.normalized() if away.length > 1e-3 else Vector((0, -1, 0))) * clear
        land = Vector((body.x, body.y, 0)) + away
        nfall = max(3, round(math.sqrt(2 * z0 / 9.81) * FPS)) if z0 > 0.02 else 0
        for k in range(1, nfall + 1):
            t = k / nfall
            ob.location = Vector((where.x + (land.x - where.x) * t, where.y + (land.y - where.y) * t, z0 * (1 - t * t))); ob.keyframe_insert("location", frame=f + k)
    if not h["who"]:
        continue
    c = ob.constraints.new("CHILD_OF")
    c.name, c.target, c.subtarget = f"hold_{h['who']}", rigs[h["who"]], "hand.L"
    _who[id(c)] = h["who"]
    c.use_scale_x = c.use_scale_y = c.use_scale_z = False
    c.set_inverse_pending = False
    c.inverse_matrix.identity()
    c.influence = 0; c.keyframe_insert("influence", frame=f - 1)
    c.influence = 1; c.keyframe_insert("influence", frame=f)
    ob.keyframe_insert("location", frame=f - 1)
    ob.location = Vector((0, 0.08, 0)); ob.keyframe_insert("location", frame=f)   # in the palm (bone space: along the hand)
    _held[h["id"]] = c
sc.frame_set(1)
for k, rig in rigs.items():     # breathe while silent
    spans, f0 = sorted(talking[k]), 1
    for s, e in spans + [(N, N)]:
        if s - f0 > 30:
            ta.idle(rig, f0, s, seed=SEED + zlib.crc32(k.encode()) % 97)   # crc32: same every run (hash() is salted per process)
        f0 = max(f0, e)

# ------------------------------------------------------------------ camera
cam = kit.camera(sc, lens=35)


def fovs(lens):
    long_ = 2 * math.atan(18 / lens)
    short = 2 * math.atan(18 / lens * min(W, H) / max(W, H))
    return (short, long_) if PORTRAIT else (long_, short)     # (horizontal, vertical)


def dist_for(w, h, lens):
    hf, vf = fovs(lens)
    return max(w / 2 / math.tan(hf / 2), h / 2 / math.tan(vf / 2))


def rotz(v, a):
    return Vector((v.x * math.cos(a) - v.y * math.sin(a), v.x * math.sin(a) + v.y * math.cos(a), v.z))


SET = P["set"]
INTERIOR = SET.get("kind", "interior") == "interior"
RW, RD = (list(SET.get("size", [8, 6])) + [6])[:2]
WH = float((SET.get("walls") or {}).get("height", 3.2))
BIG_ACTION = bool(P.get("props")) or any(fx.get("kind") == "explosion" for fx in P.get("fx", []))


def shot_view(s, f, frames=None, side=None):
    """-> (eye, target, lens). frames: every frame the shot covers (wide/two frame where everyone goes during it).
    side: the 3/4 angle for close/medium (radians; None = turned toward whoever they talk to)"""
    kind, who = s["shot"], s.get("who")
    ids = list(rigs)
    if kind in ("close", "medium", "over") and who not in rigs:
        who = ids[0]
    if kind == "over" and len(ids) < 2:
        kind = "medium"
    if kind in ("wide", "two"):
        ps = [pos(i, g) for i in ids for g in (frames or [f])]
        cx = (max(p.x for p in ps) + min(p.x for p in ps)) / 2; cy = sum(p.y for p in ps) / len(ps)
        span = max(p.x for p in ps) - min(p.x for p in ps)
        lens = 24 if kind == "wide" else 35
        if PORTRAIT:
            # a tall frame is width-bound: frame the group's width snugly and put people in the lower half
            # (place + sky above them) instead of a tiny group over an empty floor
            w = span + (1.9 if kind == "wide" else 1.0)
            if kind == "wide" and BIG_ACTION:
                w = max(w, 6.0)        # action scene (props driving, a blast): show where it comes from
            elif kind == "wide" and P.get("traffic"):
                w = max(w, 4.6)        # busy road: the cars rush past the people
            hf, vf = fovs(lens)
            d = dist_for(w, 0.1, lens)
            vis = 2 * d * math.tan(vf / 2)                      # visible height at the people
            tz = max(1.2, vis / 2 - (0.35 if kind == "wide" else 0.6))
            if INTERIOR:
                tz = min(tz, 1.5)      # never aim over the walls
            tgt = Vector((cx, cy, tz))
            return tgt + Vector((0, -d, 0.15)), tgt, lens
        w, h = (span + (3.0 if kind == "wide" else 1.4)), (2.9 if kind == "wide" else 2.1)
        d = dist_for(w, h, lens)
        tz = 1.2 if kind == "wide" else 1.25
        tgt = Vector((cx, cy, tz))
        return tgt + Vector((0, -d, 0.45 if kind == "wide" else 0.25)), tgt, lens
    p, sz = pos(who, f), rigs[who].scale.z
    other = nearest_other(who, f)
    if side is None:
        side = 0.0
        if other:   # see the face 3/4, turned toward whoever they talk to
            side = math.radians(24) * (1 if pos(other, f).x > p.x else -1)
    if kind == "medium":
        lens, tgt = 50, p + Vector((0, 0, 1.3 * sz))
        d = dist_for(1.35, 1.5, lens)     # waist up, clearly wider than close
        return tgt + rotz(Vector((0, -d, 0.05)), side), tgt, lens
    if kind == "close":
        lens, tgt = 85, p + Vector((0, 0, 1.64 * sz))
        d = dist_for(0.62, 0.7, lens)
        return tgt + rotz(Vector((0, -d, 0.02)), side), tgt, lens
    # over: `who` seen over the shoulder of `other` — camera behind other's outer shoulder, on the audience side
    po = pos(other, f)
    away = (po - p); away.z = 0
    away = away.normalized() if away.length > 1e-3 else Vector((1, 0, 0))
    so = rigs[other].scale.z
    eye = po + away * 0.5 + Vector((0, -1.25, 1.58 * so))
    tgt = p + Vector((0, 0, 1.5 * sz))
    return eye, tgt, 45


def owner(ob):
    """the cast id whose body this object belongs to (None: set geometry)"""
    people = {r: k for k, r in rigs.items()}
    while ob is not None:
        if ob in people:
            return people[ob]
        ob = ob.parent
    return None


def is_person(ob):
    return owner(ob) is not None


def fit_room(view):
    """interior: the camera stays INSIDE the room — in front of the side walls' ends, between them, under the ceiling.
    Out there it films the top of the ceiling or the outside of a wall; slide it toward the target and widen the lens."""
    if not INTERIOR:
        return view
    eye, tgt, lens = view
    ray, t = eye - tgt, 1.0
    lim_x, lim_y, lim_z = RW / 2 - 0.3, -2.7, WH - 0.35
    if abs(eye.x) > lim_x and abs(ray.x) > 1e-6:
        t = min(t, (math.copysign(lim_x, ray.x) - tgt.x) / ray.x)
    if eye.y < lim_y and ray.y < -1e-6:
        t = min(t, (lim_y - tgt.y) / ray.y)
    if eye.z > lim_z and ray.z > 1e-6:
        t = min(t, (lim_z - tgt.z) / ray.z)
    if t >= 1.0:
        return view
    t = max(0.15, t)
    return tgt + ray * t, tgt, max(14, lens * t)


def blocked(view, f, allow):
    """what stands between the target and the camera: None | "person" (someone not in `allow`) | "set" (a wall, a shelf…)"""
    eye, tgt, _ = view
    d = (eye - tgt).length
    if d < 1e-3:
        return None
    sc.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    ray = (eye - tgt) / d
    start, gone = tgt.copy(), 0.0
    for _ in range(32):
        hit, loc, _n, _i, ob, _m = sc.ray_cast(dg, start, ray, distance=max(0.0, d - gone))
        if not hit:
            return None
        o = owner(ob)
        if o is None and not ob.hide_render:
            return "set"
        if o is not None and o not in allow:
            return "person"
        gone += (loc - start).length + 0.02
        start = loc + ray * 0.02
    return None


def clear_view(view, f):
    """never film through a wall: when set geometry (a wall, a counter, a machine) sits between the subject and the camera —
    or the camera ended up inside it — move the camera in front of it and widen the lens to keep the same framing."""
    eye, tgt, lens = view
    d = (eye - tgt).length
    if d < 1e-3:
        return view
    sc.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    ray = (eye - tgt) / d
    start, gone = tgt.copy(), 0.0
    for _ in range(32):                     # people never block here (best_view already picked an angle clear of them)
        hit, loc, _n, _i, ob, _m = sc.ray_cast(dg, start, ray, distance=max(0.0, d - gone))
        if not hit:
            return view
        if not is_person(ob) and not ob.hide_render:
            break
        gone += (loc - start).length + 0.02
        start = loc + ray * 0.02
    else:
        return view
    free = max(0.6, (loc - tgt).length - 0.25)    # 25 cm in front of what blocked it
    if free >= d:
        return view
    print(f"camera: frame {f} was blocked by {ob.name} — moved in to {free:.1f} m, lens {lens} -> {max(12, lens * free / d):.0f}")
    return tgt + ray * free, tgt, max(12, lens * free / d)


def subject(s):
    who = s.get("who")
    return who if who in rigs else (list(rigs)[0] if rigs else None)


def best_view(s, f, frames=None, side=None):
    """-> (view, side). Tries other angles before accepting one where someone stands in front of the subject or a wall
    is in the way (only then the camera moves in through clear_view)."""
    kind = s["shot"]
    if kind in ("wide", "two") or not rigs:
        return clear_view(fit_room(shot_view(s, f, frames)), f), None
    who = subject(s)
    if kind == "over" and len(rigs) > 1:
        other = nearest_other(who, f)
        v = fit_room(shot_view(s, f))
        if blocked(v, f, {who, other}) != "person":
            return clear_view(v, f), None
        s = {"shot": "medium", "who": who}       # someone else in the way of the over-the-shoulder: face them instead
        print(f"camera: frame {f} over-the-shoulder on {who} blocked by a third person — medium shot instead")
    if side is not None:
        return clear_view(fit_room(shot_view(s, f, side=side)), f), side
    other = nearest_other(who, f)
    base = math.radians(24) * ((1 if pos(other, f).x > pos(who, f).x else -1) if other else 0)
    tries = [base, -base if base else math.radians(24), 0.0, math.radians(40), math.radians(-40)]
    fallback = None
    for sd in tries:
        v = fit_room(shot_view(s, f, side=sd))
        b = blocked(v, f, {who})
        if b is None:
            return v, sd
        if b == "set" and fallback is None:
            fallback = (v, sd)
    if fallback is None:
        print(f"camera: frame {f} every angle on {who} has someone in front — kept the first")
        fallback = (fit_room(shot_view(s, f, side=base)), base)
    return clear_view(fallback[0], f), fallback[1]


def insert_view(oid):
    """-> (eye, target, lens) filling the frame with object `oid` (a set item id or a scene prop id), seen from its front (-y)"""
    ob = props.get(oid) or bpy.data.objects.get(str(oid)) or bpy.data.objects.get(f"{oid}.0")
    if ob is None:
        return None
    lo, hi = kit.bounds(ob)
    if hi.z < -1e8:
        return None
    c, size = (lo + hi) / 2, hi - lo
    lens = 85
    d = dist_for(max(size.x, size.y) * 1.35, size.z * 1.35, lens)
    front = rotz(Vector((0, -1, 0)), ob.matrix_world.to_euler().z)
    eye = c + front * d + Vector((0, 0, -0.06 * d))           # a touch below: we look up at it, like a real insert
    return fit_room((eye, c, lens))


prefs = bpy.context.preferences.edit


_prev_rot = [None]


def key_cam(f, view, interp="CONSTANT"):
    eye, tgt, lens = view
    prefs.keyframe_new_interpolation_type = interp
    kit.aim(cam, eye, tgt)
    if _prev_rot[0] is not None:          # no 360° spin between two keys
        cam.rotation_euler.make_compatible(_prev_rot[0])
    _prev_rot[0] = cam.rotation_euler.copy()
    if interp == "LINEAR":
        push_like.add(f)                  # survives the "cuts must be cuts" pass below
    cam.data.lens = lens
    cam.keyframe_insert("location", frame=f)
    cam.keyframe_insert("rotation_euler", frame=f)
    cam.data.keyframe_insert("lens", frame=f)


STEP = 6    # follow: a camera key every 6 frames while the subject moves


def moving(ids, f, end):
    """does anyone in `ids` move more than 25 cm during [f, end]?"""
    for i in ids:
        p0 = pos(i, f)
        for g in range(f, end + 1, STEP):
            if (pos(i, g) - p0).length > 0.25:
                return True
    return False


old_interp = prefs.keyframe_new_interpolation_type
push_like = set()
plan = []      # (start, end, shot, subject ids) for the shot check
try:
    shots = sorted(P.get("shots", []) or [{"frame": 0, "shot": "wide"}], key=lambda s: s["frame"])
    last, last_spec = None, None
    for i, s in enumerate(shots):
        f = max(1, s["frame"] + 1)
        nxt = shots[i + 1]["frame"] + 1 if i + 1 < len(shots) else N
        end = max(f, min(N, nxt - 1))
        span = list(range(f, end + 1, STEP)) + [end]
        if s["shot"] in ("pullback", "push"):
            # start from the CURRENT framing (the previous shot recomputed here), not from where it was seconds ago
            spec = last_spec or {"shot": "wide"}
            base, _ = best_view(spec, f, span if spec["shot"] in ("wide", "two") else None)
            eye, tgt, lens = base
            key_cam(f, base, "LINEAR")
            if s["shot"] == "pullback":   # fast zoom-out (an explosion grows; the world gets small)
                stop = max(f + 1, min(N, nxt - 1, f + int(3.5 * FPS)))
                back = (eye - tgt).normalized()
                far_t = Vector((tgt.x, tgt.y + 6, 8.0))
                last = (far_t + back * 42 + Vector((0, 0, 6)), far_t, min(lens, 28))
                key_cam(stop, last, "CONSTANT")
                push_like.add(f)
            else:
                stop = max(f + 1, min(N, f + 3 * FPS, nxt - 1))
                last = fit_room((eye + (tgt - eye) * 0.28, tgt, lens))
                key_cam(stop, last, "CONSTANT")
            plan.append((f, end, s["shot"], [subject(spec)] if spec["shot"] in ("close", "medium", "over") else list(rigs)))
            continue
        kind = s["shot"]
        if kind == "insert":                      # big close-up of an object (a clock, a jar): slow push, no people check
            v = insert_view(s.get("who"))
            if v:
                eye, tgt, lens = v
                stop = max(f + 1, end)
                key_cam(f, v, "LINEAR")
                key_cam(stop, fit_room((tgt + (eye - tgt) * 0.88, tgt, lens)), "CONSTANT")
                last = v
                plan.append((f, end, kind, []))
                continue
            print(f"WARNING insert: no object \"{s.get('who')}\" in the set/props — wide instead")
            s, kind = {"shot": "wide"}, "wide"
        if kind in ("wide", "two"):
            last, _ = best_view(s, f, span)       # frames everyone over the whole shot (a walk stays inside it)
            key_cam(f, last)
            plan.append((f, end, kind, list(rigs)))
        else:
            who = subject(s)
            last, side = best_view(s, f)
            ids = [who] + ([nearest_other(who, f)] if kind == "over" and len(rigs) > 1 else [])
            if moving(ids, f, end):               # follow them while they walk; same angle the whole time (no swinging)
                key_cam(f, last, "LINEAR")
                for g in span[1:]:
                    last, _ = best_view(s, g, side=side)
                    key_cam(g, last, "LINEAR" if g < end else "CONSTANT")
            else:
                key_cam(f, last)
            plan.append((f, end, kind, [who]))
        last_spec = s
finally:
    prefs.keyframe_new_interpolation_type = old_interp


# cuts must be cuts: force CONSTANT on every camera key (LINEAR only where a push starts)
from bpy_extras.anim_utils import action_get_channelbag_for_slot
push_starts = {max(1, s["frame"] + 1) for s in shots if s["shot"] == "push"} | push_like
for idb in (cam, cam.data):
    ad = idb.animation_data
    cb = action_get_channelbag_for_slot(ad.action, ad.action_slot) if ad and ad.action else None
    for fc in (cb.fcurves if cb else []):
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR" if round(kp.co.x) in push_starts else "CONSTANT"

# shot check: at sample frames, is each subject's head inside the picture (and in front of the camera)?
from bpy_extras.object_utils import world_to_camera_view
misses = 0
for f0, f1, kind, ids in plan:
    for g in range(f0, f1 + 1, 10):
        sc.frame_set(g)
        for i in ids:
            if i is None:
                continue
            c = world_to_camera_view(sc, cam, head(i, g))
            if c.z <= 0 or not (0.0 <= c.x <= 1.0 and 0.0 <= c.y <= 1.0):
                misses += 1
                if misses <= 5: print(f"WARNING shot check: frame {g} ({kind}): {i} is out of the picture")
                break
if misses:
    print(f"WARNING shot check: {misses} sampled frame(s) with someone out of the picture")

for ob in kit_lin + blast:
    ad = ob.animation_data
    cb = action_get_channelbag_for_slot(ad.action, ad.action_slot) if ad and ad.action else None
    for fc in (cb.fcurves if cb else []):
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR" if ob in kit_lin else "SINE"
            if ob in blast: kp.easing = "EASE_OUT"

STILL = flag("--still", 0)
if STILL:   # debug: one frame + where everyone is
    sc.frame_set(STILL)
    for k in rigs:
        print("POS", k, tuple(round(v, 2) for v in pos(k, STILL)), "world", tuple(round(v, 2) for v in rigs[k].matrix_world.translation))
    print("CAM", tuple(round(v, 2) for v in cam.matrix_world.translation), cam.data.lens)
    sc.render.filepath = str(OUT / "still.png")
    bpy.ops.render.render(write_still=True)
    raise SystemExit(0)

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


(OUT / "shot.json").write_text(json.dumps({"kind": "set", "frames": N, "scale": SCALE}), encoding="utf8")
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
