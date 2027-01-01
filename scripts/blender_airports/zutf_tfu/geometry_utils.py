"""Reusable BMesh primitives & smooth swept-spline Sunbird wing shell builders for ZUTF / TFU."""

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


def eval_catmull_rom(pts, n_samples):
    """Sample a smooth Catmull-Rom spline through a list of tuples (x, y, w, eave_h, crown_h)."""
    m = len(pts)
    if m < 2:
        return pts
    out = []
    # Pad endpoints for clean natural tangents
    ext = [pts[0]] + list(pts) + [pts[-1]]
    segs = m - 1
    for i in range(n_samples + 1):
        u_all = (i / n_samples) * segs
        seg = min(segs - 1, int(u_all))
        t = u_all - seg
        p0, p1, p2, p3 = ext[seg], ext[seg + 1], ext[seg + 2], ext[seg + 3]
        t2 = t * t
        t3 = t2 * t
        row = []
        for k in range(len(p0)):
            val = 0.5 * (
                (2.0 * p1[k])
                + (-p0[k] + p2[k]) * t
                + (2.0 * p0[k] - 5.0 * p1[k] + 4.0 * p2[k] - p3[k]) * t2
                + (-p0[k] + 3.0 * p1[k] - 3.0 * p2[k] + p3[k]) * t3
            )
            row.append(val)
        out.append(tuple(row))
    return out


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.04):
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


def add_curved_road_ribbon(bm, center_pts, width, deck_thick=1.6, parapet_h=1.1, mat_road=0, mat_concrete=1, add_piers=True, pier_step=3):
    n = len(center_pts)
    if n < 2:
        return
    hw = width * 0.5
    uv_layer = bm.loops.layers.uv.verify()
    left_top, right_top, left_bot, right_bot, left_par, right_par = [], [], [], [], [], []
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

        left_top.append(bm.verts.new(v - right * hw))
        right_top.append(bm.verts.new(v + right * hw))
        left_bot.append(bm.verts.new(v - right * (hw - 0.7) + Vector((0, 0, -deck_thick))))
        right_bot.append(bm.verts.new(v + right * (hw - 0.7) + Vector((0, 0, -deck_thick))))
        left_par.append(bm.verts.new(v - right * (hw + 0.3) + Vector((0, 0, parapet_h))))
        right_par.append(bm.verts.new(v + right * (hw + 0.3) + Vector((0, 0, parapet_h))))

        if add_piers and 0 < i < n - 1 and (i % pier_step == 0) and v.z > 2.2:
            for side_off in (-hw * 0.40, hw * 0.40):
                pp = v + right * side_off
                add_cylinder(bm, (pp.x, pp.y, -1.5), (pp.x, pp.y, v.z - deck_thick + 0.2), 1.0, 0.9, segs=8, mat_idx=mat_concrete)

    for i in range(n - 1):
        v0, v1 = s_accum[i] * 0.03, s_accum[i + 1] * 0.03
        f = bm.faces.new([left_top[i], right_top[i], right_top[i + 1], left_top[i + 1]])
        f.material_index = mat_road
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)
        bm.faces.new([right_bot[i], left_bot[i], left_bot[i + 1], right_bot[i + 1]]).material_index = mat_concrete
        for a, b, c, d in (
            (left_bot[i], left_top[i], left_top[i + 1], left_bot[i + 1]),
            (left_top[i], left_par[i], left_par[i + 1], left_top[i + 1]),
            (right_top[i], right_bot[i], right_bot[i + 1], right_top[i + 1]),
            (right_par[i], right_top[i], right_top[i + 1], right_par[i + 1]),
        ):
            bm.faces.new([a, b, c, d]).material_index = mat_concrete


