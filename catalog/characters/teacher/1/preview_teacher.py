# preview_teacher.py — renders front + 3/4 previews of collection "Teacher" in an isolated scene.
import bpy, math
from mathutils import Vector

OUT = r"C:\Users\henri\OneDrive\Área de Trabalho\posts\assets\characters\teacher"
col = bpy.data.collections["Teacher"]
win_scene = bpy.context.window.scene if bpy.context.window else bpy.context.scene

sc = bpy.data.scenes.get("TeacherPreview") or bpy.data.scenes.new("TeacherPreview")
for o in list(sc.collection.objects):
    bpy.data.objects.remove(o, do_unlink=True)
if col.name not in sc.collection.children:
    sc.collection.children.link(col)

world = bpy.data.worlds.get("PreviewWorld") or bpy.data.worlds.new("PreviewWorld")
world.color = (0.55, 0.6, 0.68)
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.6, 0.68, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
sc.world = world

sun = bpy.data.objects.new("PrevSun", bpy.data.lights.new("PrevSun", "SUN"))
sun.data.energy = 3.5
sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
sc.collection.objects.link(sun)

cam = bpy.data.objects.new("PrevCam", bpy.data.cameras.new("PrevCam"))
cam.data.lens = 60
sc.collection.objects.link(cam)
sc.camera = cam

r = sc.render
for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH"):
    try:
        r.engine = eng
        break
    except TypeError:
        pass
r.resolution_x = r.resolution_y = 900
r.image_settings.file_format = "PNG"

target = Vector((0, 0, 0.95))
views = {"front": Vector((0, -4.2, 1.1)), "34": Vector((-2.6, -3.3, 1.5)), "face": Vector((-0.5, -1.4, 1.65))}
for name, pos in views.items():
    cam.location = pos
    t = Vector((0, -0.05, 1.6)) if name == "face" else target
    cam.rotation_euler = (t - pos).to_track_quat("-Z", "Y").to_euler()
    r.filepath = f"{OUT}\\preview_{name}.png"
    bpy.ops.render.render(write_still=True, scene=sc.name)

for o in (sun, cam):
    bpy.data.objects.remove(o, do_unlink=True)
print("engine", r.engine)
