"""Reusable BMesh primitives & Renzo Piano aerofoil shell generator for RJBB / KIX."""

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
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.03):
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    local_pts = [
        Vector((-hx, -hy, -hz)), Vector((+hx, -hy, -hz)),
        Vector((+hx, +hy, -hz)), Vector((-hx, +hy, -hz)),
        Vector((-hx, -hy, +hz)), Vector((+hx, -hy, +hz)),
        Vector((+hx, +hy, +hz)), Vector((-hx, +hy, +hz)),
    ]
    rz = Matrix.Rotation(rot_z, 3, "Z")
    c_vec = Vector((cx, cy, cz))
    verts = [bm.verts.new(c_vec + rz @ p) for p in local_pts]
    faces_idx = [
        (0, 3, 2, 1), (4, 5, 6, 7),
        (0, 1, 5, 4), (2, 3, 7, 6),
        (1, 2, 6, 5), (3, 0, 4, 7),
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


def add_cylinder(bm, p0, p1, r0, r1=None, segs=12, mat_idx=0, cap_ends=True, smooth=True):
    if r1 is None:
        r1 = r0
    v0, v1 = Vector(p0), Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis / length
    ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    x_dir = z_dir.cross(ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0, ring1 = [], []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        d = x_dir * math.cos(ang) + y_dir * math.sin(ang)
        ring0.append(bm.verts.new(v0 + d * r0))
        ring1.append(bm.verts.new(v1 + d * r1))

    uv_layer = bm.loops.layers.uv.verify()
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([ring0[i], ring0[j], ring1[j], ring1[i]])
        f.material_index = mat_idx
        f.smooth = smooth
        u0, u1 = i / segs, (i + 1) / segs
        f.loops[0][uv_layer].uv = (u0, 0.0)
        f.loops[1][uv_layer].uv = (u1, 0.0)
        f.loops[2][uv_layer].uv = (u1, length * 0.05)
        f.loops[3][uv_layer].uv = (u0, length * 0.05)

    if cap_ends and segs >= 3:
        bm.faces.new(list(reversed(ring0))).material_index = mat_idx
        bm.faces.new(ring1).material_index = mat_idx


def add_aerofoil_loft(bm, sections, thickness=2.2, mat_top=0, mat_soffit=1, mat_fascia=2):
    """Lofts a continuous smooth Renzo Piano aerofoil curved roof shell across Y-sections.
    Each section is a list of (x, y, z_top) tuples ordered from landside (-X) to airside (+X).
    """
    uv_layer = bm.loops.layers.uv.verify()
    n_sec = len(sections)
    n_pts = len(sections[0])

    top_grid = []
    bot_grid = []
    for sec in sections:
        t_row, b_row = [], []
        for j, (x, y, zt) in enumerate(sec):
            # Taper thickness gently at leading & trailing edges for crisp aerodynamic eaves
            edge_k = 0.45 if (j == 0 or j == n_pts - 1) else 1.0
            t_row.append(bm.verts.new((x, y, zt)))
            b_row.append(bm.verts.new((x, y, zt - thickness * edge_k)))
        top_grid.append(t_row)
        bot_grid.append(b_row)

    for i in range(n_sec - 1):
        for j in range(n_pts - 1):
            v00, v10 = top_grid[i][j], top_grid[i + 1][j]
            v11, v01 = top_grid[i + 1][j + 1], top_grid[i][j + 1]
            ft = bm.faces.new([v00, v10, v11, v01])
            ft.material_index = mat_top
            ft.smooth = True
            for lp, vv in zip(ft.loops, (v00, v10, v11, v01)):
                lp[uv_layer].uv = (vv.co.y * 0.018, vv.co.x * 0.018)

            b00, b10 = bot_grid[i][j], bot_grid[i + 1][j]
            b11, b01 = bot_grid[i + 1][j + 1], bot_grid[i][j + 1]
            fb = bm.faces.new([b00, b01, b11, b10])
            fb.material_index = mat_soffit
            fb.smooth = True

        # Landside (-X) and Airside (+X) continuous fascia edges
        f_land = bm.faces.new([bot_grid[i][0], bot_grid[i + 1][0], top_grid[i + 1][0], top_grid[i][0]])
        f_land.material_index = mat_fascia
        f_air = bm.faces.new([top_grid[i][-1], top_grid[i + 1][-1], bot_grid[i + 1][-1], bot_grid[i][-1]])
        f_air.material_index = mat_fascia

    # End caps (first & last Y-sections)
    for sec_idx, rev in ((0, False), (n_sec - 1, True)):
        for j in range(n_pts - 1):
            quad = [bot_grid[sec_idx][j], top_grid[sec_idx][j], top_grid[sec_idx][j + 1], bot_grid[sec_idx][j + 1]]
            if rev:
                quad.reverse()
            bm.faces.new(quad).material_index = mat_fascia


def add_curved_road_ribbon(bm, center_pts, width, deck_thick=1.6, parapet_h=1.1, mat_road=0, mat_concrete=1, add_piers=True, pier_step=3):
    n = len(center_pts)
    if n < 2:
        return
    hw = width * 0.5
    uv_layer = bm.loops.layers.uv.verify()
    lt, rt, lb, rb, lp, rp = [], [], [], [], [], []
    s_accum = [0.0]

    for i, p in enumerate(center_pts):
        v = Vector(p)
        if i > 0:
            s_accum.append(s_accum[-1] + (v - Vector(center_pts[i - 1])).length)
        p_prev = Vector(center_pts[max(0, i - 1)])
        p_next = Vector(center_pts[min(n - 1, i + 1)])
        tang = p_next - p_prev
        tang.z = 0.0
        tang = tang.normalized() if tang.length > 1e-4 else Vector((1.0, 0.0, 0.0))
        right = Vector((tang.y, -tang.x, 0.0))

        lt.append(bm.verts.new(v - right * hw))
        rt.append(bm.verts.new(v + right * hw))
        lb.append(bm.verts.new(v - right * (hw - 0.6) + Vector((0, 0, -deck_thick))))
        rb.append(bm.verts.new(v + right * (hw - 0.6) + Vector((0, 0, -deck_thick))))
        lp.append(bm.verts.new(v - right * (hw + 0.25) + Vector((0, 0, parapet_h))))
        rp.append(bm.verts.new(v + right * (hw + 0.25) + Vector((0, 0, parapet_h))))

        if add_piers and 0 < i < n - 1 and (i % pier_step == 0) and v.z > 2.2:
            add_cylinder(bm, (v.x, v.y, -2.0), (v.x, v.y, v.z - deck_thick + 0.2), 1.1, 0.9, segs=8, mat_idx=mat_concrete)

    for i in range(n - 1):
        v0, v1 = s_accum[i] * 0.03, s_accum[i + 1] * 0.03
        f = bm.faces.new([lt[i], rt[i], rt[i + 1], lt[i + 1]])
        f.material_index = mat_road
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)
        bm.faces.new([rb[i], lb[i], lb[i + 1], rb[i + 1]]).material_index = mat_concrete
        for a, b, c, d in (
            (lb[i], lt[i], lt[i + 1], lb[i + 1]),
            (lt[i], lp[i], lp[i + 1], lt[i + 1]),
            (rt[i], rb[i], rb[i + 1], rt[i + 1]),
            (rp[i], rt[i], rt[i + 1], rp[i + 1]),
        ):
            bm.faces.new([a, b, c, d]).material_index = mat_concrete
