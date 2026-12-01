# Teacher — low-poly rigged character

Old teacher: white messy hair + beard, round glasses, tweed jacket with elbow patches, red tie, pointer stick.
~1.75 m, ~800 faces, flat shaded, faces **-Y**, Z up, feet at origin. Blender 5.1+.

![front](preview_front.png)

## Files

| File | What |
|---|---|
| `teacher.blend` | **The asset.** Collection `Teacher` (rig + parts + aim targets), marked as asset, tags `character lowpoly rigged`. No animation inside. |
| `gen_teacher.py` | Builds the mesh parts (edit here to change the look). |
| `rig_teacher.py` | Builds the armature, parents parts, adds constraints, **writes `teacher.blend`**. |
| `preview_teacher.py` | Renders `preview_front/34/face.png`. |
| `animations/teacher_anim.py` | **Animation library** — parameterized, chainable functions. |
| `animations/examples/demo_classroom.py` | Full example: walk → point → tap → walk to camera talking. `demo.mp4` = its render. |

**Rebuild after changing the look:** run `gen_teacher.py` then `rig_teacher.py` (Scripting tab → Run, or via MCP).

## Bringing him into a project

```python
import bpy
with bpy.data.libraries.load(r"C:\Users\henri\OneDrive\Área de Trabalho\posts\assets\characters\teacher\teacher.blend", link=False) as (src, dst):
    dst.collections = ["Teacher"]
col = dst.collections[0]
bpy.context.scene.collection.children.link(col)
rig = next(o for o in col.objects if o.type == "ARMATURE")   # "Teacher" (or "Teacher.001" for a 2nd copy)
```

Or: File → Append → `teacher.blend` → Collection → `Teacher`. Or add `C:\Users\henri\OneDrive\Área de Trabalho\posts\assets` as an Asset Library
(Preferences → File Paths) and drag from the Asset Browser. **Append, don't link** — animation needs a local copy.
Each copy brings its own aim targets, so several teachers in one scene are fine.

## The rig

Rigid (segmented) rig: every mesh part is parented to one bone, no weights. Move the **armature object** to move
the character (root motion); bones only pose him.

```
hips ─ spine ─ chest ─ neck ─ head ─ jaw (beard)
  │              ├─ upper_arm.L ─ forearm.L ─ hand.L
  │              └─ upper_arm.R ─ forearm.R ─ hand.R (pointer stick)
  ├─ thigh.L ─ shin.L ─ foot.L
  └─ thigh.R ─ shin.R ─ foot.R
```

**Convention** — every bone: local Y along the bone, local Z forward. So `rotation_euler.x > 0` swings the bone's
tip **forward** (leg/arm forward, head/spine nod forward); knees bend with **negative** x. Rotation mode XYZ.

| Control | What it does |
|---|---|
| Object `Teacher` location / rotation Z | where he is / which way he faces (heading 0 = facing -Y) |
| `hips` location Y | bob up/down |
| `jaw` location + rotation | mouth open (beard drops, dark mouth shows) |
| `Teacher_PointTarget` (empty) | where the stick aims; constraint **Point** on upper_arm.R / forearm.R / hand.R |
| `Teacher_LookTarget` (empty) | where the face looks; constraint **Look** on head |

Point/Look constraint **influence** 0 = off, 1 = fully aiming. The library keys influence + target for you.
When a gesture ends, its influence blends back to 0 (rest pose) over `blend` frames.

### Joint limits

Every bone has a **Limit Rotation** constraint (named `Limit`, local space, last in the stack) so neither keyed
poses nor the Point/Look aim can bend him unnaturally. Degrees, X = swing fwd(+)/back(-), Y = twist, Z = side bend:

| Bone | X | Y (twist/yaw) | Z |
|---|---|---|---|
| head | -35 … 40 | **±60** | ±25 |
| neck | -20 … 30 | ±30 | ±15 |
| spine / chest | -20 … 35 / 30 | ±30 | ±20 |
| hips | ±30 | ±45 | ±20 |
| jaw | -20 … 5 | 0 | 0 |
| upper_arm | -60 … 170 | ±90 | ±100 |
| forearm.L / .R | -5 … 150 / -95 … 60 (rest is bent) | ±80 | ±30 |
| hand | ±70 | ±80 | ±40 |
| thigh | -40 … 110 | ±30 | ±35 |
| shin | -150 … 0 (knee bends back only) | 0 | 0 |
| foot | ±45 | ±20 | ±20 |

