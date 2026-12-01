"""teacher_anim.py — parameterized, chainable animations for the Teacher rig (works on any rig using the same
bone names + Point/Look constraints, see ../README.md).

Every function keys the rig starting at `start` and RETURNS THE END FRAME, so calls chain:

    f = walk_to(rig, (-1, 0), start=1)
    f = point_at(rig, (-2, 0.5, 1.6), start=f)
    f = walk_to_camera(rig, cam, start=f)

World units: metres; positions are world-space (x, y[, z]). Times: frames at scene fps.
Bone convention: rotation_euler.x > 0 swings a bone's tip forward.
"""
import bpy
import math
import random
from bpy_extras.anim_utils import action_get_channelbag_for_slot
from mathutils import Vector

LEG = 0.78  # hip-to-ankle length (m)


# ---------------------------------------------------------------- helpers
def _scene(rig=None):
    """Scene the rig lives in (falls back to the active scene)."""
    if rig is not None and rig.users_scene:
        return rig.users_scene[0]
    return bpy.context.scene


def _fps(rig=None):
    s = _scene(rig)
    return s.render.fps / s.render.fps_base


def _wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


def _state(rig, frame):
    """(location, heading) of the rig object at `frame`, read straight from its F-curves
    (frame_set only evaluates the scene shown in the window, so it can't be trusted here)."""
    cb = None
    ad = rig.animation_data
    if ad and ad.action:
        cb = action_get_channelbag_for_slot(ad.action, ad.action_slot)

    def ev(path, i, default):
        fc = cb.fcurves.find(path, index=i) if cb else None
        return fc.evaluate(frame) if fc else default

    loc = Vector([ev("location", i, rig.location[i]) for i in range(3)])
    return loc, ev("rotation_euler", 2, rig.rotation_euler.z)


def _key_obj(rig, frame, loc=None, rz=None):
    if loc is not None:
        rig.location = loc
        rig.keyframe_insert("location", frame=frame)
    if rz is not None:
        rig.rotation_euler.z = rz
        rig.keyframe_insert("rotation_euler", index=2, frame=frame)


def _key_rot(rig, bone, frame, rot):
    pb = rig.pose.bones[bone]
    pb.rotation_euler = rot
    pb.keyframe_insert("rotation_euler", frame=frame)


def _key_loc(rig, bone, frame, loc):
    pb = rig.pose.bones[bone]
    pb.location = loc
    pb.keyframe_insert("location", frame=frame)


def _heading_to(frm, to):
    """Object Z rotation that makes the character (modelled facing -Y) face from `frm` toward `to`."""
    dx, dy = to[0] - frm[0], to[1] - frm[1]
    return math.atan2(dx, -dy)


def _constraint(rig, bone, name):
    return rig.pose.bones[bone].constraints[name]


def _interp(idb, path, frame, kind="CONSTANT"):
    """set the interpolation of idb's keys on `path` at `frame` (the user-pref route is ignored in background mode)"""
    ad = idb.animation_data
    cb = action_get_channelbag_for_slot(ad.action, ad.action_slot) if ad and ad.action else None
    for fc in (cb.fcurves if cb else []):
        if fc.data_path == path:
            for kp in fc.keyframe_points:
                if abs(kp.co.x - frame) < 0.5:
                    kp.interpolation = kind


def _key_target(empty, frame, loc):
    """Key an aim target with CONSTANT interpolation (it jumps, never drifts between calls)."""
    prefs = bpy.context.preferences.edit
    old = prefs.keyframe_new_interpolation_type
    prefs.keyframe_new_interpolation_type = "CONSTANT"
    try:
        empty.location = loc
        empty.keyframe_insert("location", frame=frame)
        _interp(empty, "location", frame)
    finally:
        prefs.keyframe_new_interpolation_type = old


