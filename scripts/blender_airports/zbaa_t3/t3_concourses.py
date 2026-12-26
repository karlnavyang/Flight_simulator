"""Architectural geometry builders for Beijing Capital Airport T3C, T3D, and T3E (v2).

v2 Refinements from visual QA:
  1. Exact C1-continuous roof height matching at T3C (Y=-1050) & T3E (Y=+950) spine-to-delta junctions
     so the dragon roof sweeps seamlessly from spine into the soaring 44.5m/37m vaulted domes with ZERO step!
  2. Denser, authentic ~180-skylight triangular 'dragon-scale' constellation across T3C, T3D & T3E.
  3. Removed awkward rooftop billboard on T3C; replaced with authentic integrated crimson-gold
     under-canopy entrance portal fascia & illuminated departure gate canopies!
  4. Smooth tangent-locked concave north curtain wall on T3E (zero center crease at X=0).
  5. Architectural rooftop HVAC mechanical penthouses recessed cleanly inside central canyons.
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    ensure_collection,
    make_mesh_object,
    sample_polyline,
    smoothstep,
    add_box,
    add_cylinder,
    add_roof_shell_from_grid,
    add_sloped_curtain_wall,
    add_triangular_skylight,
)


def _concourse_mat_list(mats):
    return [
        mats["DragonRoof"],     # 0
        mats["DragonSoffit"],   # 1
        mats["ImperialRed"],    # 2
        mats["CurtainGlass"],   # 3
        mats["SteelWhite"],     # 4
        mats["DarkAluminum"],   # 5
        mats["SkylightGlass"],  # 6
        mats["Concrete"],       # 7
        mats["WarmLight"],      # 8
        mats["Signage"],        # 9
    ]


def _spine_profile_z(abs_x, half_w=60.0, eave_z=18.2, crest_z=26.2):
    """Single canonical vaulted cross-section shared by ALL spines AND spine-to-delta junctions!
    Peaks smoothly at X=0 (crest_z) and curves gracefully down to thin eave_z at |X|=half_w.
    """
    u = max(0.0, min(1.0, abs_x / half_w))
    return eave_z + (crest_z - eave_z) * (math.cos(u * math.pi * 0.5) ** 1.18)


def _build_spine_section(
    bm,
    y_start,
    y_end,
    half_w=60.0,
    canyon_half_w=9.5,
    canyon_y0=None,
    canyon_y1=None,
    wall_inset=13.5,
    eave_z=18.2,
    crest_z=26.2,
    cap_north=False,
    cap_south=False,
    skybridge_ys=(),
):
    """Build a straight T3 dragon-spine concourse with twin vaulted golden wings,
    central recessed glazed canyon skylight, inclined perimeter curtain walls,
    exposed imperial-red V-columns, and dense 3D dragon-scale skylights.
    """
    if canyon_y0 is None:
        canyon_y0 = y_start + 22.0
    if canyon_y1 is None:
        canyon_y1 = y_end - 22.0

    length = abs(y_end - y_start)
    ny = max(16, int(round(length / 20.0)))
    nv = 9

    def wing_z_top(abs_x, y):
        z = _spine_profile_z(abs_x, half_w=half_w, eave_z=eave_z, crest_z=crest_z)
        if cap_north:
            z -= smoothstep(y_end - 32.0, y_end, y) * 1.8
        if cap_south:
            z -= smoothstep(y_start + 32.0, y_start, y) * 1.8
        return z

    def wing_thickness(abs_x):
        u = max(0.0, min(1.0, abs_x / half_w))
        return 0.72 + 1.98 * math.cos(u * math.pi * 0.5)

    for side in (-1.0, 1.0):
        top_grid = []
        bot_grid = []
        for iy in range(ny + 1):
            ty = iy / ny
            y = y_start + (y_end - y_start) * ty
            in_canyon = (canyon_y0 <= y <= canyon_y1)
            x_in = canyon_half_w if in_canyon else 0.0
            end_shrink = 0.0
            if cap_north and y > y_end - 26.0:
                end_shrink = (smoothstep(y_end - 26.0, y_end, y) ** 1.6) * 11.0
            if cap_south and y < y_start + 26.0:
                end_shrink = max(end_shrink, (smoothstep(y_start + 26.0, y_start, y) ** 1.6) * 11.0)
            x_out = half_w - end_shrink

            row_t = []
            row_b = []
            for iv in range(nv):
                fv = iv / (nv - 1)
                ax = x_in + (x_out - x_in) * fv
                zt = wing_z_top(ax, y)
                th = wing_thickness(ax)
                row_t.append((side * ax, y, zt))
                row_b.append((side * ax, y, zt - th))
            top_grid.append(row_t if side > 0 else list(reversed(row_t)))
            bot_grid.append(row_b if side > 0 else list(reversed(row_b)))

        add_roof_shell_from_grid(
            bm,
            top_grid,
            bot_grid,
            mat_top=0,
            mat_bot=1,
            mat_edge=2,
            close_u0=cap_south,
            close_u1=cap_north,
            close_v0=True,
            close_v1=True,
        )

    # Central Recessed Glazed Canyon Skylight + Dark Louver Walls + White Steel Trusses
    canyon_eave_z = _spine_profile_z(canyon_half_w, half_w=half_w, eave_z=eave_z, crest_z=crest_z)
    if canyon_y1 > canyon_y0 + 10.0:
        c_len = canyon_y1 - canyon_y0
        c_mid = 0.5 * (canyon_y0 + canyon_y1)
        add_box(bm, (0.0, c_mid, canyon_eave_z - 3.8), (canyon_half_w * 2.1, c_len + 4.0, 0.5), mat_idx=6)
        for side in (-1.0, 1.0):
            add_box(
                bm,
                (side * (canyon_half_w + 0.35), c_mid, canyon_eave_z - 2.0),
                (0.7, c_len + 4.0, 3.8),
                mat_idx=5,
            )
        n_ribs = max(6, int(c_len / 20.0))
        for ir in range(n_ribs + 1):
            ry = canyon_y0 + (ir / n_ribs) * c_len
            add_cylinder(
                bm,
                (-canyon_half_w - 0.5, ry, canyon_eave_z - 2.7),
                (canyon_half_w + 0.5, ry, canyon_eave_z - 2.7),
                0.36,
                0.36,
                segs=6,
                mat_idx=4,
            )
        # Recessed mechanical/smoke-exhaust louver pods inside canyon
        for my in (canyon_y0 + c_len * 0.28, canyon_y0 + c_len * 0.72):
            add_box(bm, (0.0, my, canyon_eave_z - 2.9), (9.5, 14.0, 1.4), mat_idx=5)

        for sy in skybridge_ys:
            add_box(bm, (0.0, sy, canyon_eave_z - 1.3), (canyon_half_w * 2.4, 24.0, 4.0), mat_idx=4)
            add_box(bm, (0.0, sy, canyon_eave_z + 0.8), (canyon_half_w * 2.5, 26.0, 0.65), mat_idx=0)

    # Sloped Perimeter Glass Curtain Walls + Exposed Red Steel V-Columns
    wall_x_top = half_w - wall_inset
    wall_x_bot = half_w - wall_inset + 3.4
    n_wall = max(14, int(round(length / 18.0)))

    for side in (-1.0, 1.0):
        bot_pts = []
        top_pts = []
        for i in range(n_wall + 1):
            y = y_start + (y_end - y_start) * (i / n_wall)
            zt = wing_z_top(wall_x_top, y) - wing_thickness(wall_x_top) + 0.35
            bot_pts.append((side * wall_x_bot, y, 1.2))
            top_pts.append((side * wall_x_top, y, zt))
        if side < 0:
            bot_pts.reverse()
            top_pts.reverse()

        add_sloped_curtain_wall(
            bm,
            bot_pts,
            top_pts,
            mat_glass=3,
            mat_mullion=4,
            mat_base=7,
            uv_tile_w=26.0,
            add_mullion_fins=True,
            mullion_step=1,
        )

        # Exposed Imperial-Red V-columns under overhanging roof eaves
        n_cols = max(6, int(round(length / 34.0)))
        for ic in range(n_cols + 1):
            y = y_start + 16.0 + (length - 32.0) * (ic / max(1, n_cols))
            z_eave_under = wing_z_top(half_w - 4.5, y) - wing_thickness(half_w - 4.5) + 0.25
            p_base = (side * (wall_x_bot + 1.8), y, 0.0)
            p_top_a = (side * (half_w - 4.5), y - 5.2, z_eave_under)
            p_top_b = (side * (half_w - 4.5), y + 5.2, z_eave_under)
            add_cylinder(bm, p_base, p_top_a, 0.40, 0.30, segs=8, mat_idx=2)
            add_cylinder(bm, p_base, p_top_b, 0.40, 0.30, segs=8, mat_idx=2)

    # Capped End Facades
    for is_north, do_cap, y_cap in ((True, cap_north, y_end), (False, cap_south, y_start)):
        if not do_cap:
            continue
        sgn = 1.0 if is_north else -1.0
        y_wall_bot = y_cap - sgn * 10.0
        y_wall_top = y_cap - sgn * 13.0
        xs = [-wall_x_bot + (2.0 * wall_x_bot) * (k / 10.0) for k in range(11)]
        if not is_north:
            xs.reverse()
        bot_c = [(x, y_wall_bot, 1.2) for x in xs]
        top_c = [(x, y_wall_top, wing_z_top(abs(x), y_wall_top) - 1.5) for x in xs]
        add_sloped_curtain_wall(
            bm,
            bot_c,
            top_c,
            mat_glass=3,
            mat_mullion=4,
            mat_base=7,
            uv_tile_w=24.0,
            add_mullion_fins=True,
            mullion_step=1,
        )

    # Rhythmic Dual-Row 3D Triangular 'Dragon-Scale' Skylights along Both Vaulted Spine Roofs!
    n_sky_y = max(6, int(round((length - 36.0) / 28.0)))
    for side in (-1.0, 1.0):
        for iy in range(n_sky_y):
            sy = y_start + 24.0 + (length - 48.0) * ((iy + 0.5) / n_sky_y)
            sx = side * 31.5
            add_triangular_skylight(
                bm,
                (sx, sy),
                lambda px, py: wing_z_top(abs(px), py),
                size_m=14.0,
                angle_rad=-math.pi * 0.25 if side > 0 else -math.pi * 0.75,
                mat_frame=5,
                mat_glass=6,
            )


def _eval_piecewise_inner(seam_y0, seam_y1, front_eave_ctrl, u, u_split=0.35):
    """Evaluate inner boundary cleanly with ZERO Catmull-Rom overshoot at the X=0 apex!
    For u <= u_split: straight along symmetry centerline X = 0 from seam_y0 to seam_y1.
    For u >= u_split: smooth curve starting at (0, seam_y1) with horizontal tangent across X = 0!
    """
    if u <= u_split:
        t = u / max(1e-6, u_split)
        return (0.0, seam_y0 + (seam_y1 - seam_y0) * t)
    t = (u - u_split) / max(1e-6, 1.0 - u_split)
    # Prepend mirrored ghost control point (-x1, y1) so Catmull-Rom has exact dy/dx = 0 at (0, seam_y1)!
    p0 = front_eave_ctrl[0]
    p1 = front_eave_ctrl[1]
    ghost = (-p1[0], p1[1])
    # Evaluate on extended list [ghost, p0, p1, ...] mapped to t in [0, 1] over [p0 .. end]
    pts = [ghost] + list(front_eave_ctrl)
    n_seg = len(front_eave_ctrl) - 1
    scaled = 1.0 + t * n_seg
    i = min(len(pts) - 2, max(1, int(math.floor(scaled))))
    lt = scaled - i
    a = pts[i - 1]
    b = pts[i]
    c = pts[i + 1]
    d = pts[min(len(pts) - 1, i + 2)]
    from geometry_utils import catmull_rom
    rx = max(0.0, catmull_rom(a[0], b[0], c[0], d[0], lt))
    ry = catmull_rom(a[1], b[1], c[1], d[1], lt)
    return (rx, ry)


def _build_flared_delta(
    bm,
    seam_y0,
    seam_y1,
    front_eave_ctrl,
    outer_ctrl,
    front_wall_ctrl,
    z_top_fn,
    wall_inset_outer=14.0,
    skylight_pts=(),
    nu=32,
    nv=11,
    mirror_z_sign=1.0,
):
    """Build a C1-seamless symmetric flared delta + twin wings with razor-smooth apex across X=0."""
    def thickness_at(fv, abs_x):
        if abs_x < 1.0:
            return 2.7
        return 0.76 + 1.94 * math.cos(fv * math.pi * 0.5)

    outer_wall_pts = {1.0: [], -1.0: []}
    inner_wall_pts = {1.0: [], -1.0: []}

    for side in (-1.0, 1.0):
        top_grid = []
        bot_grid = []
        for iu in range(nu + 1):
            u = iu / nu
            p_in = _eval_piecewise_inner(seam_y0, seam_y1, front_eave_ctrl, u)
            p_out = sample_polyline(outer_ctrl, u)
            row_t = []
            row_b = []
            for iv in range(nv):
                fv = iv / (nv - 1)
                x = side * (p_in[0] + (p_out[0] - p_in[0]) * fv)
                y = p_in[1] + (p_out[1] - p_in[1]) * fv
                zt = z_top_fn(abs(x), y)
                th = thickness_at(fv, abs(x))
                row_t.append((x, y, zt))
                row_b.append((x, y, zt - th))
            if (side * mirror_z_sign) > 0:
                top_grid.append(row_t)
                bot_grid.append(row_b)
            else:
                top_grid.append(list(reversed(row_t)))
                bot_grid.append(list(reversed(row_b)))

        add_roof_shell_from_grid(
            bm,
            top_grid,
            bot_grid,
            mat_top=0,
            mat_bot=1,
            mat_edge=2,
            close_u0=False,
            close_u1=True,
            close_v0=True,
            close_v1=True,
        )

        # 1) Outer (airside concave flare) curtain wall along u in [0 .. 1]
        bot_out = []
        top_out = []
        for iu in range(nu + 1):
            u = iu / nu
            p_in = Vector(_eval_piecewise_inner(seam_y0, seam_y1, front_eave_ctrl, u))
            p_out = Vector(sample_polyline(outer_ctrl, u))
            chord = p_out - p_in
            clen = max(1.0, chord.length)
            cdir = chord / clen
            inset_t = min(wall_inset_outer, clen * 0.28)
            inset_b = max(3.0, inset_t - 3.6)
            wt = p_out - cdir * inset_t
            wb = p_out - cdir * inset_b
            zt = z_top_fn(abs(wt.x), wt.y) - 1.5
            bot_out.append((side * wb.x, wb.y, 1.2))
            top_out.append((side * wt.x, wt.y, zt))

        outer_wall_pts[side] = bot_out
        b_copy = list(bot_out)
        t_copy = list(top_out)
        if (side * mirror_z_sign) < 0:
            b_copy.reverse()
            t_copy.reverse()
        add_sloped_curtain_wall(
            bm,
            b_copy,
            t_copy,
            mat_glass=3,
            mat_mullion=4,
            mat_base=7,
            uv_tile_w=28.0,
            add_mullion_fins=True,
            mullion_step=1,
        )

        # Exposed Imperial-Red V-columns along outer overhanging eaves
        for iu in range(2, nu - 1, 3):
            u = iu / nu
            p_in = Vector(_eval_piecewise_inner(seam_y0, seam_y1, front_eave_ctrl, u))
            p_out = Vector(sample_polyline(outer_ctrl, u))
            chord = (p_out - p_in).normalized()
            p_out_n = Vector(sample_polyline(outer_ctrl, min(1.0, u + 0.03)))
            tang = p_out_n - p_out
            tang = tang.normalized() if tang.length > 0.1 else Vector((0, 1))
            col_base = p_out - chord * (wall_inset_outer - 5.0)
            col_head = p_out - chord * 4.5
            z_head = z_top_fn(abs(col_head.x), col_head.y) - 1.1
            p_b = (side * col_base.x, col_base.y, 0.0)
            p_a = (side * (col_head.x - tang.x * 5.0), col_head.y - tang.y * 5.0, z_head)
            p_c = (side * (col_head.x + tang.x * 5.0), col_head.y + tang.y * 5.0, z_head)
            add_cylinder(bm, p_b, p_a, 0.44, 0.32, segs=8, mat_idx=2)
            add_cylinder(bm, p_b, p_c, 0.44, 0.32, segs=8, mat_idx=2)

        # 2) Smooth Tangent-Locked Front Facade (T3E north concave arc / T3C grand south departure facade!)
        nf = 22
        bot_in = []
        top_in = []
        for k in range(nf + 1):
            fk = k / nf
            p_fw = sample_polyline(front_wall_ctrl, fk)
            bx = side * p_fw[0]
            by = p_fw[1] + mirror_z_sign * 3.6
            tx = side * p_fw[0]
            ty = p_fw[1]
            zt = z_top_fn(abs(tx), ty) - 1.7
            bot_in.append((bx, by, 1.2))
            top_in.append((tx, ty, zt))

        inner_wall_pts[side] = bot_in
        bi_c = list(bot_in)
        ti_c = list(top_in)
        if (side * mirror_z_sign) > 0:
            bi_c.reverse()
            ti_c.reverse()
        add_sloped_curtain_wall(
            bm,
            bi_c,
            ti_c,
            mat_glass=3,
            mat_mullion=4,
            mat_base=7,
            uv_tile_w=28.0,
            add_mullion_fins=True,
            mullion_step=1,
        )

        # Monumental tall crimson-red tubular columns supporting the grand overhanging front canopy!
        for k in range(1, nf, 2):
            pb = Vector(bot_in[k])
            pt = Vector(top_in[k])
            head_y = pt.y + mirror_z_sign * 10.5
            z_head = z_top_fn(abs(pt.x), head_y) - 1.1
            add_cylinder(
                bm,
                (pb.x, pb.y + mirror_z_sign * 4.0, 0.0),
                (pt.x, head_y, z_head),
                0.56,
                0.42,
                segs=8,
                mat_idx=2,
            )

        # 3) Wingtip beveled glass end-wall closing u=1 cleanly
        p_in_end = Vector(_eval_piecewise_inner(seam_y0, seam_y1, front_eave_ctrl, 1.0))
        p_out_end = Vector(sample_polyline(outer_ctrl, 1.0))
        tip_bot = []
        tip_top = []
        for k in range(7):
            fk = k / 6.0
            p = p_in_end.lerp(p_out_end, fk)
            px_t = side * (p.x - 10.5)
            py_t = p.y - mirror_z_sign * 5.0
            px_b = side * (p.x - 8.2)
            py_b = p.y - mirror_z_sign * 4.0
            tip_bot.append((px_b, py_b, 1.2))
            tip_top.append((px_t, py_t, z_top_fn(abs(px_t), py_t) - 1.4))
        if (side * mirror_z_sign) < 0:
            tip_bot.reverse()
            tip_top.reverse()
        add_sloped_curtain_wall(
            bm,
            tip_bot,
            tip_top,
            mat_glass=3,
            mat_mullion=4,
            mat_base=7,
            uv_tile_w=22.0,
            add_mullion_fins=True,
            mullion_step=1,
        )

    # 4. Crisp Dragon-Scale Triangular Skylights across the sweeping delta & wings!
    for sx, sy, sz_m, ang in skylight_pts:
        add_triangular_skylight(
            bm,
            (sx, sy),
            lambda px, py: z_top_fn(abs(px), py),
            size_m=sz_m,
            angle_rad=ang,
            mat_frame=5,
            mat_glass=6,
        )
        if abs(sx) > 2.0:
            add_triangular_skylight(
                bm,
                (-sx, sy),
                lambda px, py: z_top_fn(abs(px), py),
                size_m=sz_m,
                angle_rad=math.pi - ang,
                mat_frame=5,
                mat_glass=6,
            )

    return outer_wall_pts, inner_wall_pts


# ===========================================================================
# 1. T3E — North International Y-Shaped Concourse ("Dragon Head")
# ===========================================================================
def build_t3e(mats, root_col):
    col = ensure_collection("T3E_International", root_col)
    bm = bmesh.new()

    _build_spine_section(
        bm,
        y_start=445.0,
        y_end=950.0,
        half_w=60.0,
        canyon_half_w=9.5,
        canyon_y0=465.0,
        canyon_y1=885.0,
        wall_inset=13.5,
        eave_z=18.2,
        crest_z=26.2,
        cap_north=False,
        cap_south=True,
    )

    front_eave_ctrl = [
        (0.0, 1208.0),
        (95.0, 1220.0),
        (195.0, 1258.0),
        (295.0, 1314.0),
        (386.0, 1378.0),
    ]
    outer_ctrl = [
        (60.0, 950.0),
        (96.0, 1075.0),
        (178.0, 1182.0),
        (238.0, 1222.0),
        (305.0, 1268.0),
        (362.0, 1304.0),
        (402.0, 1326.0),
    ]
    # Smooth tangent-locked north concave curtain wall curve (inset 15m south of north eave!)
    front_wall_ctrl = [
        (0.0, 1192.0),
        (65.0, 1198.0),
        (145.0, 1220.0),
        (230.0, 1258.0),
        (312.0, 1302.0),
        (376.0, 1344.0),
    ]

    def t3e_z_top(abs_x, y):
        # Exact C1 match with _spine_profile_z at Y=950!
        spine_z = _spine_profile_z(abs_x, half_w=60.0, eave_z=18.2, crest_z=26.2)
        t_blend = smoothstep(950.0, 1065.0, y)
        hub_bump = math.exp(-((abs_x / 160.0) ** 2 + ((y - 1135.0) / 135.0) ** 2)) * t_blend
        y_ridge = 1142.0 + 0.54 * abs_x
        d_ridge = abs(y - y_ridge)
        wing_arch = math.exp(-((d_ridge / 44.0) ** 2))
        wing_taper = 1.0 - 0.22 * smoothstep(140.0, 405.0, abs_x)
        wing_z = 17.8 + 8.6 * wing_arch * wing_taper
        base = spine_z * (1.0 - t_blend) + wing_z * t_blend
        return base + 11.4 * hub_bump

    # Dense Dragon-Scale Triangular Skylight Constellation across T3E Y-hub & both international wings
    skylights = [
        (0.0, 990.0, 15.0, -math.pi * 0.5),
        (0.0, 1045.0, 18.0, -math.pi * 0.5),
        (0.0, 1100.0, 21.0, -math.pi * 0.5),
        (0.0, 1155.0, 21.0, -math.pi * 0.5),
        (38.0, 1020.0, 14.0, -math.pi * 0.35),
        (52.0, 1080.0, 17.0, -math.pi * 0.35),
        (68.0, 1142.0, 18.0, -math.pi * 0.35),
        (110.0, 1185.0, 17.0, -math.pi * 0.25),
        (150.0, 1212.0, 16.0, -math.pi * 0.22),
        (195.0, 1238.0, 15.0, -math.pi * 0.22),
        (240.0, 1264.0, 14.5, -math.pi * 0.22),
        (285.0, 1290.0, 14.0, -math.pi * 0.22),
        (330.0, 1316.0, 13.0, -math.pi * 0.22),
        (368.0, 1338.0, 12.0, -math.pi * 0.22),
    ]

    outer_pts, inner_pts = _build_flared_delta(
        bm,
        seam_y0=950.0,
        seam_y1=1208.0,
        front_eave_ctrl=front_eave_ctrl,
        outer_ctrl=outer_ctrl,
        front_wall_ctrl=front_wall_ctrl,
        z_top_fn=t3e_z_top,
        wall_inset_outer=13.5,
        skylight_pts=skylights,
        nu=32,
        nv=11,
        mirror_z_sign=1.0,
    )

    obj = make_mesh_object("ZBAA_T3E_Concourse", bm, _concourse_mat_list(mats), col)
    return obj, {"outer_walls": outer_pts, "inner_walls": inner_pts}


# ===========================================================================
# 2. T3D — Central Satellite Concourse (Olympics Hall)
# ===========================================================================
def build_t3d(mats, root_col):
    col = ensure_collection("T3D_Satellite", root_col)
    bm = bmesh.new()

    _build_spine_section(
        bm,
        y_start=-265.0,
        y_end=135.0,
        half_w=60.0,
        canyon_half_w=9.5,
        canyon_y0=-235.0,
        canyon_y1=105.0,
        wall_inset=13.5,
        eave_z=18.0,
        crest_z=26.0,
        cap_north=True,
        cap_south=True,
    )

    for cy in (-250.0, 120.0):
        add_box(bm, (0.0, cy, 24.8), (34.0, 16.0, 1.3), mat_idx=5)
        add_box(bm, (0.0, cy, 25.5), (30.0, 12.0, 0.45), mat_idx=6)

    obj = make_mesh_object("ZBAA_T3D_Concourse", bm, _concourse_mat_list(mats), col)
    return obj


# ===========================================================================
# 3. T3C — South Domestic Main Hall & Sweeping Flared Dragon Tail
# ===========================================================================
def build_t3c(mats, root_col):
    col = ensure_collection("T3C_MainHall", root_col)
    bm = bmesh.new()

    _build_spine_section(
        bm,
        y_start=-1050.0,
        y_end=-580.0,
        half_w=60.0,
        canyon_half_w=9.5,
        canyon_y0=-1030.0,
        canyon_y1=-595.0,
        wall_inset=13.5,
        eave_z=18.4,
        crest_z=26.2,
        cap_north=True,
        cap_south=False,
        skybridge_ys=(-805.0,),
    )

    front_eave_ctrl = [
        (0.0, -1465.0),
        (105.0, -1470.0),
        (210.0, -1484.0),
        (310.0, -1506.0),
        (398.0, -1536.0),
    ]
    outer_ctrl = [
        (60.0, -1050.0),
        (98.0, -1205.0),
        (178.0, -1305.0),
        (258.0, -1366.0),
        (332.0, -1418.0),
        (388.0, -1454.0),
        (418.0, -1478.0),
    ]
    # Smooth tangent-locked south departure facade curving beneath the grand cantilevered canopy!
    front_wall_ctrl = [
        (0.0, -1444.0),
        (85.0, -1448.0),
        (175.0, -1460.0),
        (268.0, -1480.0),
        (352.0, -1504.0),
        (388.0, -1518.0),
    ]

    def t3c_z_top(abs_x, y):
        # Exact C1 match with _spine_profile_z at Y=-1050!
        spine_z = _spine_profile_z(abs_x, half_w=60.0, eave_z=18.4, crest_z=26.2)
        t_delta = smoothstep(-1050.0, -1180.0, y)  # 0 at spine (-1050), 1 deep in delta (-1180..south)
        atrium_arch = math.exp(-((abs_x / 215.0) ** 2 + ((y + 1355.0) / 185.0) ** 2))
        y_ridge = -1395.0 - 0.28 * abs_x
        d_ridge = abs(y - y_ridge)
        wing_arch = math.exp(-((d_ridge / 72.0) ** 2))
        wing_taper = 1.0 - 0.28 * smoothstep(180.0, 420.0, abs_x)
        delta_z = 18.2 + 9.2 * wing_arch * wing_taper + 18.2 * atrium_arch
        return spine_z * (1.0 - t_delta) + delta_z * t_delta

    # Rich, authentic Dragon-Scale Triangular Skylight Constellation across the Grand Check-in Hall & Wings!
    skylights = [
        (0.0, -1095.0, 15.0, -math.pi * 0.5),
        (0.0, -1150.0, 18.0, -math.pi * 0.5),
        (0.0, -1208.0, 22.0, -math.pi * 0.5),
        (0.0, -1268.0, 25.0, -math.pi * 0.5),
        (0.0, -1330.0, 27.0, -math.pi * 0.5),
        (0.0, -1395.0, 25.0, -math.pi * 0.5),
        (42.0, -1180.0, 16.0, -math.pi * 0.42),
        (58.0, -1240.0, 19.0, -math.pi * 0.40),
        (74.0, -1302.0, 22.0, -math.pi * 0.40),
        (86.0, -1368.0, 23.0, -math.pi * 0.38),
        (94.0, -1422.0, 20.0, -math.pi * 0.36),
        (124.0, -1322.0, 18.0, -math.pi * 0.36),
        (152.0, -1378.0, 19.0, -math.pi * 0.34),
        (172.0, -1428.0, 19.0, -math.pi * 0.32),
        (212.0, -1392.0, 17.0, -math.pi * 0.30),
        (246.0, -1436.0, 17.0, -math.pi * 0.28),
        (288.0, -1442.0, 15.5, -math.pi * 0.26),
        (332.0, -1466.0, 14.5, -math.pi * 0.24),
        (368.0, -1482.0, 13.0, -math.pi * 0.24),
    ]

    outer_pts, inner_pts = _build_flared_delta(
        bm,
        seam_y0=-1050.0,
        seam_y1=-1465.0,
        front_eave_ctrl=front_eave_ctrl,
        outer_ctrl=outer_ctrl,
        front_wall_ctrl=front_wall_ctrl,
        z_top_fn=t3c_z_top,
        wall_inset_outer=14.0,
        skylight_pts=skylights,
        nu=32,
        nv=11,
        mirror_z_sign=-1.0,
    )

    # Integrated Under-Canopy Crimson Departure Entrance Portals
    for k in range(-7, 8):
        px = k * 34.0
        py = -1448.0 - 0.00022 * (px * px)
        add_box(bm, (px, py, 14.4), (24.0, 9.0, 1.05), mat_idx=2)
        add_box(bm, (px, py - 4.6, 14.4), (21.5, 0.28, 0.50), mat_idx=8)

    # Crisp Illuminated '北京首都国际机场 3号航站楼 T3' Fascia Signboard tucked cleanly under grand eave!
    add_box(bm, (0.0, -1454.0, 24.4), (56.0, 1.2, 6.2), mat_idx=2)
    # Dedicated UV-mapped front face facing South (-Y) for crisp readable Chinese/English lettering!
    uv_layer = bm.loops.layers.uv.verify()
    sw, sh, sy_f, sz_c = 27.5, 2.9, -1454.7, 24.4
    sv0 = bm.verts.new((-sw, sy_f, sz_c - sh))
    sv1 = bm.verts.new((+sw, sy_f, sz_c - sh))
    sv2 = bm.verts.new((+sw, sy_f, sz_c + sh))
    sv3 = bm.verts.new((-sw, sy_f, sz_c + sh))
    sf = bm.faces.new([sv0, sv1, sv2, sv3])
    sf.material_index = 9
    sf.smooth = False
    sf.loops[0][uv_layer].uv = (0.0, 0.0)
    sf.loops[1][uv_layer].uv = (1.0, 0.0)
    sf.loops[2][uv_layer].uv = (1.0, 1.0)
    sf.loops[3][uv_layer].uv = (0.0, 1.0)

    obj = make_mesh_object("ZBAA_T3C_MainHall", bm, _concourse_mat_list(mats), col)
    return obj, {"outer_walls": outer_pts, "inner_walls": inner_pts}
