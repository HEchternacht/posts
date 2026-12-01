# make_model.py — builds zombie_ant_jar_model.blend (the model imported by prop.yaml).
#   blender -b --factory-startup --python make_model.py
# Glass specimen jar (20 cm) + metal lid; inside: a stylized black carpenter ant (~8.5 cm) in the "death grip",
# mandibles clamped on the midrib under a green leaf, an Ophiocordyceps stalk (orange-brown, bulbous tip) out of
# the back of its head. Units: metres, z up, the camera looks from -y.
import bpy, bmesh, math
from pathlib import Path
from mathutils import Vector, Matrix

OUT = Path(__file__).resolve().parent / "zombie_ant_jar_model.blend"

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
col = bpy.context.scene.collection


def lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def mat(name, color, rough=0.6, metal=0.0, coat=0.0, sss=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin(color), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.08
    if sss:
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = (0.004, 0.006, 0.002)
    m.diffuse_color = (*lin(color), 1)
    return m


def glass_mat():
    m = bpy.data.materials.new("ZAJ_glass")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.93, 0.98, 1.0, 1)
    b.inputs["Roughness"].default_value = 0.02
    b.inputs["IOR"].default_value = 1.45
    b.inputs["Transmission Weight"].default_value = 1.0
    for attr, val in (("surface_render_method", "DITHERED"), ("use_raytrace_refraction", True),
                      ("thickness_mode", "SLAB"), ("use_screen_refraction", True), ("blend_method", "HASHED")):
        try:
            setattr(m, attr, val)
        except Exception:
            pass
    out = m.node_tree.nodes["Material Output"]          # thin-walled jar: EEVEE refracts through a 3 mm slab, not a solid lens
    v = m.node_tree.nodes.new("ShaderNodeValue"); v.outputs[0].default_value = 0.003
    if "Thickness" in out.inputs:
        m.node_tree.links.new(v.outputs[0], out.inputs["Thickness"])
    m.diffuse_color = (0.8, 0.9, 1.0, 0.25)
    return m


M = {
    "glass": glass_mat(),
    "lid": mat("ZAJ_lid", "#b8bec4", 0.28, 1.0),
    "lid_dark": mat("ZAJ_lid_dark", "#5d6368", 0.35, 1.0),
    "ant": mat("ZAJ_ant", "#16110f", 0.32, 0.0, coat=0.6),
    "ant_leg": mat("ZAJ_ant_leg", "#2a1a12", 0.4, 0.0, coat=0.3),
    "eye": mat("ZAJ_eye", "#0a0a0c", 0.05, 0.0, coat=1.0),
    "fungus": mat("ZAJ_fungus", "#a85a24", 0.7, sss=0.15),
    "fungus_tip": mat("ZAJ_fungus_tip", "#d08a42", 0.75, sss=0.2),
    "myc": mat("ZAJ_mycelium", "#e9dfc8", 0.9),
    "leaf_top": mat("ZAJ_leaf_top", "#2f7a33", 0.45, sss=0.1),
    "leaf_under": mat("ZAJ_leaf_under", "#6ea64e", 0.7, sss=0.1),
    "vein": mat("ZAJ_vein", "#b9d68a", 0.6),
    "twig": mat("ZAJ_twig", "#5a3d22", 0.85),
    "soil": mat("ZAJ_soil", "#3b2a1c", 0.95),
    "moss": mat("ZAJ_moss", "#4f8a2e", 0.9),
    "label": mat("ZAJ_label", "#efe6cf", 0.8),
}