def add_swept_sunbird_wing(
    bm,
    stations,
    mat_roof,
    mat_skylight,
    mat_glass,
    mat_fascia,
    mat_soffit,
    mat_concrete,
    eave_overhang=7.5,
    skylight_frac=0.14,
    cap_start=True,
    cap_end=True,
    rib_every=3,
):
    """Sweep a smooth double-curved aerodynamic Golden Sunbird terminal wing along
    sampled stations [(x, y, width, eave_h, crown_h), ...].
    Includes cantilevered overhanging pearl-silver eaves, warm soffit, glowing skylight spine,
    sloped teal-blue curtain walls, glazed end lunettes & structural arch ribs!
    """
    n_st = len(stations)
    if n_st < 2:
        return
    uv_layer = bm.loops.layers.uv.verify()
    k_c = 15
    ts = [-1.0 + 2.0 * j / (k_c - 1) for j in range(k_c)]

    roof_rows, soff_rows = [], []
    wt_L, wb_L, pl_L = [], [], []
    wt_R, wb_R, pl_R = [], [], []
    s_accum = [0.0]

    for i, (x, y, w, eave, crown) in enumerate(stations):
        c = Vector((x, y, 0.0))
        if i > 0:
            prev = stations[i - 1]
            s_accum.append(s_accum[-1] + math.hypot(x - prev[0], y - prev[1]))
        p_prev = Vector((stations[max(0, i - 1)][0], stations[max(0, i - 1)][1], 0.0))
        p_next = Vector((stations[min(n_st - 1, i + 1)][0], stations[min(n_st - 1, i + 1)][1], 0.0))
        tang = (p_next - p_prev)
        tang = tang.normalized() if tang.length > 1e-4 else Vector((0.0, 1.0, 0.0))
        right = Vector((tang.y, -tang.x, 0.0))

        hw = w * 0.5
        hw_r = hw + eave_overhang
        r_row, sf_row = [], []
        for t in ts:
            arch = max(0.0, 1.0 - t * t) ** 0.74
            rz = eave + (crown - eave) * arch
            r_row.append(bm.verts.new(c + right * (t * hw_r) + Vector((0, 0, rz))))
            sf_row.append(bm.verts.new(c + right * (t * hw_r) + Vector((0, 0, rz - 1.6))))
        roof_rows.append(r_row)
        soff_rows.append(sf_row)

        wt_L.append(bm.verts.new(c - right * (hw * 0.94) + Vector((0, 0, eave - 0.5))))
        wb_L.append(bm.verts.new(c - right * (hw * 1.00) + Vector((0, 0, 1.2))))
        pl_L.append(bm.verts.new(c - right * (hw * 1.02) + Vector((0, 0, -1.5))))

        wt_R.append(bm.verts.new(c + right * (hw * 0.94) + Vector((0, 0, eave - 0.5))))
        wb_R.append(bm.verts.new(c + right * (hw * 1.00) + Vector((0, 0, 1.2))))
        pl_R.append(bm.verts.new(c + right * (hw * 1.02) + Vector((0, 0, -1.5))))

        # Subtle transverse architectural ribs
        if rib_every and 0 < i < n_st - 1 and (i % rib_every == 0):
            prev_pt = None
            for k in range(11):
                t_r = -1.0 + 2.0 * k / 10.0
                rz_r = eave + (crown - eave) * (max(0.0, 1.0 - t_r * t_r) ** 0.74) + 0.42
                pt = c + right * (t_r * hw_r) + Vector((0, 0, rz_r))
                if prev_pt is not None:
                    add_cylinder(bm, prev_pt, pt, 0.42, 0.42, segs=6, mat_idx=mat_fascia, cap_ends=False)
                prev_pt = pt

    for i in range(n_st - 1):
        u0, u1 = s_accum[i] * 0.022, s_accum[i + 1] * 0.022
        for j in range(k_c - 1):
            t_mid = 0.5 * (ts[j] + ts[j + 1])
            is_sky = abs(t_mid) < skylight_frac
            f = bm.faces.new([roof_rows[i][j], roof_rows[i + 1][j], roof_rows[i + 1][j + 1], roof_rows[i][j + 1]])
            f.material_index = mat_skylight if is_sky else mat_roof
            f.smooth = True
            va, vb = (ts[j] + 1.0) * 0.5, (ts[j + 1] + 1.0) * 0.5
            f.loops[0][uv_layer].uv = (u0, va)
            f.loops[1][uv_layer].uv = (u1, va)
            f.loops[2][uv_layer].uv = (u1, vb)
            f.loops[3][uv_layer].uv = (u0, vb)

            fs = bm.faces.new([soff_rows[i][j + 1], soff_rows[i + 1][j + 1], soff_rows[i + 1][j], soff_rows[i][j]])
            fs.material_index = mat_soffit
            fs.smooth = True

        # Crisp white eave fascia ribbons
        for fv in (
            [soff_rows[i][0], soff_rows[i + 1][0], roof_rows[i + 1][0], roof_rows[i][0]],
            [roof_rows[i][-1], roof_rows[i + 1][-1], soff_rows[i + 1][-1], soff_rows[i][-1]],
        ):
            bm.faces.new(fv).material_index = mat_fascia

        # Curtain walls & apron plinths
        for wt, wb, pl, flip in ((wt_L, wb_L, pl_L, False), (wt_R, wb_R, pl_R, True)):
            if not flip:
                fg = bm.faces.new([wb[i], wb[i + 1], wt[i + 1], wt[i]])
                fp = bm.faces.new([pl[i], pl[i + 1], wb[i + 1], wb[i]])
            else:
                fg = bm.faces.new([wb[i + 1], wb[i], wt[i], wt[i + 1]])
                fp = bm.faces.new([pl[i + 1], pl[i], wb[i], wb[i + 1]])
            fg.material_index = mat_glass
            fg.loops[0][uv_layer].uv = (u0 * 1.6, 0.0)
            fg.loops[1][uv_layer].uv = (u1 * 1.6, 0.0)
            fg.loops[2][uv_layer].uv = (u1 * 1.6, 1.0)
            fg.loops[3][uv_layer].uv = (u0 * 1.6, 1.0)
            fp.material_index = mat_concrete

    # Watertight end caps + glazed arch lunettes
    for idx_end, do_cap, rev in ((0, cap_start, False), (n_st - 1, cap_end, True)):
        if not do_cap:
            continue
        x, y, w, eave, _ = stations[idx_end]
        p_prev = Vector((stations[max(0, idx_end - 1)][0], stations[max(0, idx_end - 1)][1], 0.0))
        p_next = Vector((stations[min(n_st - 1, idx_end + 1)][0], stations[min(n_st - 1, idx_end + 1)][1], 0.0))
        tang = (p_next - p_prev).normalized()
        right = Vector((tang.y, -tang.x, 0.0))
        c = Vector((x, y, 0.0))
        hw_e = w * 0.5 * 0.94
        lun_bot = [bm.verts.new(c + right * (ts[j] * hw_e) + Vector((0, 0, eave - 0.5))) for j in range(k_c)]

        for j in range(k_c - 1):
            pts_f = [soff_rows[idx_end][j], roof_rows[idx_end][j], roof_rows[idx_end][j + 1], soff_rows[idx_end][j + 1]]
            pts_l = [lun_bot[j], lun_bot[j + 1], soff_rows[idx_end][j + 1], soff_rows[idx_end][j]]
            if rev:
                pts_f.reverse()
                pts_l.reverse()
            bm.faces.new(pts_f).material_index = mat_fascia
            bm.faces.new(pts_l).material_index = mat_glass

        pts_g = [wb_L[idx_end], wb_R[idx_end], wt_R[idx_end], wt_L[idx_end]]
        pts_p = [pl_L[idx_end], pl_R[idx_end], wb_R[idx_end], wb_L[idx_end]]
        if rev:
            pts_g.reverse()
            pts_p.reverse()
        feg = bm.faces.new(pts_g)
        feg.material_index = mat_glass
        feg.loops[0][uv_layer].uv = (0.0, 0.0)
        feg.loops[1][uv_layer].uv = (2.0, 0.0)
        feg.loops[2][uv_layer].uv = (2.0, 1.0)
        feg.loops[3][uv_layer].uv = (0.0, 1.0)
        bm.faces.new(pts_p).material_index = mat_concrete
