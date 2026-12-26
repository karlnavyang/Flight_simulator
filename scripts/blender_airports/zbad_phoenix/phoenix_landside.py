"""Beijing Daxing International Airport (ZBAD) North Landside Complex — Exact U-Shaped Viaduct Layout!

Matches the real-world high-res satellite geometry:
  1. Giant Sweeping U-Shaped Multi-Level Departure Viaduct Highway ('U字型高架公路'):
     - Sweeps south from NW (X=-560, Y=+980), curves in a majestic smooth U-arc right across
       the North departure facade of the Starfish (Y=+265m at X=0), and sweeps back north to NE (X=+560, Y=+980)!
     - Literally SEVERS / CUTS ACROSS the base of the 6th (North) arm of the hexagonal starfish!
  2. Detached / Severed North 6th Arm (North GTC / Hotel / Office Wing, Y=+300..+680m):
     - Sits cleanly NORTH of the U-shaped highway!
     - Iconic hourglass-flared golden-bronze roof wing (broad rounded south base hugging the U-road,
       slender waist, flared rounded north head) with a continuous central glazed skylight canyon ('大兴机场线')!
     - Connected back across the U-shaped viaduct to the main Starfish via a high-clearance glazed skybridge!
  3. Twin Curved Multi-Level Parking Complexes ('P' East & West Parking Garages):
     - Nestled INSIDE the U-shaped highway directly flanking the detached North 6th Arm!
  4. Inner U-Shaped '苑景路' Access Loop & Lush Green Park Lawns filling the upper center of the U!
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    ensure_collection,
    make_mesh_object,
    smoothstep,
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
)


def _landside_mat_list(mats):
    return [
        mats["PhoenixRoof"],    # 0 - Golden-bronze severed North 6th Arm roof
        mats["WhiteFascia"],    # 1 - Ivory-white cantilevered fascia & parapets
        mats["CurtainGlass"],   # 2 - Glazed facades & skybridge over U-highway
        mats["Concrete"],       # 3 - Architectural concrete viaduct decks, piers, plazas
        mats["ViaductRoad"],    # 4 - Multi-lane U-shaped departure viaduct asphalt
        mats["ParkingDeck"],    # 5 - Curved P parking garage roof decks
        mats["Foliage"],        # 6 - Lush green landscaped park lawns & courtyard trees inside U
        mats["SkylightGlass"],  # 7 - Central longitudinal diagrid skylight canyon down North 6th Arm
        mats["DarkAluminum"],   # 8 - Louvres, light poles, structural frames
    ]


def _u_highway_point(t, radius_offset=0.0):
    """Parametric smooth giant U-shaped highway curve in (X, Y) meters!
    t in [-1, +1]:
      - t = -1.0 -> NW approach (X ~ -555, Y ~ +960)
      - t =  0.0 -> Bottom of the U right across North Departure Facade (X = 0, Y = +268)
      - t = +1.0 -> NE exit     (X ~ +555, Y ~ +960)

    Notice the smooth U-bottom hugs the North Starfish facade at Y=+268m, curving cleanly up
    around both curved P parking garages and stretching straight north past 苑景路!
    """
    # Center of the lower U-arc sits at (0, 745) with elliptical radii Rx=555, Ry=477
    # For |t| <= 0.72: smooth elliptical arc from angle -90° to +90° (bottom of U)
    # For |t| >  0.72: straight tangent legs running north to Y=980m!
    arc_limit = 0.76
    rx = 545.0 + radius_offset
    ry = 472.0 + radius_offset
    yc = 740.0

    if abs(t) <= arc_limit:
        ang = (t / arc_limit) * (math.pi * 0.5)  # -pi/2 .. +pi/2
        x = rx * math.sin(ang)
        y = yc - ry * math.cos(ang)
    else:
        sgn = 1.0 if t > 0 else -1.0
        extra = (abs(t) - arc_limit) / (1.0 - arc_limit)  # 0..1
        x = sgn * rx
        y = yc + extra * 260.0
    return x, y


def _add_severed_north_arm(bm):
    """Build the iconic DETACHED / SEVERED North 6th Arm of the Golden Phoenix (Y = +302 .. +682m),
    sitting cleanly NORTH of the U-shaped highway!

    Silhouette matches the real high-res satellite photo:
      - Wide flared rounded south base hugging the north edge of the U-highway (half-width ~84m at Y=312)
      - Smooth concave golden hourglass waist through the parking canyon (half-width ~38m at Y=485)
      - Bold flared sculpted rounded north head (half-width ~66m at Y=645, ending cleanly at Y=682)
      - Central continuous glazed skylight canyon ('大兴机场线' rail/GTC atrium spine) down X=0!
    """
    n_seg = 24
    y_start = 304.0
    y_end = 682.0
    uv_layer = bm.loops.layers.uv.verify()

    def half_width_at(t):
        # t=0 (south base near U-highway): wide flared base ~82m (hugging U-curve)
        # t=0.46 (middle waist between East/West P garages): slender waist ~38m
        # t=0.84 (north head): bold flared rounded head ~68m
        # t=1.00 (north brow): rounds smoothly to ~46m
        base_flare = 46.0 * ((1.0 - smoothstep(0.0, 0.38, t)) ** 1.4)
        head_flare = 30.0 * (smoothstep(0.48, 0.88, t) ** 1.2)
        nose_round = -24.0 * (smoothstep(0.86, 1.0, t) ** 1.6)
        return 38.0 + base_flare + head_flare + nose_round

    def height_at(t):
        # Smooth architectural crown: ~29m near south bridge, dipping gently to ~23m along waist, ~25m at north head
        return 27.5 - 4.5 * math.sin(t * math.pi * 0.85) + 1.8 * smoothstep(0.65, 0.92, t)

    # Build swept golden-bronze roof + white fascia + glass curtain walls + central skylight canyon!
    wl_b, wr_b, wl_t, wr_t = [], [], [], []
    rl_o, rl_s, rm_c, rr_s, rr_o = [], [], [], [], []
    rl_ob, rr_ob = [], []

    for i in range(n_seg + 1):
        t = i / n_seg
        y = y_start + (y_end - y_start) * t
        hw = half_width_at(t)
        ht = height_at(t)
        # Subtle curved south edge bowing smoothly parallel to the U-highway
        y_edge = y + (1.0 - smoothstep(0.0, 0.25, t)) * 12.0 * (hw / 84.0)

        # Curtain wall inset ~7.5m inside overhanging golden roof
        ww = max(20.0, hw - 7.5)
        wl_b.append(bm.verts.new((-ww, y_edge, -1.5)))
        wr_b.append(bm.verts.new((+ww, y_edge, -1.5)))
        wl_t.append(bm.verts.new((-ww - 1.0, y_edge, ht - 1.5)))
        wr_t.append(bm.verts.new((+ww + 1.0, y_edge, ht - 1.5)))

        # Central glazed skylight canyon half-width (~14m tapering to ~11m)
        sky_hw = 13.5 - 2.5 * math.sin(t * math.pi)

        rl_o.append(bm.verts.new((-hw, y_edge, ht - 1.4)))
        rl_s.append(bm.verts.new((-sky_hw, y_edge, ht + 1.6)))
        rm_c.append(bm.verts.new((0.0, y_edge, ht + 2.3)))
        rr_s.append(bm.verts.new((+sky_hw, y_edge, ht + 1.6)))
        rr_o.append(bm.verts.new((+hw, y_edge, ht - 1.4)))
        rl_ob.append(bm.verts.new((-hw, y_edge, ht - 2.9)))
        rr_ob.append(bm.verts.new((+hw, y_edge, ht - 2.9)))

    for i in range(n_seg):
        u0 = i * 0.6
        u1 = (i + 1) * 0.6

        # Sloped Glass Curtain Walls (West & East)
        fwl = bm.faces.new([wl_b[i + 1], wl_b[i], wl_t[i], wl_t[i + 1]])
        fwl.material_index = 2
        fwl.smooth = True
        fwl.loops[0][uv_layer].uv = (u1, 0.0)
        fwl.loops[1][uv_layer].uv = (u0, 0.0)
        fwl.loops[2][uv_layer].uv = (u0, 1.0)
        fwl.loops[3][uv_layer].uv = (u1, 1.0)

        fwr = bm.faces.new([wr_b[i], wr_b[i + 1], wr_t[i + 1], wr_t[i]])
        fwr.material_index = 2
        fwr.smooth = True
        fwr.loops[0][uv_layer].uv = (u0, 0.0)
        fwr.loops[1][uv_layer].uv = (u1, 0.0)
        fwr.loops[2][uv_layer].uv = (u1, 1.0)
        fwr.loops[3][uv_layer].uv = (u0, 1.0)

        # Golden-Bronze Roof Flanks (West & East of central skylight!)
        for fverts in (
            [rl_o[i], rl_s[i], rl_s[i + 1], rl_o[i + 1]],
            [rr_s[i], rr_o[i], rr_o[i + 1], rr_s[i + 1]],
        ):
            frf = bm.faces.new(fverts)
            frf.material_index = 0
            frf.smooth = True
            for lp in frf.loops:
                lp[uv_layer].uv = (lp.vert.co.x * 0.024, lp.vert.co.y * 0.022)

        # Central Glazed Diagrid Skylight Canyon ('大兴机场线' spine!)
        for fverts in (
            [rl_s[i], rm_c[i], rm_c[i + 1], rl_s[i + 1]],
            [rm_c[i], rr_s[i], rr_s[i + 1], rm_c[i + 1]],
        ):
            fsk = bm.faces.new(fverts)
            fsk.material_index = 7
            fsk.smooth = True
            for lp in fsk.loops:
                lp[uv_layer].uv = (lp.vert.co.x * 0.025, lp.vert.co.y * 0.025)

        # White Aerodynamic Fascia Rim (West & East eaves)
        efl = bm.faces.new([rl_ob[i + 1], rl_ob[i], rl_o[i], rl_o[i + 1]])
        efl.material_index = 1
        efl.smooth = True
        efr = bm.faces.new([rr_ob[i], rr_ob[i + 1], rr_o[i + 1], rr_o[i]])
        efr.material_index = 1
        efr.smooth = True

        # Transverse white structural ribs spanning the skylight canyon every 2 segments
        if 1 <= i <= n_seg - 1 and (i % 2 == 0):
            add_cylinder(bm, rl_s[i].co, rm_c[i].co + Vector((0, 0, 0.2)), 0.35, 0.35, segs=6, mat_idx=1)
            add_cylinder(bm, rm_c[i].co + Vector((0, 0, 0.2)), rr_s[i].co, 0.35, 0.35, segs=6, mat_idx=1)

    # Cap South & North glazed end facades with clean curtain-wall UVs + white fascia brows
    fs_w = bm.faces.new([wl_b[0], wr_b[0], wr_t[0], wl_t[0]])
    fs_w.material_index = 2
    fs_w.loops[0][uv_layer].uv = (0.0, 0.0)
    fs_w.loops[1][uv_layer].uv = (3.5, 0.0)
    fs_w.loops[2][uv_layer].uv = (3.5, 1.0)
    fs_w.loops[3][uv_layer].uv = (0.0, 1.0)

    fn_w = bm.faces.new([wr_b[-1], wl_b[-1], wl_t[-1], wr_t[-1]])
    fn_w.material_index = 2
    fn_w.loops[0][uv_layer].uv = (0.0, 0.0)
    fn_w.loops[1][uv_layer].uv = (2.8, 0.0)
    fn_w.loops[2][uv_layer].uv = (2.8, 1.0)
    fn_w.loops[3][uv_layer].uv = (0.0, 1.0)

    fs_r = bm.faces.new([rl_ob[0], rr_ob[0], rr_o[0], rr_s[0], rm_c[0], rl_s[0], rl_o[0]])
    fs_r.material_index = 1
    fn_r = bm.faces.new([rr_ob[-1], rl_ob[-1], rl_o[-1], rl_s[-1], rm_c[-1], rr_s[-1], rr_o[-1]])
    fn_r.material_index = 1

    # High-Clearance Glazed Pedestrian Skybridge spanning OVER the U-shaped Departure Viaduct
    # Connects Main Starfish (Y=228) <-> Detached North 6th Arm (Y=315) at Z=16.5..23.5m (6.0m highway clearance!)
    add_box(bm, (0.0, 272.0, 19.8), (32.0, 96.0, 6.2), mat_idx=2)
    add_box(bm, (0.0, 272.0, 23.3), (36.0, 98.0, 1.0), mat_idx=7)
    add_box(bm, (0.0, 272.0, 16.4), (34.0, 98.0, 0.9), mat_idx=1)


def _add_inside_u_parking_garage(bm, x_sign):
    """Build one of the two iconic curved 'P' Parking Garages nestled INSIDE the U-shaped highway,
    directly flanking the detached North 6th Arm (matching the blue 'P' markers in the user's photo!).
    """
    n_seg = 12
    h_deck = 13.5
    uv_layer = bm.loops.layers.uv.verify()

    # Smooth curved wedge bounded by:
    #   - Inner X near detached North Arm (~68..84m from centerline)
    #   - Outer south/west/east boundary hugging INSIDE the U-shaped highway!
    #   - North boundary along the green park belt (~Y=515m)
    in_b, out_b, in_t, out_t = [], [], [], []
    for i in range(n_seg + 1):
        f = i / n_seg
        # Sample along the inner curve of the U-highway from t=0.14 to t=0.52 (radius_offset = -52m inside U!)
        t_u = x_sign * (0.14 + 0.36 * f)
        ux, uy = _u_highway_point(t_u, radius_offset=-48.0)

        # North straight-ish upper wall sweeps from (x_sign*58, 505) out to (ux, min(525, uy + 150))
        y_top = 508.0 + 18.0 * smoothstep(0.0, 1.0, f)
        x_top = x_sign * (56.0 + (abs(ux) - 56.0) * (0.25 + 0.75 * f))
        # Ensure outer wall stays strictly south of y_top!
        y_bot = min(y_top - 42.0, uy)
        x_bot = ux

        in_b.append(bm.verts.new((x_bot, y_bot, -1.2)))
        out_b.append(bm.verts.new((x_top, y_top, -1.2)))
        in_t.append(bm.verts.new((x_bot, y_bot, h_deck)))
        out_t.append(bm.verts.new((x_top, y_top, h_deck)))

        # Glazed elevator core pavilions along the parking roof
        if i in (3, 7, 10):
            mx = 0.5 * (x_bot + x_top)
            my = 0.5 * (y_bot + y_top)
            add_box(bm, (mx, my, h_deck + 3.0), (16.0, 20.0, 6.0), mat_idx=2)
            add_box(bm, (mx, my, h_deck + 6.3), (18.0, 22.0, 0.8), mat_idx=1)

    for i in range(n_seg):
        if x_sign > 0:
            ft = bm.faces.new([in_t[i], in_t[i + 1], out_t[i + 1], out_t[i]])
            fi = bm.faces.new([in_b[i], in_b[i + 1], in_t[i + 1], in_t[i]])
            fo = bm.faces.new([out_b[i + 1], out_b[i], out_t[i], out_t[i + 1]])
        else:
            ft = bm.faces.new([in_t[i + 1], in_t[i], out_t[i], out_t[i + 1]])
            fi = bm.faces.new([in_b[i + 1], in_b[i], in_t[i], in_t[i + 1]])
            fo = bm.faces.new([out_b[i], out_b[i + 1], out_t[i + 1], out_t[i]])

        ft.material_index = 5  # Striped parking garage roof deck
        for lp in ft.loops:
            lp[uv_layer].uv = (lp.vert.co.x * 0.025, lp.vert.co.y * 0.025)
        fi.material_index = 2
        for lp in fi.loops:
            lp[uv_layer].uv = (lp.vert.co.x * 0.02, max(0.0, lp.vert.co.z / h_deck))
        fo.material_index = 2
        for lp in fo.loops:
            lp[uv_layer].uv = (lp.vert.co.x * 0.02, max(0.0, lp.vert.co.z / h_deck))

    # End caps
    for idx in (0, n_seg):
        verts = [in_b[idx], out_b[idx], out_t[idx], in_t[idx]]
        if (idx == 0) ^ (x_sign < 0):
            verts = list(reversed(verts))
        fc = bm.faces.new(verts)
        fc.material_index = 3


def _add_u_park_greens(bm):
    """Add landscaped tree groves nestled cleanly inside the U-loop park belt north of
    the twin 'P' parking garages (the underlying ground uses the seamless procedural airfield turf!).
    """
    for x_sign in (-1.0, +1.0):
        for gx, gy in (
            (118, 565), (172, 578), (226, 562), (282, 588), (336, 618),
            (142, 638), (205, 650), (268, 662), (328, 695),
            (120, 775), (195, 795), (275, 815),
        ):
            px, py = x_sign * gx, gy
            add_cylinder(bm, (px, py, -0.2), (px, py, 3.8), 1.0, 0.75, segs=6, mat_idx=8)
            add_cylinder(bm, (px, py, 3.2), (px, py, 7.6), 6.2, 3.4, segs=9, mat_idx=6)
            add_cylinder(bm, (px + x_sign * 3.2, py + 2.0, 2.8), (px + x_sign * 3.2, py + 2.0, 6.0), 4.2, 2.2, segs=8, mat_idx=6)


def build_landside_and_viaducts(mats, root_col):
    """Build ZBAD's iconic U-shaped multi-level departure viaduct highway cutting across the
    north arm, the detached North 6th Arm, the twin inside-U parking garages, and 苑景路 green belt.
    """
    col = ensure_collection("ZBAD_Landside_Viaducts", root_col)
    bm = bmesh.new()

    # 1. Detached / Severed North 6th Arm + High-Clearance Skybridge over the U-Highway!
    _add_severed_north_arm(bm)

    # 2. Giant Sweeping U-Shaped Elevated Departure Viaduct Highway (MAIN OUTER & INNER CARRIAGEWAYS!)
    # Sweeps from NW (-555, +980) -> curves smoothly across North facade at Y=+268m -> up to NE (+555, +980)!
    n_u = 64
    outer_u_pts = []
    inner_u_pts = []
    ground_u_pts = []
    for i in range(n_u + 1):
        t = -1.0 + 2.0 * (i / n_u)
        # Elevated Upper Departure Viaduct (Z = 10.5m across the entire U-turn, gently descending at far north ends)
        z_el = 10.5 * smoothstep(1.0, 0.78, abs(t)) + 1.4 * smoothstep(0.78, 1.0, abs(t))

        xo, yo = _u_highway_point(t, radius_offset=+12.0)
        outer_u_pts.append((xo, yo, z_el))

        xi, yi = _u_highway_point(t, radius_offset=-12.0)
        inner_u_pts.append((xi, yi, z_el))

        # Ground-Level Arrival Roadway parallel right alongside the inner U-edge (Z = 0.45m)
        xg, yg = _u_highway_point(t, radius_offset=-30.0)
        ground_u_pts.append((xg, yg, 0.45))

    add_curved_road_ribbon(bm, outer_u_pts, width=18.5, deck_thick=1.6, parapet_h=1.1, mat_road=4, mat_concrete=3, add_piers=True, pier_step=3)
    add_curved_road_ribbon(bm, inner_u_pts, width=18.5, deck_thick=1.6, parapet_h=1.1, mat_road=4, mat_concrete=3, add_piers=True, pier_step=3)
    add_curved_road_ribbon(bm, ground_u_pts, width=15.0, deck_thick=0.5, parapet_h=0.5, mat_road=4, mat_concrete=3, add_piers=False)

    # 3. Inner U-Shaped '苑景路' Boulevard looping north of the detached 6th arm head (Y ~ +730m)!
    yuanjing_pts = []
    for i in range(32 + 1):
        t = -1.0 + 2.0 * (i / 32.0)
        ang = t * (math.pi * 0.5)
        x = 455.0 * math.sin(ang)
        y = 955.0 - 228.0 * math.cos(ang)
        yuanjing_pts.append((x, y, 0.45))
    add_curved_road_ribbon(bm, yuanjing_pts, width=15.5, deck_thick=0.5, parapet_h=0.45, mat_road=4, mat_concrete=3, add_piers=False)

    # 4. Twin Curved 'P' Parking Garages nestled INSIDE the U-shaped highway!
    _add_inside_u_parking_garage(bm, -1.0)
    _add_inside_u_parking_garage(bm, +1.0)

    # 5. Green Park Belt & Trees inside the upper U-loop!
    _add_u_park_greens(bm)

    obj = make_mesh_object("ZBAD_Landside_GTC_Viaducts", bm, _landside_mat_list(mats), col)
    return obj