def _key_influence(rig, bones, cname, start, end, blend):
    blend = max(1, min(blend, (end - start) // 2))
    for b in bones:
        c = _constraint(rig, b, cname)
        for f, v in ((start, 0.0), (start + blend, 1.0), (end - blend, 1.0), (end, 0.0)):
            c.influence = v
            c.keyframe_insert("influence", frame=f)


# ---------------------------------------------------------------- placement
def place(rig, location, facing=None, frame=1):
    """Put the character at `location` (x, y) and key it. `facing`: a point (x, y) to face, or heading radians."""
    loc = Vector((location[0], location[1], 0.0))
    rz = None
    if facing is not None:
        rz = facing if isinstance(facing, (int, float)) else _heading_to(loc, facing)
    _key_obj(rig, frame, loc, rz if rz is not None else rig.rotation_euler.z)
    return frame


def reset_pose(rig, frame):
    """Key every bone back to rest at `frame`."""
    for pb in rig.pose.bones:
        _key_rot(rig, pb.name, frame, (0, 0, 0))
    _key_loc(rig, "hips", frame, (0, 0, 0))
    _key_loc(rig, "jaw", frame, (0, 0, 0))
    return frame


# ---------------------------------------------------------------- locomotion
def turn_to(rig, target, start=None, frames=10):
    """Rotate in place to face `target` (x, y). Shortest direction. Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    loc, rz0 = _state(rig, start)
    rz1 = rz0 + _wrap(_heading_to(loc, target) - rz0)
    if abs(rz1 - rz0) < 0.03:
        return start
    _key_obj(rig, start, rz=rz0)
    # little shuffle steps while turning
    for i, side in ((frames // 3, "L"), (2 * frames // 3, "R")):
        _key_rot(rig, f"thigh.{side}", start + i, (0.25, 0, 0))
        _key_rot(rig, f"shin.{side}", start + i, (-0.45, 0, 0))
        for f in (start + i - frames // 3, start + i + frames // 3):
            _key_rot(rig, f"thigh.{side}", f, (0, 0, 0))
            _key_rot(rig, f"shin.{side}", f, (0, 0, 0))
    _key_obj(rig, start + frames, rz=rz1)
    return start + frames


def walk_to(rig, target, start=None, speed=0.7, step=0.38, lean=0.08, turn_frames=10, arm_swing=1.0):
    """Turn toward `target` (x, y) and walk there in a straight line.

    speed      m/s (0.7 = old-man stroll, 1.2 = brisk)
    step       metres per step (stride = 2*step)
    lean       forward spine lean while walking (radians)
    turn_frames frames used to turn first (0 = no turn)
    arm_swing  multiplier for arm swing (right arm swings less: it holds the pointer)
    Returns the end frame (character stands in rest pose there).
    """
    start = _scene(rig).frame_current if start is None else start
    loc0, _ = _state(rig, start)
    tgt = Vector((target[0], target[1], loc0.z))
    d = tgt - loc0
    dist = d.length
    if dist < 0.01:
        return start
    f0 = turn_to(rig, tgt, start, turn_frames) if turn_frames else start
    _, heading = _state(rig, f0)

    fps = _fps(rig)
    dur = dist / speed
    n = max(2, round(dur * fps))
    cycle = 2 * step / speed                    # seconds per full stride (L+R)
    A = math.asin(min(0.9, step / (2 * LEG)))   # thigh swing amplitude
    K = A * 1.6                                 # knee bend amplitude
    half = cycle / 2

    for i in range(n + 1):
        f = f0 + i
        t = i / fps
        w = max(0.0, min(1.0, t / half, (dur - t) / half))      # ease stride in/out
        ph = 2 * math.pi * t / cycle
        _key_obj(rig, f, loc0 + d * (i / n), heading)
        for side, off in (("L", 0.0), ("R", math.pi)):
            th = A * math.sin(ph + off) * w
            kn = -K * max(0.0, math.cos(ph + off)) * w          # bend while the leg swings forward
            _key_rot(rig, f"thigh.{side}", f, (th, 0, 0))
            _key_rot(rig, f"shin.{side}", f, (kn, 0, 0))
            _key_rot(rig, f"foot.{side}", f, (-(th + kn) * 0.8, 0, 0))
        s = math.sin(ph)
        _key_rot(rig, "upper_arm.L", f, (-1.1 * A * s * w * arm_swing, 0, 0))
        _key_rot(rig, "upper_arm.R", f, (0.5 * A * s * w * arm_swing, 0, 0))
        _key_loc(rig, "hips", f, (0, -0.018 * abs(math.cos(ph)) * w, 0))   # bob (hips bone local Y = up)
        _key_rot(rig, "hips", f, (0, 0.07 * s * w, 0))                      # pelvis twist
        _key_rot(rig, "chest", f, (0, -0.09 * s * w, 0))                    # counter twist
        _key_rot(rig, "spine", f, (lean * w, 0, 0))
    return f0 + n


# ---------------------------------------------------------------- gestures
HEAD_YAW_LIMIT = math.radians(60)  # matches the head Limit Rotation in rig_teacher.py


def look_at(rig, target, start=None, duration=48, blend=8, turn_body=True):
    """Turn the head toward world point `target` (x, y, z) for `duration` frames. Returns end frame.

    The head can only turn ±60° (joint limit). turn_body=True: if the target is further round than that,
    the body turns to face it (over the first 10 frames) while the head follows.
    """
    start = _scene(rig).frame_current if start is None else start
    if turn_body:
        loc, rz = _state(rig, start)
        if abs(_wrap(_heading_to(loc, target) - rz)) > HEAD_YAW_LIMIT:
            turn_to(rig, target, start, 10)
    c = _constraint(rig, "head", "Look")
    _key_target(c.target, start, target)
    _key_influence(rig, ["head"], "Look", start, start + duration, blend)
    return start + duration


def point_at(rig, target, start=None, duration=48, blend=8, face=True, look=True):
    """Raise the pointer and aim it at world point `target` (x, y, z) for `duration` frames.

    face  turn the body toward the target first (adds 10 frames)
    look  also turn the head to the target
    Returns end frame (arm back down).
    """
    start = _scene(rig).frame_current if start is None else start
    if face:
        start = turn_to(rig, target, start, 10)
    c = _constraint(rig, "upper_arm.R", "Point")
    _key_target(c.target, start, target)
    _key_influence(rig, ["upper_arm.R", "forearm.R", "hand.R"], "Point", start, start + duration, blend)
    if look:
        look_at(rig, target, start, duration, blend, turn_body=False)
    return start + duration


def tap(rig, target, start=None, taps=3, gap=8, blend=8, face=True):
    """Point at `target` and tap it `taps` times (little forearm jabs). Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    duration = 2 * blend + taps * gap + 4
    if face:
        start = turn_to(rig, target, start, 10)
    end = point_at(rig, target, start, duration, blend, face=False)
    f = start + blend + 2
    for _ in range(taps):
        for inf, df in ((1.0, 0), (0.75, gap // 2), (1.0, gap)):
            c = _constraint(rig, "forearm.R", "Point")
            c.influence = inf
            c.keyframe_insert("influence", frame=f + df)
        f += gap
    return end


def talk(rig, start=None, end=None, intensity=1.0, seed=0, gesture=True, head=True, flap=True):
    """Talking overlay: jaw (beard) flaps in syllables, head nods/tilts, optional left-hand gestures.

    Safe to layer on top of walk_to / look_at / point_at (uses jaw, head rotation, forearm.L only).
    Returns end frame.
    """
    start = _scene(rig).frame_current if start is None else start
    end = start + 72 if end is None else end
    rng = random.Random(seed)
    # jaw bone axes in armature space -> local offset that moves the beard straight DOWN (reveals mouth)
    jb = rig.data.bones["jaw"].matrix_local.to_3x3()
    down = jb.inverted() @ Vector((0, 0.15, -1)).normalized()

    def jaw(frame, o):  # o = openness 0..1
        _key_rot(rig, "jaw", frame, (-0.04 * o, 0, 0))
        _key_loc(rig, "jaw", frame, down * 0.07 * o)

    if not flap:   # mouth driven elsewhere (see mouth())
        f = end
    else:
        jaw(start, 0)
        f = start
    while f < end - 3:
        n = rng.randint(3, 6)
        jaw(min(f + n // 2, end), rng.uniform(0.4, 1.0) * intensity)
        jaw(min(f + n, end), 0)
        f += n
        if rng.random() < 0.12:            # breath pause
            f += rng.randint(4, 10)
    if flap:
        jaw(end, 0)

    if head:
        _key_rot(rig, "head", start, (0, 0, 0))
        f = start + rng.randint(6, 12)
        while f < end - 8:
            _key_rot(rig, "head", f, (rng.uniform(-0.08, 0.14) * intensity,
                                      rng.uniform(-0.12, 0.12) * intensity,
                                      rng.uniform(-0.07, 0.07) * intensity))
            f += rng.randint(8, 16)
        _key_rot(rig, "head", end, (0, 0, 0))

    if gesture:
        _key_rot(rig, "forearm.L", start, (0, 0, 0))
        f = start + rng.randint(8, 16)
        while f < end - 14:
            _key_rot(rig, "forearm.L", f, (rng.uniform(0.5, 1.1) * intensity, 0, rng.uniform(-0.3, 0.3)))
            f += rng.randint(10, 18)
            _key_rot(rig, "forearm.L", f, (rng.uniform(0.0, 0.3), 0, 0))
            f += rng.randint(6, 14)
        _key_rot(rig, "forearm.L", end, (0, 0, 0))
    return end


def idle(rig, start=None, end=None, breath=1.0, seed=0):
    """Standing idle: slow breathing (chest), slight weight shift (hips). Use while NOT walking."""
    start = _scene(rig).frame_current if start is None else start
    end = start + 96 if end is None else end
    rng = random.Random(seed)
    fps = _fps(rig)
    period = 3.5 * fps
    ph0 = rng.uniform(0, 2 * math.pi)
    for f in range(start, end + 1, 6):
        p = 2 * math.pi * (f - start) / period + ph0
        w = min(1.0, (f - start) / 12, (end - f) / 12)
        _key_rot(rig, "chest", f, (-0.025 * math.sin(p) * breath * w, 0, 0))
        _key_rot(rig, "hips", f, (0, 0, 0.02 * math.sin(p / 2) * w))
    _key_rot(rig, "chest", end, (0, 0, 0))
    _key_rot(rig, "hips", end, (0, 0, 0))
    return end


# ---------------------------------------------------------------- combos
def walk_to_camera(rig, camera, start=None, stop_distance=1.8, speed=0.7, talk_while_walking=True,
                   talk_after=48, seed=0, look=True):
    """Walk toward `camera` (object), stop `stop_distance` m in front of it, facing it, head on camera,
    talking while walking (+ `talk_after` frames once arrived). Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    loc0, _ = _state(rig, start)
    # matrix_world is stale for objects created this run; unparented -> location is exact
    cam = (camera.matrix_world.translation if camera.parent else camera.location).copy()
    flat = Vector((cam.x - loc0.x, cam.y - loc0.y, 0))
    dist = max(0.0, flat.length - stop_distance)
    tgt = loc0 + flat.normalized() * dist
    end_walk = walk_to(rig, (tgt.x, tgt.y), start, speed=speed)
    end = end_walk + talk_after
    if talk_while_walking or talk_after:
        talk(rig, start if talk_while_walking else end_walk, end, seed=seed)
    if look:
        look_at(rig, cam, start, end - start, blend=10, turn_body=False)
    return end


# ---------------------------------------------------------------- one-shot gestures
def _clear(rig, bones, start, end, prop="rotation_euler"):
    """Delete keys of `bones`.<prop> in [start, end] so a gesture can replace an overlay (e.g. talk) there."""
    ad = rig.animation_data
    if not (ad and ad.action):
        return
    cb = action_get_channelbag_for_slot(ad.action, ad.action_slot)
    paths = {f'pose.bones["{b}"].{prop}' for b in bones}
    for fc in cb.fcurves:
        if fc.data_path not in paths:
            continue
        while True:
            kp = next((k for k in fc.keyframe_points if start <= k.co.x <= end), None)
            if kp is None:
                break
            fc.keyframe_points.remove(kp, fast=True)
        fc.update()


def _pose_seq(rig, start, seq):
    """seq = [(frame_offset, {bone: rot}), ...]; clears those bones over the span first, keys every entry."""
    bones = sorted({b for _, d in seq for b in d})
    end = start + seq[-1][0]
    _clear(rig, bones, start, end)
    for off, d in seq:
        for b, rot in d.items():
            _key_rot(rig, b, start + off, rot)
    return end


def wave(rig, start=None, waves=3, speed=6):
    """Wave hello/goodbye with the free (left) hand raised beside the head. Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    rest = {"upper_arm.L": (0, 0, 0), "forearm.L": (0, 0, 0), "hand.L": (0, 0, 0)}
    up = {"upper_arm.L": (2.4, 0, -0.6), "forearm.L": (0.8, 0, 0), "hand.L": (0, 0, 0)}
    seq = [(0, rest), (10, up)]
    f = 10
    for i in range(waves * 2):
        f += speed
        k = 1 if i % 2 == 0 else -1
        seq.append((f, {"upper_arm.L": (2.4, 0, -0.6 - 0.18 * k), "forearm.L": (0.8, 0, 0.45 * k), "hand.L": (0, 0, 0.3 * k)}))
    seq += [(f + speed, up), (f + speed + 12, rest)]
    return _pose_seq(rig, start, seq)


def nod(rig, start=None, times=2, depth=0.22):
    """Nod yes. Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    seq, f = [(0, {"head": (0, 0, 0)})], 0
    for _ in range(times):
        seq += [(f + 5, {"head": (depth, 0, 0)}), (f + 10, {"head": (-0.03, 0, 0)})]
        f += 10
    seq.append((f + 5, {"head": (0, 0, 0)}))
    return _pose_seq(rig, start, seq)


def shake(rig, start=None, times=2, amount=0.3):
    """Shake head no. Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    seq, f = [(0, {"head": (0, 0, 0)})], 0
    for _ in range(times):
        seq += [(f + 5, {"head": (0, amount, 0)}), (f + 12, {"head": (0, -amount, 0)})]
        f += 12
    seq.append((f + 6, {"head": (0, 0, 0)}))
    return _pose_seq(rig, start, seq)


def shrug(rig, start=None, hold=14):
    """'Who knows?' — forearms out, palms up, head tilt. Returns end frame."""
    start = _scene(rig).frame_current if start is None else start
    rest = {"upper_arm.L": (0, 0, 0), "forearm.L": (0, 0, 0), "upper_arm.R": (0, 0, 0), "head": (0, 0, 0)}
    pose = {"upper_arm.L": (0.1, 0, -0.4), "forearm.L": (1.2, 0, 0),
            "upper_arm.R": (0.1, 0, 0.3), "head": (0.05, 0, 0.18)}
    return _pose_seq(rig, start, [(0, rest), (8, pose), (8 + hold, pose), (8 + hold + 10, rest)])


def mouth(rig, start, values, scale=1.35):
    """Cartoon lip flap from a per-frame openness curve (0..1, one value per frame from `start`), e.g. computed
    from the voice audio. Keys only where the value changes, with CONSTANT interpolation: the mouth snaps between
    shapes like a cut-out cartoon. Use with talk(..., flap=False). Returns end frame."""
    jb = rig.data.bones["jaw"].matrix_local.to_3x3()
    down = jb.inverted() @ Vector((0, 0.15, -1)).normalized()
    prefs = bpy.context.preferences.edit
    old = prefs.keyframe_new_interpolation_type
    prefs.keyframe_new_interpolation_type = "CONSTANT"
    try:
        last = None
        for i, v in enumerate(list(values) + [0]):
            if v == last:
                continue
            last = v
            o = v * scale
            _key_rot(rig, "jaw", start + i, (-0.05 * o, 0, 0))
            _key_loc(rig, "jaw", start + i, down * 0.07 * o)
            _interp(rig, 'pose.bones["jaw"].rotation_euler', start + i)
            _interp(rig, 'pose.bones["jaw"].location', start + i)
    finally:
        prefs.keyframe_new_interpolation_type = old
    return start + len(values)