Change them in `LIMITS` in `rig_teacher.py` and rebuild. Keep `HEAD_YAW_LIMIT` in `teacher_anim.py` in sync with the
head's Y limit.

## Animation library

```python
import sys, importlib
sys.path.insert(0, r"C:\Users\henri\OneDrive\Área de Trabalho\posts\assets\characters\teacher\animations")
import teacher_anim as ta; importlib.reload(ta)
```

Every function keys from `start` and **returns the end frame** → chain them. Positions are world metres.

| Function | Params (defaults) | Notes |
|---|---|---|
| `place(rig, (x,y), facing=None, frame=1)` | `facing`: point or radians | set start position |
| `walk_to(rig, (x,y), start, speed=0.7, step=0.38, lean=0.08, turn_frames=10, arm_swing=1.0)` | speed m/s, step m | turns first, straight line, eases in/out |
| `turn_to(rig, (x,y), start, frames=10)` | | shuffles feet while turning |
| `point_at(rig, (x,y,z), start, duration=48, blend=8, face=True, look=True)` | | stick aims at point, head follows |
| `tap(rig, (x,y,z), start, taps=3, gap=8, blend=8, face=True)` | | point + tapping jabs |
| `look_at(rig, (x,y,z), start, duration=48, blend=8, turn_body=True)` | | head turns ≤60°; further round → body turns to face it (`turn_body=False`: head just stops at the limit) |
| `talk(rig, start, end, intensity=1.0, seed=0, gesture=True, head=True)` | | jaw syllables + head nods + left-hand gestures. **Overlay** — layer on anything |
| `idle(rig, start, end, breath=1.0, seed=0)` | | breathing + weight shift. Only while standing |
| `walk_to_camera(rig, camera, start, stop_distance=1.8, speed=0.7, talk_while_walking=True, talk_after=48, seed=0, look=True)` | | walks to camera, faces it, talks |
| `wave(rig, start, waves=3, speed=6)` | | left hand raised beside the head, waving |
| `nod(rig, start, times=2, depth=0.22)` / `shake(rig, start, times=2)` | | yes / no |
| `shrug(rig, start, hold=14)` | | forearms out, head tilt |
| `reset_pose(rig, frame)` | | key all bones to rest |

### Recipes

```python
f = ta.place(rig, (2, 0), facing=(0, -5), frame=1)
f = ta.idle(rig, f, f + 24)

# walk to something
f = ta.walk_to(rig, (-1, 1), start=f)                    # stroll
f = ta.walk_to(rig, (1, 1), start=f, speed=1.2, step=0.5) # brisk

# point to something (x, y, z)
f = ta.point_at(rig, (-2, 1.5, 1.7), start=f, duration=60)
f = ta.tap(rig, (-1.5, 1.5, 1.3), start=f, taps=2)

# walk to camera talking
f = ta.walk_to_camera(rig, bpy.data.objects["Camera"], start=f, stop_distance=2.0, talk_after=72, seed=4)

# talk while pointing (overlays stack)
s = f; f = ta.point_at(rig, (0, 2, 1.6), start=s, duration=96); ta.talk(rig, s, f, seed=1)

bpy.context.scene.frame_end = f
```

### Gotchas

- **Animate in the scene shown in the window.** Blender only evaluates animation for the active window scene
  (`bpy.context.window.scene = sc` before rendering a different scene).
- Overlays share channels: `talk` uses jaw / head rotation / forearm.L; `walk_to` uses legs, upper arms, hips,
  spine, chest; `idle` uses chest + hips → **don't run `idle` during a walk**. Point/Look use constraints, so they
  layer on top of everything.
- `walk_to` is straight-line (no pathfinding). For a route, chain several `walk_to` calls.
- Use different `seed`s so repeated talks don't look identical.
- Time scales with scene fps (tuned at 24).

## Video integration (Remotion)

For explainer videos you don't call this library directly: write a `script.yaml` and run `node posts.mjs make <name>`
from the posts root (see `../../../create_animation.md`). The engine (`video/blender/build_shot.py`) uses this library.
Gestures (`wave`/`nod`/`shake`/`shrug`) replace overlapping `talk` keys on their bones (`_clear`), so they can be
layered after `talk`.

## Extending

New animation = new function in `teacher_anim.py` following the pattern: take `rig, ..., start`, key bones with
`_key_rot / _key_loc` (or object with `_key_obj`), return the end frame. Any rig using the same bone names +
Point/Look constraints works with this library (future characters can reuse it).