def obj(name, bm, material, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    col.objects.link(o)
    if parent:
        o.parent = parent
    return o


def ellipsoid(name, c, r, material, segs=24, rings=14, parent=None, rot=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    S = Matrix.Diagonal((*r, 1.0))
    R = (rot or Matrix.Identity(3)).to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(c) @ R @ S, verts=bm.verts)
    return obj(name, bm, material, True, parent)


def tube(name, pts, r0, r1, material, segs=10, parent=None, cap=True):
    """a tapered tube through the points (r0 at the start -> r1 at the end)."""
    bm = bmesh.new()
    pts = [Vector(p) for p in pts]
    rings = []
    n = len(pts)
    prev_side = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        side = (prev_side - t * prev_side.dot(t)).normalized() if prev_side else t.orthogonal().normalized()
        prev_side = side
        up = t.cross(side)
        r = r0 + (r1 - r0) * i / (n - 1)
        ring = [bm.verts.new(p + (side * math.cos(a) + up * math.sin(a)) * r)
                for a in [2 * math.pi * k / segs for k in range(segs)]]
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(segs):
            bm.faces.new((a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]))
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj(name, bm, material, True, parent)


def bezier(p0, p1, p2, p3, n=10):
    p0, p1, p2, p3 = map(Vector, (p0, p1, p2, p3))
    out = []
    for i in range(n + 1):
        t = i / n
        out.append((1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3)
    return out


def lathe(name, prof, material, segs=48, parent=None):
    """revolve a (radius, z) profile around z."""
    bm = bmesh.new()
    rings = []
    for (r, z) in prof:
        if r < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * k / segs), r * math.sin(2 * math.pi * k / segs), z))
                          for k in range(segs)])
    for a, b in zip(rings, rings[1:]):
        if len(a) == 1:
            for k in range(segs):
                bm.faces.new((a[0], b[k], b[(k + 1) % segs]))
        elif len(b) == 1:
            for k in range(segs):
                bm.faces.new((a[k], a[(k + 1) % segs], b[0]))
        else:
            for k in range(segs):
                bm.faces.new((a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj(name, bm, material, True, parent)


root = bpy.data.objects.new("zombie_ant_jar_model", None)
col.objects.link(root)

# ---------------- jar (closed glass shell: outer wall up, inner wall down) ----------------
R, T = 0.058, 0.0028
NECK = 0.047
outer = [(0.0, 0.0), (R - 0.012, 0.0), (R - 0.004, 0.0012), (R - 0.0005, 0.006), (R, 0.012), (R, 0.140),
         (R - 0.002, 0.150), (R - 0.006, 0.157), (NECK + 0.004, 0.162), (NECK, 0.166), (NECK, 0.176),
         (NECK - T * 0.5, 0.1775)]
inner = [(NECK - T, 0.176), (NECK - T, 0.166), (NECK + 0.004 - T, 0.1615), (R - 0.006 - T, 0.1555),
         (R - 0.002 - T, 0.149), (R - T, 0.140), (R - T, 0.014), (R - T - 0.002, 0.0085), (R - 0.014, 0.0065),
         (0.0, 0.0065)]
prof = outer + inner
jar = lathe("ZAJ_jar", prof, M["glass"], 48, root)
# thread ring on the neck (hidden under the lid edge, adds a glint at the lid line)
lathe("ZAJ_thread", [(NECK, 0.1665), (NECK + 0.0015, 0.1675), (NECK, 0.1685)], M["glass"], 48, root)

# ---------------- metal lid (knurled band + top disc + inner ring) ----------------
LR = NECK + 0.0035
lid_prof = [(LR - 0.002, 0.1705), (LR, 0.171), (LR, 0.1955), (LR - 0.0015, 0.1985), (LR - 0.006, 0.2), (0.0, 0.2)]
lid = lathe("ZAJ_lid", lid_prof, M["lid"], 64, root)
bm = bmesh.new()                                                    # knurl ribs
for k in range(48):
    a = 2 * math.pi * k / 48
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((LR * math.cos(a), LR * math.sin(a), 0.1835))
                          @ Matrix.Rotation(a, 4, "Z") @ Matrix.Diagonal((0.0016, 0.0016, 0.019, 1)))
obj("ZAJ_lid_ribs", bm, M["lid"], False, root)
lathe("ZAJ_lid_inset", [(LR - 0.009, 0.2002), (LR - 0.011, 0.1992), (0.0, 0.1992)], M["lid_dark"], 64, root)
lathe("ZAJ_lid_under", [(0.0, 0.1785), (LR - 0.001, 0.1785), (LR - 0.001, 0.171)], M["lid_dark"], 48, root)

# little specimen label on the front of the jar (blank cream card, a dark band)
bm = bmesh.new()
segs, a0, a1, z0, z1 = 12, math.radians(-125), math.radians(-55), 0.022, 0.05
vs = []
for z in (z0, z1):
    vs.append([bm.verts.new(((R + 0.0004) * math.cos(a0 + (a1 - a0) * k / segs),
                             (R + 0.0004) * math.sin(a0 + (a1 - a0) * k / segs), z)) for k in range(segs + 1)])
for k in range(segs):
    bm.faces.new((vs[0][k], vs[0][k + 1], vs[1][k + 1], vs[1][k]))
obj("ZAJ_label", bm, M["label"], True, root)
bm = bmesh.new()
vs = []
for z in (0.043, 0.046):
    vs.append([bm.verts.new(((R + 0.0007) * math.cos(a0 + (a1 - a0) * k / segs),
                             (R + 0.0007) * math.sin(a0 + (a1 - a0) * k / segs), z)) for k in range(segs + 1)])
for k in range(segs):
    bm.faces.new((vs[0][k], vs[0][k + 1], vs[1][k + 1], vs[1][k]))
obj("ZAJ_label_band", bm, M["fungus"], True, root)

# ---------------- soil + moss bed, twig ----------------
lathe("ZAJ_soil", [(0.0, 0.019), (0.03, 0.018), (R - T - 0.002, 0.014), (R - T - 0.002, 0.0066), (0.0, 0.0066)],
      M["soil"], 40, root)
import random
random.seed(7)
for i in range(14):
    a = random.uniform(0, 2 * math.pi); d = random.uniform(0.0, 0.042)
    s = random.uniform(0.006, 0.011)
    ellipsoid(f"ZAJ_moss{i}", Vector((d * math.cos(a), d * math.sin(a), 0.016)), (s, s, s * 0.55),
              M["moss"], 10, 6, root)
twig_pts = bezier((-0.03, 0.034, 0.016), (-0.036, 0.034, 0.06), (-0.044, 0.026, 0.1), (-0.04, 0.018, 0.128), 12)
tube("ZAJ_twig", twig_pts, 0.0032, 0.0018, M["twig"], 10, root)
tube("ZAJ_twig_side", bezier(twig_pts[5], twig_pts[5] + Vector((-0.006, 0.004, 0.01)),
                             twig_pts[5] + Vector((-0.008, 0.006, 0.024)), twig_pts[5] + Vector((-0.006, 0.008, 0.032)), 6),
     0.0016, 0.0007, M["twig"], 8, root)

# ---------------- leaf (lanceolate, slightly folded along the midrib, tilted so its underside faces the camera) -----
LEAF_L, LEAF_W = 0.088, 0.048
tilt = Matrix.Rotation(math.radians(-34), 4, "X") @ Matrix.Rotation(math.radians(-8), 4, "Y")
LEAF_ORIGIN = Vector((-0.038, 0.016, 0.13))     # petiole end; the leaf runs along +x


def leaf_point(u, v, off=0.0):
    w = LEAF_W * 0.5 * (math.sin(math.pi * min(1, u * 1.04)) ** 0.75) * (1 - 0.25 * u)
    x = u * LEAF_L
    y = v * w
    z = 0.006 * abs(v) ** 1.3 + 0.012 * math.sin(math.pi * u) - 0.01 * u * u + off
    z += 0.0012 * math.sin(v * 9 + u * 20) * abs(v)          # a little wave on the edge
    return LEAF_ORIGIN + (tilt @ Vector((x, y, z)))


def leaf_sheet(name, off, material, flip):
    bm = bmesh.new()
    NU, NV = 28, 10
    grid = [[bm.verts.new(leaf_point(i / NU, -1 + 2 * j / NV, off)) for j in range(NV + 1)] for i in range(NU + 1)]
    for i in range(NU):
        for j in range(NV):
            f = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
            bm.faces.new(f if not flip else tuple(reversed(f)))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    return obj(name, bm, material, True, root)


leaf_sheet("ZAJ_leaf_top", 0.0004, M["leaf_top"], False)
leaf_sheet("ZAJ_leaf_under", -0.0004, M["leaf_under"], True)
# veins on the underside: midrib + secondary veins
mid = [leaf_point(i / 20, 0, -0.0009) for i in range(21)]
tube("ZAJ_midrib", mid, 0.0016, 0.0004, M["vein"], 8, root)
tube("ZAJ_petiole", [twig_pts[-1], LEAF_ORIGIN + Vector((0.0, 0, -0.002)), leaf_point(0.04, 0, -0.0008)],
     0.0016, 0.0015, M["vein"], 8, root)
for i, u in enumerate((0.18, 0.3, 0.42, 0.54, 0.66, 0.78)):
    for s in (-1, 1):
        pts = [leaf_point(min(1, u + 0.09 * t), s * 0.85 * t, -0.0007) for t in (0, 0.33, 0.66, 1)]
        tube(f"ZAJ_vein{i}{'ab'[s > 0]}", pts, 0.0006, 0.0002, M["vein"], 6, root)

# ---------------- the ant (built in its own frame: +x = forward/head, +z = dorsal, y = its side) ----------------
bite = leaf_point(0.5, 0.0, -0.0022)                 # mandibles clamp the midrib here
leaf_n = (tilt.to_3x3() @ Vector((0, 0, -1))).normalized()   # underside normal (towards camera + down)
F = (-leaf_n * 0.6 + Vector((0.1, 0, 0.5))).normalized()   # body -> head: up into the leaf
L0 = Vector((0.15, -1.0, 0.0))                       # its flank faces the camera (profile view)
D = F.cross(L0).normalized()                         # dorsal
if D.x > 0:                                          # keep the back (and the fungus) on the -x side
    D = -D
L = D.cross(F).normalized()                          # lateral (+y local), right-handed with F x L = D
Rm = Matrix((F, L, D)).transposed()                  # local -> world
HEAD_TIP = 0.0185                                    # local x of the mandible tips
ant = bpy.data.objects.new("ZAJ_ant", None)
col.objects.link(ant)
ant.parent = root
ant.matrix_world = Matrix.Translation(bite - Rm @ Vector((HEAD_TIP, 0, 0))) @ Rm.to_4x4()


def A(*p):
    return Vector(p)


# head: big, slightly heart-shaped (two lobes at the back), carpenter-ant style
ellipsoid("ZAJ_head", A(0.0015, 0, 0), (0.0098, 0.0106, 0.0088), M["ant"], 28, 16, ant)
for s in (-1, 1):
    ellipsoid(f"ZAJ_headlobe{s}", A(-0.0035, s * 0.0045, 0.0008), (0.0055, 0.0055, 0.0065), M["ant"], 20, 12, ant)
    ellipsoid(f"ZAJ_eye{s}", A(0.0035, s * 0.0089, 0.0028), (0.0024, 0.0016, 0.0022), M["eye"], 16, 10, ant)
    # mandibles: curved hooks closing on the vein
    tube(f"ZAJ_mand{s}", bezier(A(0.0085, s * 0.0045, -0.002), A(0.013, s * 0.0055, -0.0015),
                                A(0.0175, s * 0.003, -0.0005), A(HEAD_TIP, s * 0.0006, 0.0), 6),
         0.0019, 0.0005, M["ant_leg"], 8, ant)
    # antennae: scape (back + out) then a long elbowed funiculus (forward, drooping)
    base = A(0.0075, s * 0.0035, 0.004)
    elbow = A(-0.003, s * 0.0135, 0.0105)
    tube(f"ZAJ_scape{s}", bezier(base, base + A(-0.002, s * 0.003, 0.004), elbow + A(0.003, -s * 0.001, 0.0), elbow, 6),
         0.0009, 0.0007, M["ant_leg"], 8, ant)
    tube(f"ZAJ_funic{s}", bezier(elbow, elbow + A(0.006, s * 0.004, 0.003), elbow + A(0.012, s * 0.009, -0.002),
                                 elbow + A(0.014, s * 0.012, -0.008), 10), 0.0007, 0.0009, M["ant_leg"], 8, ant)
    ellipsoid(f"ZAJ_club{s}", elbow + A(0.014, s * 0.012, -0.008), (0.0012, 0.0012, 0.0012), M["ant_leg"], 10, 6, ant)
# neck + mesosoma (pronotum hump, mesonotum, propodeum)
tube("ZAJ_neck", [A(-0.006, 0, -0.0005), A(-0.0095, 0, -0.0005)], 0.0024, 0.0028, M["ant"], 10, ant)
ellipsoid("ZAJ_mesosoma", A(-0.0215, 0, 0.0), (0.0125, 0.0048, 0.0052), M["ant"], 24, 14, ant,
          rot=Matrix.Rotation(math.radians(6), 3, "Y"))
ellipsoid("ZAJ_pronotum", A(-0.0148, 0, 0.0016), (0.0062, 0.0056, 0.0056), M["ant"], 22, 12, ant)
ellipsoid("ZAJ_propodeum", A(-0.029, 0, 0.0012), (0.0045, 0.0042, 0.0046), M["ant"], 20, 12, ant)
# petiole (waist node)
ellipsoid("ZAJ_petiole_node", A(-0.0355, 0, 0.0005), (0.0022, 0.0028, 0.0042), M["ant"], 14, 10, ant)
tube("ZAJ_waist", [A(-0.033, 0, -0.0005), A(-0.039, 0, -0.0002)], 0.0013, 0.0016, M["ant"], 8, ant)
# gaster: big glossy oval with segment rings
GC = A(-0.0545, 0, 0.0)
ellipsoid("ZAJ_gaster", GC, (0.0165, 0.0118, 0.0108), M["ant"], 30, 18, ant,
          rot=Matrix.Rotation(math.radians(-10), 3, "Y"))
# legs: 3 pairs from under the mesosoma. Front legs reach up and cling to the leaf, the rest hang splayed.
LEGS = [  # (hip x, femur dir, tibia dir, tarsus dir, lengths)
    (-0.0135, A(0.45, 0.4, -0.8), A(0.95, 0.15, 0.05), A(0.7, -0.1, 0.6), (0.015, 0.016, 0.012)),
    (-0.0215, A(0.0, 0.4, -0.9), A(-0.45, 0.25, -0.85), A(-0.25, 0.1, -1.0), (0.016, 0.017, 0.012)),
    (-0.0285, A(-0.5, 0.45, -0.75), A(-0.85, 0.2, -0.45), A(-0.5, 0.05, -0.85), (0.018, 0.019, 0.013)),
]
for li, (hx, fd, td, sd, (lf, lt, ls)) in enumerate(LEGS):
    for s in (-1, 1):
        flip = A(1, s, 1)
        hip = A(hx, s * 0.0032, -0.004)
        knee = hip + Vector([a * b for a, b in zip(fd.normalized(), flip)]) * lf
        ankle = knee + Vector([a * b for a, b in zip(td.normalized(), flip)]) * lt
        toe = ankle + Vector([a * b for a, b in zip(sd.normalized(), flip)]) * ls
        tube(f"ZAJ_coxa{li}{s}", [hip, hip + (knee - hip) * 0.18], 0.0017, 0.0014, M["ant"], 8, ant)
        tube(f"ZAJ_femur{li}{s}", bezier(hip, hip + (knee - hip) * 0.4 + A(0, 0, 0.002), knee - (knee - hip) * 0.2, knee, 5),
             0.0012, 0.00085, M["ant_leg"], 8, ant)
        ellipsoid(f"ZAJ_knee{li}{s}", knee, (0.0011, 0.0011, 0.0011), M["ant_leg"], 10, 6, ant)
        tube(f"ZAJ_tibia{li}{s}", [knee, (knee + ankle) / 2, ankle], 0.00085, 0.0006, M["ant_leg"], 8, ant)
        tarsus = bezier(ankle, ankle + (toe - ankle) * 0.35, toe - (toe - ankle) * 0.2 + A(0, 0, -0.0015), toe, 6)
        tube(f"ZAJ_tarsus{li}{s}", tarsus, 0.0005, 0.0003, M["ant_leg"], 6, ant)
        # white mycelium fuzz bursting out of the joints (the fungus taking over)
        if (li + (s > 0)) % 2 == 0:
            ellipsoid(f"ZAJ_mycK{li}{s}", knee + A(0, 0, -0.0006), (0.0016, 0.0015, 0.0013), M["myc"], 10, 6, ant)
        ellipsoid(f"ZAJ_mycH{li}{s}", hip + A(0, s * 0.0005, -0.0004), (0.0019, 0.0016, 0.0013), M["myc"], 10, 6, ant)
# mycelium tufts between the body segments
for i, p in enumerate((A(-0.0335, 0, -0.0035), A(-0.0098, 0.0035, -0.0035))):
    ellipsoid(f"ZAJ_mycB{i}", p, (0.0022, 0.0024, 0.0016), M["myc"], 10, 6, ant)

# ---------------- Ophiocordyceps stalk: out of the back of the head, arching back and down, bulbous tip ----------
s0 = A(-0.004, 0.0, 0.0078)
stalk = bezier(s0, s0 + A(-0.002, 0.0, 0.018), s0 + A(-0.022, -0.004, 0.034), s0 + A(-0.05, -0.006, 0.032), 20)
tube("ZAJ_stalk", stalk, 0.0016, 0.001, M["fungus"], 10, ant)
ellipsoid("ZAJ_stalk_base", s0 + A(0, 0, -0.0004), (0.0026, 0.0026, 0.0018), M["fungus"], 12, 8, ant)
tip = stalk[-1]
tdir = (stalk[-1] - stalk[-3]).normalized()
tq = tdir.to_track_quat("X", "Z").to_matrix()
ellipsoid("ZAJ_stalk_bulb", tip + tdir * 0.0028, (0.0042, 0.0026, 0.0026), M["fungus_tip"], 16, 10, ant, rot=tq)
ellipsoid("ZAJ_stalk_tipcap", tip + tdir * 0.0066, (0.0014, 0.0013, 0.0013), M["fungus"], 10, 6, ant, rot=tq)
# a second, shorter stalk (they often sprout a small one too)
st2 = bezier(s0 + A(0.001, 0.0025, 0.0), s0 + A(0.001, 0.005, 0.007), s0 + A(-0.003, 0.009, 0.012), s0 + A(-0.007, 0.011, 0.013), 8)
tube("ZAJ_stalk2", st2, 0.0008, 0.0006, M["fungus"], 8, ant)
ellipsoid("ZAJ_stalk2_bulb", st2[-1], (0.0016, 0.0016, 0.0016), M["fungus_tip"], 10, 6, ant)

# ---------------- save ----------------
bpy.context.view_layer.update()
faces = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
bpy.ops.wm.save_as_mainfile(filepath=str(OUT), compress=True)
print(f"OK faces={faces} -> {OUT}")
