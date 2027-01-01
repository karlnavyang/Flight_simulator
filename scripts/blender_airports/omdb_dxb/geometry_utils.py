"""Reusable BMesh architectural primitives & double-curved airfoil concourse shell builders for OMDB/DXB."""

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


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.04):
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


def add_cylinder(bm, p0, p1, r0, r1=None, segs=12, mat_idx=0, cap_ends=True, smooth=True):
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
        f.loops[2][uv_layer].uv = (u1, length * 0.06)
        f.loops[3][uv_layer].uv = (u0, length * 0.06)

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
    """Build a smooth curved elevated viaduct roadway with parapets & concrete piers."""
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
        left_bot.append(bm.verts.new(v - right * (hw - 0.8) + Vector((0, 0, -deck_thick))))
        right_bot.append(bm.verts.new(v + right * (hw - 0.8) + Vector((0, 0, -deck_thick))))
        left_par.append(bm.verts.new(v - right * (hw + 0.35) + Vector((0, 0, parapet_h))))
        right_par.append(bm.verts.new(v + right * (hw + 0.35) + Vector((0, 0, parapet_h))))

        if add_piers and 0 < i < n - 1 and (i % pier_step == 0) and v.z > 2.2:
            for side_off in (-hw * 0.42, hw * 0.42):
                pp = v + right * side_off
                add_cylinder(
                    bm,
                    (pp.x, pp.y, -1.5),
                    (pp.x, pp.y, v.z - deck_thick + 0.2),
                    1.05,
                    0.95,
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


def add_dxb_wing_concourse(
    bm,
    x_start,
    x_end,
    y_center,
    width,
    eave_h,
    crown_h,
    mat_roof,
    mat_skylight,
    mat_glass,
    mat_fascia,
    mat_concrete,
    mat_gold,
    taper_west=True,
    taper_east=True,
    rib_step=30.0,
    skylight_half_frac=0.14,
):
    """Build an iconic ADPi Dubai wing-profile double-curved concourse (Concourses A, B, C).

    - Smooth parabolic-elliptical titanium roof shell with overhanging aerodynamic eaves
    - Tapered sculpted nose cones at free ends (matching the real cigar/wing silhouette)
    - Sloped reflective sapphire-silver curtain wall with base concrete plinth reaching Z=-1.5m
    - Central longitudinal diagrid skylight ribbon + exterior transverse arch ribs
    """
    uv_layer = bm.loops.layers.uv.verify()
    length = x_end - x_start
    hw_max = width * 0.5
    eave_overhang = 6.5

    # Build longitudinal stations along X with denser sampling near tapered nose tips
    taper_len = min(78.0, length * 0.14)
    xs = []
    n_main = max(18, int(length / 26.0))
    for i in range(n_main + 1):
        xs.append(x_start + length * (i / n_main))
    # Inject dense nose stations
    extra = []
    if taper_west:
        for f in (0.04, 0.12, 0.25, 0.45, 0.70, 1.0):
            extra.append(x_start + taper_len * f)
    if taper_east:
        for f in (0.04, 0.12, 0.25, 0.45, 0.70, 1.0):
            extra.append(x_end - taper_len * f)
    xs = sorted(set(round(v, 2) for v in (xs + extra)))

    def profile_scale(x):
        s_w = 1.0
        s_h = 1.0
        if taper_west and x < x_start + taper_len:
            u = max(0.0, (x - x_start) / taper_len)
            s_w = min(s_w, 0.28 + 0.72 * math.sin(u * math.pi * 0.5))
            s_h = min(s_h, 0.62 + 0.38 * math.sin(u * math.pi * 0.5))
        if taper_east and x > x_end - taper_len:
            u = max(0.0, (x_end - x) / taper_len)
            s_w = min(s_w, 0.28 + 0.72 * math.sin(u * math.pi * 0.5))
            s_h = min(s_h, 0.62 + 0.38 * math.sin(u * math.pi * 0.5))
        return s_w, s_h

    # Cross-section parameter s in [-1, +1] across Y (south to north) — high-res 15-point smooth wing curve!
    s_vals = [
        -1.0, -0.90, -0.76, -0.60, -0.44, -0.28, -skylight_half_frac,
        0.0,
        skylight_half_frac, 0.28, 0.44, 0.60, 0.76, 0.90, 1.0,
    ]
    n_s = len(s_vals)

    roof_top_rings = []
    roof_bot_rings = []
    wall_top_s, wall_bot_s, plinth_bot_s = [], [], []
    wall_top_n, wall_bot_n, plinth_bot_n = [], [], []

    for x in xs:
        sw, sh = profile_scale(x)
        hw_roof = hw_max * sw + eave_overhang * (0.45 + 0.55 * sw)
        hw_wall_top = hw_max * sw * 0.94
        hw_wall_bot = hw_max * sw * 0.88
        eh = eave_h * (0.76 + 0.24 * sh)
        ch = crown_h * sh
        arch_rise = max(3.5, ch - eh)

        top_row = []
        bot_row = []
        for s in s_vals:
            y = y_center + s * hw_roof
            # Smooth aerodynamic wing arch curve: flat-ish swept eaves rising to dramatic curved crown
            arch = math.cos(s * math.pi * 0.5) ** 1.15
            z_top = eh + arch_rise * arch
            # Subtle central skylight clerestory step-up for realism
            if abs(s) < skylight_half_frac * 0.99:
                z_top += 0.85
            thick = 1.65 if abs(s) < 0.85 else 0.95
            top_row.append(bm.verts.new((x, y, z_top)))
            bot_row.append(bm.verts.new((x, y, z_top - thick)))

        roof_top_rings.append(top_row)
        roof_bot_rings.append(bot_row)

        # Curtain walls & foundation plinths (reach Z=-1.5m so zero floating gap on any slope)
        wall_top_s.append(bm.verts.new((x, y_center - hw_wall_top, eh - 0.6)))
        wall_bot_s.append(bm.verts.new((x, y_center - hw_wall_bot, 2.2)))
        plinth_bot_s.append(bm.verts.new((x, y_center - hw_wall_bot - 0.8, -1.5)))

        wall_top_n.append(bm.verts.new((x, y_center + hw_wall_top, eh - 0.6)))
        wall_bot_n.append(bm.verts.new((x, y_center + hw_wall_bot, 2.2)))
        plinth_bot_n.append(bm.verts.new((x, y_center + hw_wall_bot + 0.8, -1.5)))

    # Stitch longitudinal roof shell, soffit, fascia edge, and glass curtain walls
    for i in range(len(xs) - 1):
        u0 = (xs[i] - x_start) * 0.032
        u1 = (xs[i + 1] - x_start) * 0.032

        for j in range(n_s - 1):
            s_mid = 0.5 * (s_vals[j] + s_vals[j + 1])
            is_sky = abs(s_mid) < skylight_half_frac
            v0 = (s_vals[j] + 1.0) * 1.4
            v1 = (s_vals[j + 1] + 1.0) * 1.4

            ft = bm.faces.new([
                roof_top_rings[i][j],
                roof_top_rings[i + 1][j],
                roof_top_rings[i + 1][j + 1],
                roof_top_rings[i][j + 1],
            ])
            ft.material_index = mat_skylight if is_sky else mat_roof
            ft.smooth = True
            ft.loops[0][uv_layer].uv = (u0, v0)
            ft.loops[1][uv_layer].uv = (u1, v0)
            ft.loops[2][uv_layer].uv = (u1, v1)
            ft.loops[3][uv_layer].uv = (u0, v1)

            fb = bm.faces.new([
                roof_bot_rings[i][j + 1],
                roof_bot_rings[i + 1][j + 1],
                roof_bot_rings[i + 1][j],
                roof_bot_rings[i][j],
            ])
            fb.material_index = mat_fascia
            fb.smooth = True

        # Crisp overhanging white/gold roof fascia rims along both eaves
        for edge_idx, flip in ((0, False), (n_s - 1, True)):
            quad = [
                roof_bot_rings[i][edge_idx],
                roof_bot_rings[i + 1][edge_idx],
                roof_top_rings[i + 1][edge_idx],
                roof_top_rings[i][edge_idx],
            ]
            if flip:
                quad.reverse()
            fe = bm.faces.new(quad)
            fe.material_index = mat_fascia
            fe.smooth = False

        # South & North reflective glass curtain walls (UV v=0..1 maps 4 concourse decks!)
        fs = bm.faces.new([wall_bot_s[i], wall_bot_s[i + 1], wall_top_s[i + 1], wall_top_s[i]])
        fs.material_index = mat_glass
        fs.smooth = False
        fs.loops[0][uv_layer].uv = (u0 * 1.4, 0.0)
        fs.loops[1][uv_layer].uv = (u1 * 1.4, 0.0)
        fs.loops[2][uv_layer].uv = (u1 * 1.4, 1.0)
        fs.loops[3][uv_layer].uv = (u0 * 1.4, 1.0)

        fn = bm.faces.new([wall_top_n[i], wall_top_n[i + 1], wall_bot_n[i + 1], wall_bot_n[i]])
        fn.material_index = mat_glass
        fn.smooth = False
        fn.loops[0][uv_layer].uv = (u0 * 1.4, 1.0)
        fn.loops[1][uv_layer].uv = (u1 * 1.4, 1.0)
        fn.loops[2][uv_layer].uv = (u1 * 1.4, 0.0)
        fn.loops[3][uv_layer].uv = (u0 * 1.4, 0.0)

        # Concrete apron foundation plinths
        fp_s = bm.faces.new([plinth_bot_s[i], plinth_bot_s[i + 1], wall_bot_s[i + 1], wall_bot_s[i]])
        fp_s.material_index = mat_concrete
        fp_n = bm.faces.new([wall_bot_n[i], wall_bot_n[i + 1], plinth_bot_n[i + 1], plinth_bot_n[i]])
        fp_n.material_index = mat_concrete

    # Cap both West and East glazed nose-cone end walls
    for idx, is_west in ((0, True), (len(xs) - 1, False)):
        # Glass end wall from plinth up to curved roof soffit
        ring_end = [plinth_bot_s[idx], wall_bot_s[idx], wall_top_s[idx]] + list(roof_bot_rings[idx]) + [wall_top_n[idx], wall_bot_n[idx], plinth_bot_n[idx]]
        if not is_west:
            ring_end.reverse()
        try:
            f_end = bm.faces.new(ring_end)
            f_end.material_index = mat_glass
            f_end.smooth = False
            for lp in f_end.loops:
                co = lp.vert.co
                lp[uv_layer].uv = ((co.y - y_center) * 0.04, max(0.0, min(1.0, co.z / max(1.0, crown_h))))
        except ValueError:
            pass
        # Roof thickness end-cap
        for j in range(n_s - 1):
            q = [
                roof_bot_rings[idx][j],
                roof_top_rings[idx][j],
                roof_top_rings[idx][j + 1],
                roof_bot_rings[idx][j + 1],
            ]
            if not is_west:
                q.reverse()
            fc = bm.faces.new(q)
            fc.material_index = mat_fascia

    # Sculpted exterior white-silver structural arch ribs spanning across the curved roof!
    if rib_step > 0:
        rx = x_start + (taper_len * 0.7 if taper_west else rib_step * 0.5)
        rx_max = x_end - (taper_len * 0.7 if taper_east else rib_step * 0.5)
        while rx <= rx_max:
            sw, sh = profile_scale(rx)
            hw_r = hw_max * sw + eave_overhang * (0.45 + 0.55 * sw) + 0.4
            eh = eave_h * (0.76 + 0.24 * sh)
            ch = crown_h * sh
            arch_rise = max(3.5, ch - eh)
            # Build 16-segment smooth arched structural rib proud of the roof surface by 0.75m
            rib_segs = 16
            prev_pt = None
            for k in range(rib_segs + 1):
                s = -1.0 + 2.0 * (k / rib_segs)
                y = y_center + s * hw_r
                z = eh + arch_rise * (math.cos(s * math.pi * 0.5) ** 1.15) + 0.65
                if abs(s) < skylight_half_frac * 0.99:
                    z += 0.85
                pt = (rx, y, z)
                if prev_pt is not None:
                    add_cylinder(bm, prev_pt, pt, 0.68, 0.68, segs=6, mat_idx=mat_fascia, cap_ends=False, smooth=True)
                prev_pt = pt
            # Golden accent bracket at each eave rib tip
            for sgn in (-1.0, 1.0):
                add_box(bm, (rx, y_center + sgn * (hw_r - 1.5), eh - 0.5), (1.8, 3.2, 1.3), mat_idx=mat_gold)
            rx += rib_step
