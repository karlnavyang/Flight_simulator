"""Reusable BMesh architectural primitives and curved shell builders for ZBAD Phoenix Terminal."""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix


def ensure_collection(name, parent=None):
    if name in bpy.data.collections:
        col = bpy.data.collections[name]
    else:
        col = bpy.data.collections.new(name)
        if parent is None:
            bpy.context.scene.collection.children.link(col)
        else:
            parent.children.link(col)
    return col


def make_mesh_object(name, bm, mat_list, collection):
    """Finalize a BMesh into a Blender Mesh object with clean normals & linked to collection."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def smoothstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def cubic_bezier_2d(p0, p1, p2, p3, t):
    u = 1.0 - t
    u2 = u * u
    t2 = t * t
    return (
        u2 * u * p0[0] + 3.0 * u2 * t * p1[0] + 3.0 * u * t2 * p2[0] + t2 * t * p3[0],
        u2 * u * p0[1] + 3.0 * u2 * t * p1[1] + 3.0 * u * t2 * p2[1] + t2 * t * p3[1],
    )


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.05):
    """Append an oriented box with clean box-projected UVs into an existing BMesh."""
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    local_pts = [
        Vector((-hx, -hy, -hz)),
        Vector((+hx, -hy, -hz)),
        Vector((+hx, +hy, -hz)),
        Vector((-hx, +hy, -hz)),
        Vector((-hx, -hy, +hz)),
        Vector((+hx, -hy, +hz)),
        Vector((+hx, +hy, +hz)),
        Vector((-hx, +hy, +hz)),
    ]
    rz = Matrix.Rotation(rot_z, 3, "Z")
    c_vec = Vector((cx, cy, cz))
    verts = [bm.verts.new(c_vec + rz @ p) for p in local_pts]
    faces_idx = [
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (1, 2, 6, 5),
        (3, 0, 4, 7),
    ]
    uv_layer = bm.loops.layers.uv.verify()
    for fi in faces_idx:
        f = bm.faces.new([verts[i] for i in fi])
        f.material_index = mat_idx
        f.smooth = False
        for li, idx in enumerate(fi):
            lp = local_pts[idx]
            if fi in ((0, 3, 2, 1), (4, 5, 6, 7)):
                u, v = lp.x * uv_scale, lp.y * uv_scale
            elif fi in ((0, 1, 5, 4), (2, 3, 7, 6)):
                u, v = lp.x * uv_scale, (lp.z + hz) / max(0.01, sz)
            else:
                u, v = lp.y * uv_scale, (lp.z + hz) / max(0.01, sz)
            f.loops[li][uv_layer].uv = (u, v)
    return verts


def add_cylinder(bm, p0, p1, r0, r1=None, segs=10, mat_idx=0, cap_ends=True):
    """Append a tapered cylinder/column from 3D point p0 to 3D point p1."""
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis / length
    ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    x_dir = z_dir.cross(ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        d = x_dir * ca + y_dir * sa
        ring0.append(bm.verts.new(v0 + d * r0))
        ring1.append(bm.verts.new(v1 + d * r1))

    uv_layer = bm.loops.layers.uv.verify()
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([ring0[i], ring0[j], ring1[j], ring1[i]])
        f.material_index = mat_idx
        f.smooth = True
        u0, u1 = i / segs, (i + 1) / segs
        f.loops[0][uv_layer].uv = (u0, 0.0)
        f.loops[1][uv_layer].uv = (u1, 0.0)
        f.loops[2][uv_layer].uv = (u1, length * 0.08)
        f.loops[3][uv_layer].uv = (u0, length * 0.08)

    if cap_ends and segs >= 3:
        fb = bm.faces.new(list(reversed(ring0)))
        fb.material_index = mat_idx
        ft = bm.faces.new(ring1)
        ft.material_index = mat_idx


def add_curved_road_ribbon(
    bm,
    center_pts,
    width,
    deck_thick=1.6,
    parapet_h=1.1,
    mat_road=0,
    mat_concrete=1,
    add_piers=True,
    pier_step=3,
):
    """Build a smooth sweeping curved viaduct roadway with parapets & oval concrete piers."""
    n = len(center_pts)
    if n < 2:
        return
    hw = width * 0.5
    uv_layer = bm.loops.layers.uv.verify()

    left_top, right_top = [], []
    left_bot, right_bot = [], []
    left_par, right_par = [], []
    s_accum = [0.0]

    for i, p in enumerate(center_pts):
        v = Vector(p)
        if i > 0:
            s_accum.append(s_accum[-1] + (v - Vector(center_pts[i - 1])).length)
        p_prev = Vector(center_pts[max(0, i - 1)])
        p_next = Vector(center_pts[min(n - 1, i + 1)])
        tang = p_next - p_prev
        tang.z = 0.0
        if tang.length < 1e-4:
            tang = Vector((1.0, 0.0, 0.0))
        else:
            tang.normalize()
        right = Vector((tang.y, -tang.x, 0.0))

        lt = bm.verts.new(v - right * hw)
        rt = bm.verts.new(v + right * hw)
        lb = bm.verts.new(v - right * (hw - 0.8) + Vector((0, 0, -deck_thick)))
        rb = bm.verts.new(v + right * (hw - 0.8) + Vector((0, 0, -deck_thick)))
        lp = bm.verts.new(v - right * (hw + 0.35) + Vector((0, 0, parapet_h)))
        rp = bm.verts.new(v + right * (hw + 0.35) + Vector((0, 0, parapet_h)))

        left_top.append(lt)
        right_top.append(rt)
        left_bot.append(lb)
        right_bot.append(rb)
        left_par.append(lp)
        right_par.append(rp)

        if add_piers and i > 0 and i < n - 1 and (i % pier_step == 0) and v.z > 2.2:
            for side_off in (-hw * 0.45, hw * 0.45):
                pp = v + right * side_off
                add_cylinder(bm, (pp.x, pp.y, -1.2), (pp.x, pp.y, v.z - deck_thick + 0.2), 1.05, 0.95, segs=8, mat_idx=mat_concrete)

    for i in range(n - 1):
        v0 = s_accum[i] * 0.03
        v1 = s_accum[i + 1] * 0.03
        # Road top deck
        f = bm.faces.new([left_top[i], right_top[i], right_top[i + 1], left_top[i + 1]])
        f.material_index = mat_road
        f.smooth = False
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)

        # Concrete deck soffit
        fb = bm.faces.new([right_bot[i], left_bot[i], left_bot[i + 1], right_bot[i + 1]])
        fb.material_index = mat_concrete
        fb.smooth = True

        # Left & right outer parapet fascia walls
        fl1 = bm.faces.new([left_bot[i], left_top[i], left_top[i + 1], left_bot[i + 1]])
        fl1.material_index = mat_concrete
        fl2 = bm.faces.new([left_top[i], left_par[i], left_par[i + 1], left_top[i + 1]])
        fl2.material_index = mat_concrete

        fr1 = bm.faces.new([right_top[i], right_bot[i], right_bot[i + 1], right_top[i + 1]])
        fr1.material_index = mat_concrete
        fr2 = bm.faces.new([right_par[i], right_top[i], right_top[i + 1], right_par[i + 1]])
        fr2.material_index = mat_concrete
