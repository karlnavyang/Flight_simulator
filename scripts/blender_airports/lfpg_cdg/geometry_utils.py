"""Reusable BMesh primitives & curved crescent/vaulted shell builders for LFPG / CDG."""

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


def add_cylinder(bm, p0, p1, r0, r1=None, segs=16, mat_idx=0, cap_ends=True, smooth=True):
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
        f.loops[0][uv_layer].uv = (u0 * 6.0, 0.0)
        f.loops[1][uv_layer].uv = (u1 * 6.0, 0.0)
        f.loops[2][uv_layer].uv = (u1 * 6.0, 1.0)
        f.loops[3][uv_layer].uv = (u0 * 6.0, 1.0)

    if cap_ends and segs >= 3:
        bm.faces.new(list(reversed(ring0))).material_index = mat_idx
        bm.faces.new(ring1).material_index = mat_idx


def add_hollow_ring_cylinder(bm, cx, cy, z0, z1, r_in, r_out, segs=36, mat_outer=0, mat_inner=1, mat_top=2):
    """Builds Paul Andreu's iconic hollow circular T1 Camembert cylinder with open central courtyard!"""
    uv_layer = bm.loops.layers.uv.verify()
    ob, ot, ib, it = [], [], [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        ob.append(bm.verts.new((cx + r_out * ca, cy + r_out * sa, z0)))
        ot.append(bm.verts.new((cx + r_out * ca, cy + r_out * sa, z1)))
        ib.append(bm.verts.new((cx + r_in * ca, cy + r_in * sa, z0)))
        it.append(bm.verts.new((cx + r_in * ca, cy + r_in * sa, z1)))

    for i in range(segs):
        j = (i + 1) % segs
        u0, u1 = (i / segs) * 14.0, ((i + 1) / segs) * 14.0
        # Outer facade
        fo = bm.faces.new([ob[i], ob[j], ot[j], ot[i]])
        fo.material_index = mat_outer
        fo.smooth = True
        fo.loops[0][uv_layer].uv = (u0, 0.0)
        fo.loops[1][uv_layer].uv = (u1, 0.0)
        fo.loops[2][uv_layer].uv = (u1, 1.0)
        fo.loops[3][uv_layer].uv = (u0, 1.0)
        # Inner courtyard glazed wall
        fi = bm.faces.new([ib[j], ib[i], it[i], it[j]])
        fi.material_index = mat_inner
        fi.smooth = True
        fi.loops[0][uv_layer].uv = (u1 * 0.5, 0.0)
        fi.loops[1][uv_layer].uv = (u0 * 0.5, 0.0)
        fi.loops[2][uv_layer].uv = (u0 * 0.5, 1.0)
        fi.loops[3][uv_layer].uv = (u1 * 0.5, 1.0)
        # Top annular roof deck
        ft = bm.faces.new([ot[i], ot[j], it[j], it[i]])
        ft.material_index = mat_top
        ft.smooth = False
        for lp, vv in zip(ft.loops, (ot[i], ot[j], it[j], it[i])):
            lp[uv_layer].uv = (vv.co.x * 0.02, vv.co.y * 0.02)


def add_curved_hall_loft(bm, spine_pts, half_widths, eave_zs, crest_zs, wall_inset=4.5, mat_roof=0, mat_glass=1, mat_fascia=2, uv_scale=0.018):
    """Lofts a sleek Paul Andreu curved/crescent vaulted terminal hall along an arbitrary 2D spine
    with smooth arched concrete/metal roof & recessed glazed curtain walls."""
    uv_layer = bm.loops.layers.uv.verify()
    n_sec = len(spine_pts)
    n_u = 9
    roof_grid = []
    wt_l, wb_l, wt_r, wb_r = [], [], [], []

    for i, (cx, cy) in enumerate(spine_pts):
        p_prev = spine_pts[max(0, i - 1)]
        p_next = spine_pts[min(n_sec - 1, i + 1)]
        dx, dy = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        dl = max(1e-4, math.hypot(dx, dy))
        nx, ny = -dy / dl, dx / dl
        hw = half_widths[i]
        ez, cz = eave_zs[i], crest_zs[i]

        row = []
        for j in range(n_u):
            s = -1.0 + 2.0 * j / (n_u - 1)
            arch = math.sqrt(max(0.0, 1.0 - s * s * 0.92))
            z = ez + (cz - ez) * (arch ** 0.85)
            row.append(bm.verts.new((cx + nx * s * hw, cy + ny * s * hw, z)))
        roof_grid.append(row)

        whw = max(4.0, hw - wall_inset)
        wt_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, ez - 0.3)))
        wb_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, -1.0)))
        wt_r.append(bm.verts.new((cx + nx * whw, cy + ny * whw, ez - 0.3)))
        wb_r.append(bm.verts.new((cx + nx * whw, cy + ny * whw, -1.0)))

    for i in range(n_sec - 1):
        for j in range(n_u - 1):
            v00, v10 = roof_grid[i][j], roof_grid[i + 1][j]
            v11, v01 = roof_grid[i + 1][j + 1], roof_grid[i][j + 1]
            f = bm.faces.new([v00, v10, v11, v01])
            f.material_index = mat_roof
            f.smooth = True
            for lp, vv in zip(f.loops, (v00, v10, v11, v01)):
                lp[uv_layer].uv = (vv.co.x * uv_scale, vv.co.y * uv_scale)

        bm.faces.new([wt_l[i], wt_l[i + 1], roof_grid[i + 1][0], roof_grid[i][0]]).material_index = mat_fascia
        bm.faces.new([roof_grid[i][-1], roof_grid[i + 1][-1], wt_r[i + 1], wt_r[i]]).material_index = mat_fascia

        fl = bm.faces.new([wb_l[i], wb_l[i + 1], wt_l[i + 1], wt_l[i]])
        fl.material_index = mat_glass
        fl.smooth = True
        for lp, vv in zip(fl.loops, (wb_l[i], wb_l[i + 1], wt_l[i + 1], wt_l[i])):
            lp[uv_layer].uv = ((vv.co.x + vv.co.y) * 0.03, vv.co.z * 0.05)

        fr = bm.faces.new([wt_r[i], wt_r[i + 1], wb_r[i + 1], wb_r[i]])
        fr.material_index = mat_glass
        fr.smooth = True
        for lp, vv in zip(fr.loops, (wt_r[i], wt_r[i + 1], wb_r[i + 1], wb_r[i])):
            lp[uv_layer].uv = ((vv.co.x + vv.co.y) * 0.03, vv.co.z * 0.05)

    for idx_s, flip in ((0, False), (n_sec - 1, True)):
        poly = [wb_l[idx_s], wt_l[idx_s]] + roof_grid[idx_s] + [wt_r[idx_s], wb_r[idx_s]]
        if flip:
            poly = list(reversed(poly))
        bm.faces.new(poly).material_index = mat_glass


