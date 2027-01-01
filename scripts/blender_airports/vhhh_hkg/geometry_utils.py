"""Reusable BMesh architectural primitives & Foster-style vaulted concourse builders for VHHH / HKG."""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix

# Exact calibration transform from initial 71.32 deg rectified image coordinates -> exact 70.84 deg true runway frame
_DCAL = math.radians(71.32 - 70.84)  # +0.48 deg
_COS_C = math.cos(_DCAL)
_SIN_C = math.sin(_DCAL)


def cal(x_img, y_img):
    """Convert pixel-measured (x_img, y_img) from vhhh_exact_terminals.png (71.32 deg)
    into exact true-runway-aligned 70.84 deg Blender coordinates."""
    return (
        x_img * _COS_C + y_img * _SIN_C,
        -x_img * _SIN_C + y_img * _COS_C,
    )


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


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.04):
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
        tang = tang.normalized() if tang.length > 1e-4 else Vector((1.0, 0.0, 0.0))
        right = Vector((tang.y, -tang.x, 0.0))

        left_top.append(bm.verts.new(v - right * hw))
        right_top.append(bm.verts.new(v + right * hw))
        left_bot.append(bm.verts.new(v - right * (hw - 0.7) + Vector((0, 0, -deck_thick))))
        right_bot.append(bm.verts.new(v + right * (hw - 0.7) + Vector((0, 0, -deck_thick))))
        left_par.append(bm.verts.new(v - right * (hw + 0.3) + Vector((0, 0, parapet_h))))
        right_par.append(bm.verts.new(v + right * (hw + 0.3) + Vector((0, 0, parapet_h))))

        if add_piers and 0 < i < n - 1 and (i % pier_step == 0) and v.z > 2.0:
            for side_off in (-hw * 0.40, hw * 0.40):
                pp = v + right * side_off
                add_cylinder(
                    bm,
                    (pp.x, pp.y, -1.5),
                    (pp.x, pp.y, v.z - deck_thick + 0.2),
                    1.0,
                    0.9,
                    segs=8,
                    mat_idx=mat_concrete,
                )

    for i in range(n - 1):
        v0 = s_accum[i] * 0.03
        v1 = s_accum[i + 1] * 0.03
        f = bm.faces.new([left_top[i], right_top[i], right_top[i + 1], left_top[i + 1]])
        f.material_index = mat_road
        f.smooth = False
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)

        fb = bm.faces.new([right_bot[i], left_bot[i], left_bot[i + 1], right_bot[i + 1]])
        fb.material_index = mat_concrete
        fb.smooth = True

        for a, b, c, d in (
            (left_bot[i], left_top[i], left_top[i + 1], left_bot[i + 1]),
            (left_top[i], left_par[i], left_par[i + 1], left_top[i + 1]),
            (right_top[i], right_bot[i], right_bot[i + 1], right_top[i + 1]),
            (right_par[i], right_top[i], right_top[i + 1], right_par[i + 1]),
        ):
            fp = bm.faces.new([a, b, c, d])
            fp.material_index = mat_concrete


