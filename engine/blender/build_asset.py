# build_asset.py — builds one library asset (prop / character / set) into a .blend + thumbnail, or renders a
# project "lookdev" still (a set with its cast under the chosen lighting).
#
#   blender -b --factory-startup --python build_asset.py -- <job.json>
#
# job = {kind: prop|character|set|lookdev, id, recipe | look | spec, blend?, thumb, width?, height?, lighting?, cast?}
# Called by the posts CLI (video/cli/library.mjs) — authors write YAML, never this JSON.
import bpy, sys, json, math
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kit

J = json.loads(Path(sys.argv[sys.argv.index("--") + 1]).read_text(encoding="utf8"))
sc = bpy.context.scene
kit.clear_scene()
col = bpy.data.collections.new(J["id"] if J["kind"] != "character" else J["id"] + "_stage")
sc.collection.children.link(col)


def frame_bbox(lo, hi, w, h, az=-35, el=18, lens=50, margin=1.15, look_z=None):
    """3/4 camera that fits the bbox."""
    c = (lo + hi) / 2
    if look_z is not None:
        c.z = look_z
    size = hi - lo
    radius = max(size.x, size.y, size.z) * 0.5 * margin + 0.05
    narrow = 2 * math.atan(18 / lens * (min(w, h) / max(w, h)))   # sensor_fit AUTO: 36 mm on the long side
    dist = radius / math.tan(narrow / 2)
    a, e = math.radians(az), math.radians(el)
    eye = c + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
    cam = kit.camera(sc, lens=lens)
    kit.aim(cam, eye, c)
    return cam


def backdrop(color="#a9a296"):
    kit.build_recipe({"parts": [{"shape": "box", "size": [40, 40, 0.02], "at": [0, 0, -0.011], "color": color},
                                {"shape": "box", "size": [40, 0.02, 20], "at": [0, 8, 10], "color": color}]}, "Backdrop", col)


kind = J["kind"]
W, H = J.get("width", 512), J.get("height", 512)
if kind == "prop":
    root = kit.build_recipe(J["recipe"], J["id"], col)
    if J["recipe"].get("show_pose"):                  # e.g. a box shown open in its thumb (the .blend keeps the rest pose)
        kit.apply_pose(root, J["recipe"]["show_pose"])
    lo, hi = kit.bounds(root)
    backdrop()
    kit.lighting(sc, "studio", center=tuple((lo + hi) / 2))
    frame_bbox(lo, hi, W, H)
elif kind == "character":
    import character
    ccol, rig = character.build(J["look"], J["collection"])
    character.save(ccol, J["blend"], J.get("description", ""))
    backdrop("#cfd8dc")
    kit.lighting(sc, "studio", center=(0, 0, 0))
    hgt = 1.95 * float(J["look"].get("height", 1.0))
    cam = kit.camera(sc, lens=50)
    vfov = 2 * math.atan(18 / 50)                      # portrait thumb: 36 mm on the vertical
    dist = hgt * 0.55 / math.tan(vfov / 2)
    a = math.radians(-25)
    kit.aim(cam, (math.sin(a) * dist, -math.cos(a) * dist, hgt * 0.55), (0, 0, hgt * 0.5))
    kit.eevee(sc, W, H, 1.0, 16)
    sc.render.filepath = J["thumb"].replace("thumb.png", "face.png")   # face close-up for review
    kit.aim(cam, (math.sin(a) * 1.1, -math.cos(a) * 1.1, hgt * 0.83), (0, 0, hgt * 0.83))
    bpy.ops.render.render(write_still=True)
    kit.aim(cam, (math.sin(a) * dist, -math.cos(a) * dist, hgt * 0.55), (0, 0, hgt * 0.5))
elif kind in ("set", "lookdev"):
    spec = J["spec"]
    kit.build_set(spec, col)
    kit.lighting(sc, J.get("lighting") or spec.get("lighting", "day"), center=(0, 2, 0))
    xs = []
    for c in J.get("cast", []):
        ccol, rig = kit.load_character(c["blend"], c["collection"], sc)
        rig.location = (c["at"][0], c["at"][1], 0)
        rig.rotation_euler.z = math.atan2(-c["at"][0] * 0.4, 1.0) if len(J["cast"]) > 1 else 0
        xs.append(c["at"][0])
    w, d = (list(spec.get("size", [8, 6])) + [6])[:2]
    cam = kit.camera(sc, lens=24 if W >= H else 20)
    span = max([abs(x) for x in xs] + [1.2])
    dist = 4.6 + span * (1.2 if W < H else 0.6)
    kit.aim(cam, (0, 1.5 - dist, 1.7), (0, 2.2, 1.15))
else:
    raise SystemExit(f"unknown kind {kind}")

if kind in ("prop", "set") and J.get("blend"):
    col.asset_mark()
    col.asset_data.description = J.get("description", "")
    posed = kind == "prop" and J["recipe"].get("show_pose")
    if posed:
        kit.apply_pose(root, "rest")
    bpy.data.libraries.write(J["blend"], {col}, fake_user=True, compress=True)
    if posed:
        kit.apply_pose(root, posed)

kit.eevee(sc, W, H, 1.0, 16)
if kind == "lookdev":
    kit.pretty(sc, (0, 2, 0), J.get("render", "pretty") != "plain")
sc.render.filepath = J["thumb"]
bpy.ops.render.render(write_still=True)
print(f"ASSET {J['id']} ({kind}) -> {J['thumb']}")