def add_jetbridge(bm, x, y, rot_z, length=30.0, mat_white=0, mat_glass=1, mat_dark=2):
    ca, sa = math.cos(rot_z), math.sin(rot_z)
    add_cylinder(bm, (x, y, 0.0), (x, y, 8.8), 3.0, 3.0, segs=8, mat_idx=mat_white)
    mx, my = x + ca * (length * 0.52), y + sa * (length * 0.52)
    add_box(bm, (mx, my, 7.0), (length, 3.4, 3.2), mat_idx=mat_white, rot_z=rot_z)
    add_box(bm, (mx, my, 7.0), (length * 0.72, 3.6, 1.5), mat_idx=mat_glass, rot_z=rot_z)
    cx, cy = x + ca * (length + 2.2), y + sa * (length + 2.2)
    add_box(bm, (cx, cy, 6.2), (5.0, 4.4, 3.8), mat_idx=mat_dark, rot_z=rot_z)
    bx, by = x + ca * (length * 0.82), y + sa * (length * 0.82)
    add_cylinder(bm, (bx, by, 0.0), (bx, by, 5.2), 0.6, 0.5, segs=6, mat_idx=mat_dark)


def add_curved_road_ribbon(bm, center_pts, width, deck_thick=1.5, parapet_h=1.0, mat_road=0, mat_concrete=1, add_piers=True, pier_step=3):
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
            add_cylinder(bm, (v.x, v.y, -1.5), (v.x, v.y, v.z - deck_thick + 0.2), 1.0, 0.85, segs=8, mat_idx=mat_concrete)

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