def add_oriented_vault_concourse(
    bm,
    p_start,
    p_end,
    width,
    eave_h,
    crown_h,
    mat_roof,
    mat_skylight,
    mat_glass,
    mat_fascia,
    mat_concrete,
    taper_start=False,
    taper_end=False,
    rib_step=30.0,
    n_vaults=1,
    eave_overhang=5.2,
    skylight_frac=0.14,
):
    """Build a Foster-style vaulted metallic concourse between any two 2D points (p_start -> p_end).
    Supports single arched barrel vault OR multi-vault wave roof (n_vaults >= 2), tapered noses,
    sloped coastal glass curtain walls, concrete plinth down to Z=-1.5m, and structural steel arch ribs.
    """
    uv_layer = bm.loops.layers.uv.verify()
    v0 = Vector((p_start[0], p_start[1], 0.0))
    v1 = Vector((p_end[0], p_end[1], 0.0))
    delta = v1 - v0
    length = delta.length
    if length < 1.0:
        return
    tang = delta / length
    right = Vector((tang.y, -tang.x, 0.0))  # perpendicular to concourse axis

    hw_max = width * 0.5
    taper_len = min(56.0, length * 0.16)

    n_main = max(14, int(length / 26.0))
    ss = [length * (i / n_main) for i in range(n_main + 1)]
    if taper_start:
        for f in (0.05, 0.18, 0.40, 0.70, 1.0):
            ss.append(taper_len * f)
    if taper_end:
        for f in (0.05, 0.18, 0.40, 0.70, 1.0):
            ss.append(length - taper_len * f)
    ss = sorted(set(round(val, 2) for val in ss))

    def scale_at(s):
        sw, sh = 1.0, 1.0
        if taper_start and s < taper_len:
            u = max(0.0, s / taper_len)
            sw = min(sw, 0.34 + 0.66 * math.sin(u * math.pi * 0.5))
            sh = min(sh, 0.72 + 0.28 * math.sin(u * math.pi * 0.5))
        if taper_end and s > length - taper_len:
            u = max(0.0, (length - s) / taper_len)
            sw = min(sw, 0.34 + 0.66 * math.sin(u * math.pi * 0.5))
            sh = min(sh, 0.72 + 0.28 * math.sin(u * math.pi * 0.5))
        return sw, sh

    # 15 cross-section samples from -1 to +1
    k_samples = 15 if n_vaults == 1 else (n_vaults * 8 + 1)
    ts = [-1.0 + 2.0 * j / (k_samples - 1) for j in range(k_samples)]

    def roof_z(t, eave, crown):
        if n_vaults == 1:
            return eave + (crown - eave) * max(0.0, 1.0 - t * t) ** 0.76
        # Multiple parallel Foster barrel vaults across width
        u = (t + 1.0) * 0.5 * n_vaults
        frac = u - math.floor(u)
        if frac == 0.0 and u >= n_vaults:
            frac = 1.0
        arch = math.sin(frac * math.pi)
        return eave + (crown - eave) * (arch ** 0.72)

    roof_rows = []
    soffit_rows = []
    wall_top_L, wall_bot_L, plinth_L = [], [], []
    wall_top_R, wall_bot_R, plinth_R = [], [], []

    for s in ss:
        sw, sh = scale_at(s)
        c = v0 + tang * s
        hw = hw_max * sw
        hw_r = hw + eave_overhang * sw
        eave = eave_h * sh
        crown = crown_h * sh

        r_row, sf_row = [], []
        for t in ts:
            off = right * (t * hw_r)
            rz = roof_z(t, eave, crown)
            r_row.append(bm.verts.new(c + off + Vector((0, 0, rz))))
            sf_row.append(bm.verts.new(c + off + Vector((0, 0, rz - 1.5))))
        roof_rows.append(r_row)
        soffit_rows.append(sf_row)

        # Slightly recessed glass curtain walls + concrete apron plinth
        wall_top_L.append(bm.verts.new(c - right * (hw * 0.94) + Vector((0, 0, eave - 0.6))))
        wall_bot_L.append(bm.verts.new(c - right * (hw * 1.00) + Vector((0, 0, 1.2))))
        plinth_L.append(bm.verts.new(c - right * (hw * 1.02) + Vector((0, 0, -1.5))))

        wall_top_R.append(bm.verts.new(c + right * (hw * 0.94) + Vector((0, 0, eave - 0.6))))
        wall_bot_R.append(bm.verts.new(c + right * (hw * 1.00) + Vector((0, 0, 1.2))))
        plinth_R.append(bm.verts.new(c + right * (hw * 1.02) + Vector((0, 0, -1.5))))

    n_st = len(ss)
    n_c = len(ts)
    for i in range(n_st - 1):
        u0 = ss[i] * 0.025
        u1 = ss[i + 1] * 0.025
        for j in range(n_c - 1):
            t_mid = 0.5 * (ts[j] + ts[j + 1])
            if n_vaults == 1:
                is_sky = abs(t_mid) < skylight_frac
            else:
                u_v = (t_mid + 1.0) * 0.5 * n_vaults
                frac = u_v - math.floor(u_v)
                is_sky = (frac < 0.14 or frac > 0.86) and abs(t_mid) < 0.92
            m_i = mat_skylight if is_sky else mat_roof
            f = bm.faces.new([roof_rows[i][j], roof_rows[i + 1][j], roof_rows[i + 1][j + 1], roof_rows[i][j + 1]])
            f.material_index = m_i
            f.smooth = True
            v_a, v_b = (ts[j] + 1.0) * 0.5, (ts[j + 1] + 1.0) * 0.5
            f.loops[0][uv_layer].uv = (u0, v_a)
            f.loops[1][uv_layer].uv = (u1, v_a)
            f.loops[2][uv_layer].uv = (u1, v_b)
            f.loops[3][uv_layer].uv = (u0, v_b)

            fs = bm.faces.new([soffit_rows[i][j + 1], soffit_rows[i + 1][j + 1], soffit_rows[i + 1][j], soffit_rows[i][j]])
            fs.material_index = mat_fascia
            fs.smooth = True

        # Left & Right eave fascia strips
        for f_verts in (
            [soffit_rows[i][0], soffit_rows[i + 1][0], roof_rows[i + 1][0], roof_rows[i][0]],
            [roof_rows[i][-1], roof_rows[i + 1][-1], soffit_rows[i + 1][-1], soffit_rows[i][-1]],
        ):
            ff = bm.faces.new(f_verts)
            ff.material_index = mat_fascia
            ff.smooth = False

        # Left & Right curtain wall glass + concrete base plinth
        for w_top, w_bot, pl, flip in ((wall_top_L, wall_bot_L, plinth_L, False), (wall_top_R, wall_bot_R, plinth_R, True)):
            if not flip:
                fg = bm.faces.new([w_bot[i], w_bot[i + 1], w_top[i + 1], w_top[i]])
                fp = bm.faces.new([pl[i], pl[i + 1], w_bot[i + 1], w_bot[i]])
            else:
                fg = bm.faces.new([w_bot[i + 1], w_bot[i], w_top[i], w_top[i + 1]])
                fp = bm.faces.new([pl[i + 1], pl[i], w_bot[i], w_bot[i + 1]])
            fg.material_index = mat_glass
            fg.smooth = False
            fg.loops[0][uv_layer].uv = (u0 * 1.4, 0.0)
            fg.loops[1][uv_layer].uv = (u1 * 1.4, 0.0)
            fg.loops[2][uv_layer].uv = (u1 * 1.4, 1.0)
            fg.loops[3][uv_layer].uv = (u0 * 1.4, 1.0)
            fp.material_index = mat_concrete
            fp.smooth = False

    # Cap both ends cleanly with glazed end walls + curved arch glass lunettes + roof fascia
    for idx_end, rev in ((0, False), (n_st - 1, True)):
        # Roof edge cap
        for j in range(n_c - 1):
            pts = [soffit_rows[idx_end][j], roof_rows[idx_end][j], roof_rows[idx_end][j + 1], soffit_rows[idx_end][j + 1]]
            if rev:
                pts.reverse()
            fe = bm.faces.new(pts)
            fe.material_index = mat_fascia
        # Glazed arch lunettes filling the space between eave line and vaulted soffit!
        sw_e, sh_e = scale_at(ss[idx_end])
        c_e = v0 + tang * ss[idx_end]
        hw_e = hw_max * sw_e * 0.94
        eave_e = eave_h * sh_e - 0.6
        lun_bot = [
            bm.verts.new(c_e + right * (ts[j] * hw_e) + Vector((0, 0, eave_e)))
            for j in range(n_c)
        ]
        for j in range(n_c - 1):
            pts_l = [lun_bot[j], lun_bot[j + 1], soffit_rows[idx_end][j + 1], soffit_rows[idx_end][j]]
            if rev:
                pts_l.reverse()
            fl = bm.faces.new(pts_l)
            fl.material_index = mat_glass
            fl.loops[0][uv_layer].uv = (j * 0.25, 0.0)
            fl.loops[1][uv_layer].uv = ((j + 1) * 0.25, 0.0)
            fl.loops[2][uv_layer].uv = ((j + 1) * 0.25, 0.45)
            fl.loops[3][uv_layer].uv = (j * 0.25, 0.45)
        # End curtain glass wall
        pts_g = [wall_bot_L[idx_end], wall_bot_R[idx_end], wall_top_R[idx_end], wall_top_L[idx_end]]
        pts_p = [plinth_L[idx_end], plinth_R[idx_end], wall_bot_R[idx_end], wall_bot_L[idx_end]]
        if rev:
            pts_g.reverse()
            pts_p.reverse()
        feg = bm.faces.new(pts_g)
        feg.material_index = mat_glass
        feg.loops[0][uv_layer].uv = (0.0, 0.0)
        feg.loops[1][uv_layer].uv = (2.0, 0.0)
        feg.loops[2][uv_layer].uv = (2.0, 1.0)
        feg.loops[3][uv_layer].uv = (0.0, 1.0)
        fep = bm.faces.new(pts_p)
        fep.material_index = mat_concrete

    # Transverse architectural arch ribs every rib_step meters
    if rib_step and rib_step > 0 and n_vaults == 1:
        s_rib = rib_step * 0.75
        while s_rib < length - rib_step * 0.65:
            sw, sh = scale_at(s_rib)
            c = v0 + tang * s_rib
            hw_r = (hw_max + eave_overhang) * sw
            eave = eave_h * sh
            crown = crown_h * sh
            n_seg = 12
            prev_pt = None
            for k in range(n_seg + 1):
                t = -1.0 + 2.0 * k / n_seg
                pt = c + right * (t * hw_r) + Vector((0, 0, roof_z(t, eave, crown) + 0.45))
                if prev_pt is not None:
                    add_cylinder(bm, prev_pt, pt, 0.48, 0.48, segs=6, mat_idx=mat_fascia, cap_ends=False)
                prev_pt = pt
            s_rib += rib_step


def add_palm_tree(bm, x, y, z0, h, mat_concrete, mat_foliage):
    """Stylized subtropical Hong Kong palm tree for GTC / SkyPlaza landscaping."""
    add_cylinder(bm, (x, y, z0), (x, y, z0 + h * 0.72), 0.36, 0.22, segs=6, mat_idx=mat_concrete)
    crown = Vector((x, y, z0 + h * 0.74))
    for k in range(6):
        ang = k * math.pi / 3.0
        tip = crown + Vector((math.cos(ang) * h * 0.42, math.sin(ang) * h * 0.42, h * 0.10))
        add_cylinder(bm, crown, tip, 0.45, 0.08, segs=5, mat_idx=mat_foliage)
