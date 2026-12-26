"""Continuous Zaha Hadid 'Golden Phoenix' 6-Radial Starfish Terminal Shell,
Central Hexagonal Flower Oculus, Flowing Diagrid Skylight Ribbons,
Sloped Glass Curtain Walls, C-Columns, and 5 Chinese Pier-Tip Courtyard Gardens.

Calibrated directly to Z=14 ESRI satellite imagery of Beijing Daxing International Airport (ZBAD):
  - Origin (0,0,0) = Central Skylight Flower Oculus (39.50945°N, 116.41036°E)
  - +Y = North Symmetry Axis (353.1° true), +X = East (83.1°), +Z = Up
  - 5 Radiating Passenger Piers (A/NE, B/SE, C/South, D/SW, E/NW) + North Landside Collar
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    ensure_collection,
    make_mesh_object,
    smoothstep,
    cubic_bezier_2d,
    add_box,
    add_cylinder,
)

# Exact satellite-measured arm definitions (azimuth clockwise from Terminal North +Y)
# Arm 0 (North) is cleanly truncated along the sweeping U-shaped departure viaduct (Y ~ 238m),
# while the detached North 6th Arm sits north of the U-highway (built in phoenix_landside.py)!
ARMS = [
    # 0: North Grand Departure Facade (truncated cleanly at the U-shaped highway!)
    {"name": "N_Departure", "az": 0.0,   "r_tip": 236.0, "hw_root": 90.0, "hw_mid": 85.0, "hw_tip": 80.0, "is_passenger": False},
    # 1: Pier A (Northeast Passenger Concourse — waist tapers then flares gracefully at tip!)
    {"name": "Pier_A_NE",   "az": 60.0,  "r_tip": 668.0, "hw_root": 44.0, "hw_mid": 27.0, "hw_tip": 34.0, "is_passenger": True},
    # 2: Pier B (Southeast Passenger Concourse)
    {"name": "Pier_B_SE",   "az": 115.5, "r_tip": 612.0, "hw_root": 44.0, "hw_mid": 27.0, "hw_tip": 34.0, "is_passenger": True},
    # 3: Pier C (South International Concourse)
    {"name": "Pier_C_S",    "az": 180.0, "r_tip": 558.0, "hw_root": 48.0, "hw_mid": 29.0, "hw_tip": 38.0, "is_passenger": True},
    # 4: Pier D (Southwest Passenger Concourse)
    {"name": "Pier_D_SW",   "az": 243.5, "r_tip": 572.0, "hw_root": 44.0, "hw_mid": 27.0, "hw_tip": 34.0, "is_passenger": True},
    # 5: Pier E (Northwest Passenger Concourse)
    {"name": "Pier_E_NW",   "az": 299.5, "r_tip": 604.0, "hw_root": 44.0, "hw_mid": 27.0, "hw_tip": 34.0, "is_passenger": True},
]

# Valley bay radii between Arm k and Arm (k+1)%6 (smooth North departure arc hugs the U-shaped highway!)
VALLEY_RADII = [
    248.0,  # Valley 0: NE Grand Departure Curb Arc (N <-> NE)
    176.0,  # Valley 1: East Airside Bay (NE <-> SE)
    172.0,  # Valley 2: SE Airside Bay (SE <-> S)
    172.0,  # Valley 3: SW Airside Bay (S <-> SW)
    176.0,  # Valley 4: West Airside Bay (SW <-> NW)
    248.0,  # Valley 5: NW Grand Departure Curb Arc (NW <-> N)
]


def _shell_mat_list(mats):
    return [
        mats["PhoenixRoof"],    # 0 - Burnished champagne-bronze standing-seam roof exterior
        mats["RoofSoffit"],     # 1 - Warm ivory-champagne ribbed acoustic soffit
        mats["WhiteFascia"],    # 2 - Signature bright ivory-white sculptural fascia & C-columns
        mats["SkylightGlass"],  # 3 - Diagrid skylight ribbons & central hexagonal flower oculus
        mats["CurtainGlass"],   # 4 - Sloped multi-story architectural glass curtain wall
        mats["BronzeTrim"],     # 5 - Warm bronze structural mullions & skylight framing ribs
        mats["DarkAluminum"],   # 6 - Charcoal perimeter accents & mechanical louvres
        mats["Concrete"],       # 7 - Ground foundation plinth & garden stone curbs
        mats["Foliage"],        # 8 - 5 Pier-tip Chinese courtyard gardens
        mats["WarmLight"],      # 9 - Subtle warm soffit accent lighting
    ]


def _az_unit(az_deg):
    rad = math.radians(az_deg)
    return math.sin(rad), math.cos(rad)


def _valley_az_deg(k):
    a0 = ARMS[k]["az"]
    a1 = ARMS[(k + 1) % 6]["az"]
    if a1 < a0:
        a1 += 360.0
    return (0.5 * (a0 + a1)) % 360.0


def _arm_local_to_world(arm_az_deg, along, across):
    """Convert arm-local (along radial spine, across +right clockwise) to world (x, y)."""
    ux, uy = _az_unit(arm_az_deg)
    # Clockwise right perpendicular to (ux, uy) is (uy, -ux)
    rx, ry = uy, -ux
    return ux * along + rx * across, uy * along + ry * across


def _build_arm_boundary_curve(k, n_half=24):
    """Build smooth C1-continuous outer roof eave boundary points for Arm k from
    left valley V_{k-1} around the arm tip to right valley V_k.

    Returns list of (2*n_half + 1) tuples: (x, y, s_param) where s_param in [-1, 1]
    (s = -1 is left valley, s = 0 is arm tip centerline, s = +1 is right valley).
    """
    arm = ARMS[k]
    az = arm["az"]
    r_tip = arm["r_tip"]
    hw_root = arm["hw_root"]
    hw_mid = arm["hw_mid"]
    hw_tip = arm["hw_tip"]
    is_pax = arm["is_passenger"]

    # Left valley point V_{k-1} and Right valley point V_k in arm-local coordinates!
    vl_idx = (k - 1) % 6
    vr_idx = k
    vl_az = _valley_az_deg(vl_idx)
    vr_az = _valley_az_deg(vr_idx)

    def world_to_local(wx, wy):
        ux, uy = _az_unit(az)
        rx, ry = uy, -ux
        return wx * ux + wy * uy, wx * rx + wy * ry

    vlx, vly = _az_unit(vl_az)
    vl_al, vl_ac = world_to_local(vlx * VALLEY_RADII[vl_idx], vly * VALLEY_RADII[vl_idx])
    vrx, vry = _az_unit(vr_az)
    vr_al, vr_ac = world_to_local(vrx * VALLEY_RADII[vr_idx], vry * VALLEY_RADII[vr_idx])

    # Tangent at valley point is perpendicular to radial vector from origin (smooth across seam!)
    def valley_tangent_local(v_az, sign):
        # Clockwise tangent at azimuth v_az is (cos(v_az), -sin(v_az))
        rad = math.radians(v_az)
        tx, ty = math.cos(rad) * sign, -math.sin(rad) * sign
        return world_to_local(tx, ty)

    tl_al, tl_ac = valley_tangent_local(vl_az, +1.0)  # moving clockwise from left valley toward arm k
    tr_al, tr_ac = valley_tangent_local(vr_az, -1.0)  # moving counter-clockwise from right valley toward arm k

    # Build one half-curve (valley -> pier shoulder -> tapered concourse -> rounded tip)
    def sample_half(val_al, val_ac, tan_al, tan_ac, side_sign):
        # side_sign = -1 for left side (across < 0), +1 for right side (across > 0)
        if not is_pax:
            # North Grand Departure Facade: cleanly truncated smooth curved brow hugging the
            # INSIDE curve of the sweeping U-shaped highway (NO northern protrusion across highway!)
            p0 = (val_al, val_ac)
            p1 = (val_al + tan_al * 52.0, val_ac + tan_ac * 52.0)
            p2 = (r_tip + 6.0, side_sign * 48.0)
            p3 = (r_tip, 0.0)
            pts = []
            for i in range(n_half + 1):
                t = i / n_half
                pts.append(cubic_bezier_2d(p0, p1, p2, p3, t))
            return pts

        # Passenger Pier (A, B, C, D, E):
        # Segment 1 (0..42%): Deep hyperbolic concave Bezier from valley out to slender pier waist (r ~ 310m)
        r_shoulder = 305.0
        p0 = (val_al, val_ac)
        p1 = (val_al + tan_al * 68.0, val_ac + tan_ac * 68.0)
        p2 = (r_shoulder - 76.0, side_sign * (hw_root + 8.0))
        p3 = (r_shoulder, side_sign * hw_mid)

        n1 = int(n_half * 0.44)
        n2 = int(n_half * 0.40)
        n3 = n_half - n1 - n2

        pts = []
        for i in range(n1):
            t = i / n1
            pts.append(cubic_bezier_2d(p0, p1, p2, p3, t))

        # Segment 2 (42..84%): Iconic Zaha Hadid slender waist -> gracefully FLARED swallowtail/lotus wingtip!
        r_nose_start = r_tip - 24.0
        for i in range(n2):
            t = i / n2
            al = r_shoulder + (r_nose_start - r_shoulder) * t
            # Slight graceful inward waist pinch around t=0.25, then smooth flare out to hw_tip near the end!
            waist = -2.2 * math.sin(t * math.pi) * (1.0 - t)
            flare = (hw_tip - hw_mid) * (smoothstep(0.32, 1.0, t) ** 1.25)
            hw = hw_mid + waist + flare
            pts.append((al, side_sign * hw))

        # Segment 3 (84..100%): Broad sculpted aerodynamic wingtip with subtle central courtyard recess
        nose_len = r_tip - r_nose_start
        for i in range(n3 + 1):
            t = i / n3
            ang = t * (math.pi * 0.5)
            # Rounded corner -> slightly flattened sculpted wingtip end matching the real satellite silhouette!
            al = r_nose_start + nose_len * (math.sin(ang) ** 0.72) - 4.5 * (t ** 2.2)
            ac = side_sign * hw_tip * math.cos(ang)
            pts.append((al, ac))
        return pts

    left_local = sample_half(vl_al, vl_ac, tl_al, tl_ac, -1.0)
    right_local = sample_half(vr_al, vr_ac, tr_al, tr_ac, +1.0)
    # Combine left (valley -> tip) + reversed right excluding duplicate tip (tip -> right valley)
    full_local = left_local + list(reversed(right_local[:-1]))

    out = []
    total = len(full_local) - 1
    for i, (al, ac) in enumerate(full_local):
        wx, wy = _arm_local_to_world(az, al, ac)
        s_param = -1.0 + 2.0 * (i / total)
        out.append((wx, wy, s_param))
    return out


def eval_phoenix_roof_z(x, y, u_edge, is_departure_bay=0.0):
    """Continuous C2 height function Z_top(x, y) and thickness for the entire ZBAD Starfish roof!

    Matches real-world Daxing heights:
      - Central hexagonal atrium hub dome: ~49.5m
      - North departure bay soaring cantilevered arch: ~39..42m
      - Airside bay scalloped eaves: ~28..31m
      - Passenger concourse piers: sweeping gracefully from ~32m at root down to ~21.5m & ~17m at tip
    """
    r = math.hypot(x, y)

    # 1. Central dome crown (smooth bell from 49.5m down to 31.5m around r=230m)
    dome_t = smoothstep(0.0, 265.0, r)
    z_core = 49.5 - 17.5 * (dome_t ** 1.15)

    # 2. Passenger pier spine glide (from r=230m out to r=680m: 32m -> 18.5m)
    pier_t = smoothstep(210.0, 675.0, r)
    z_pier_drop = 12.8 * (pier_t ** 1.05)

    # 3. Gentle transverse arch (crown along spine vs softly curved outer fascia eave)
    eave_dip = (3.6 - 1.2 * pier_t) * (smoothstep(0.58, 1.0, u_edge) ** 1.4)

    # 4. Iconic Zaha Hadid upward soaring canopy flare over the 2 North departure curb bays!
    north_flare = 6.2 * is_departure_bay * smoothstep(0.55, 1.0, u_edge) * (1.0 - smoothstep(235.0, 340.0, r))

    # 5. Subtle radial standing-rib undulation (6 sculptural golden ribs radiating along the 6 arms!)
    ang = math.degrees(math.atan2(x, y)) % 360.0
    min_d = 180.0
    for arm in ARMS:
        d = abs(((ang - arm["az"] + 180.0) % 360.0) - 180.0)
        if d < min_d:
            min_d = d
    # Raised flowing structural crest flanking each pier spine
    rib_crest = 1.45 * math.exp(-((min_d - 6.0) / 8.5) ** 2) * smoothstep(35.0, 120.0, r) * (1.0 - 0.55 * pier_t)

    z_top = z_core - z_pier_drop - eave_dip + north_flare + rib_crest
    thick = 3.2 - 1.55 * smoothstep(45.0, 420.0, r) - 0.45 * smoothstep(0.75, 1.0, u_edge)
    return z_top, max(1.15, thick)


def _add_skylight_patch(bm, ring_pts_outer, mat_glass=3, mat_frame=5, z_lift=0.22, frame_w=1.8):
    """Build a crisp slightly raised glazed diagrid skylight ribbon/petal sitting flush on the roof shell."""
    n = len(ring_pts_outer)
    if n < 3:
        return
    uv_layer = bm.loops.layers.uv.verify()

    # Compute centroid on roof surface
    cx = sum(p[0] for p in ring_pts_outer) / n
    cy = sum(p[1] for p in ring_pts_outer) / n
    cz = sum(p[2] for p in ring_pts_outer) / n + z_lift + 0.55
    c_vert = bm.verts.new((cx, cy, cz))

    outer_bot = []
    outer_top = []
    inner_top = []
    for px, py, pz in ring_pts_outer:
        outer_bot.append(bm.verts.new((px, py, pz - 0.35)))
        outer_top.append(bm.verts.new((px, py, pz + z_lift)))
        # Pull inward slightly for bronze/white skylight frame curb
        dx, dy = cx - px, cy - py
        d = max(1e-3, math.hypot(dx, dy))
        frac = min(0.35, frame_w / d)
        ix = px + dx * frac
        iy = py + dy * frac
        inner_top.append(bm.verts.new((ix, iy, pz + z_lift + 0.15)))

    for i in range(n):
        j = (i + 1) % n
        # Outer bronze curb rim
        fs = bm.faces.new([outer_bot[i], outer_bot[j], outer_top[j], outer_top[i]])
        fs.material_index = mat_frame
        fs.smooth = False
        ft = bm.faces.new([outer_top[i], outer_top[j], inner_top[j], inner_top[i]])
        ft.material_index = mat_frame
        ft.smooth = False
        # Glazed triangular diagrid fan to center
        fg = bm.faces.new([inner_top[i], inner_top[j], c_vert])
        fg.material_index = mat_glass
        fg.smooth = True
        for loop in fg.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x * 0.022, co.y * 0.022)


def _add_skylight_ribbon_along_arm(bm, arm_idx, mat_glass=3, mat_frame=2):
    """Build one of ZBAD's 6 iconic curving diagrid skylight ribbons streaming out from the
    central flower along the spine of Arm arm_idx, complete with white structural ribs!
    """
    arm = ARMS[arm_idx]
    az = arm["az"]
    r_start = 48.0
    r_end = arm["r_tip"] - (72.0 if arm["is_passenger"] else 58.0)
    n_seg = 22
    uv_layer = bm.loops.layers.uv.verify()

    left_v, mid_v, right_v = [], [], []
    left_f, right_f = [], []
    for i in range(n_seg + 1):
        t = i / n_seg
        r = r_start + (r_end - r_start) * t
        # Taper ribbon half-width gracefully from 11.5m near core down to 4.2m near pier tip
        hw = (11.5 - 7.3 * (t ** 0.72)) * (1.15 if not arm["is_passenger"] else 1.0)
        if i == n_seg:
            hw = 0.6  # Sleek pointed teardrop tip!
        u_approx = min(0.92, r / arm["r_tip"])

        mx, my = _arm_local_to_world(az, r, 0.0)
        mz, _ = eval_phoenix_roof_z(mx, my, u_approx * 0.65)
        lx, ly = _arm_local_to_world(az, r, -hw)
        lz, _ = eval_phoenix_roof_z(lx, ly, u_approx * 0.72)
        rx, ry = _arm_local_to_world(az, r, +hw)
        rz, _ = eval_phoenix_roof_z(rx, ry, u_approx * 0.72)

        lfx, lfy = _arm_local_to_world(az, r, -(hw + 1.5))
        rfx, rfy = _arm_local_to_world(az, r, +(hw + 1.5))

        left_v.append(bm.verts.new((lx, ly, lz + 0.28)))
        mid_v.append(bm.verts.new((mx, my, mz + 0.68)))
        right_v.append(bm.verts.new((rx, ry, rz + 0.28)))
        left_f.append(bm.verts.new((lfx, lfy, lz - 0.15)))
        right_f.append(bm.verts.new((rfx, rfy, rz - 0.15)))

        # White transverse structural arch rib spanning across skylight ribbon every 2 steps
        if 1 <= i <= n_seg - 1 and (i % 2 == 0):
            add_cylinder(
                bm,
                (lx, ly, lz + 0.30),
                (mx, my, mz + 0.78),
                0.38, 0.38, segs=6, mat_idx=mat_frame,
            )
            add_cylinder(
                bm,
                (mx, my, mz + 0.78),
                (rx, ry, rz + 0.30),
                0.38, 0.38, segs=6, mat_idx=mat_frame,
            )

    for i in range(n_seg):
        # Left & right glazed facets
        for tri in (
            [left_v[i], mid_v[i], mid_v[i + 1], left_v[i + 1]],
            [mid_v[i], right_v[i], right_v[i + 1], mid_v[i + 1]],
        ):
            f = bm.faces.new(tri)
            f.material_index = mat_glass
            f.smooth = True
            for lp in f.loops:
                co = lp.vert.co
                lp[uv_layer].uv = (co.x * 0.025, co.y * 0.025)

        # Sleek white side coping frames along the skylight canyon
        fl = bm.faces.new([left_f[i], left_v[i], left_v[i + 1], left_f[i + 1]])
        fl.material_index = mat_frame
        fr = bm.faces.new([right_v[i], right_f[i], right_f[i + 1], right_v[i + 1]])
        fr.material_index = mat_frame


def build_phoenix_terminal(mats, root_col):
    """Build the entire ZBAD Golden Phoenix terminal shell, skylights, curtain walls,
    sculptural C-columns, and 5 Chinese pier-tip gardens.

    Returns (terminal_obj, wall_info_dict) so phoenix_jetbridges.py can align every gate
    precisely to the exact curved curtain wall perimeter!
    """
    col = ensure_collection("ZBAD_PhoenixTerminal", root_col)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    n_half = 24
    n_rad = 18  # Radial subdivisions from central oculus to outer eave

    # Collect full closed outer roof boundary ring across all 6 arms (skipping shared duplicate valley point)
    boundary_ring = []
    # Also track per-arm indices for curtain-wall jetbridge placement
    arm_boundary_ranges = []

    for k in range(6):
        pts = _build_arm_boundary_curve(k, n_half=n_half)
        start_idx = len(boundary_ring)
        # Keep all points except the very last (which equals the first point of Arm (k+1)%6)
        for p in pts[:-1]:
            # Determine if this boundary point sits along the grand North U-viaduct departure curb!
            is_dep = 0.0
            if k == 0:
                is_dep = 1.0
            elif k == 1 and p[2] < -0.35:
                is_dep = smoothstep(0.35, 0.95, -p[2])
            elif k == 5 and p[2] > 0.35:
                is_dep = smoothstep(0.35, 0.95, p[2])
            boundary_ring.append((p[0], p[1], k, p[2], is_dep))
        arm_boundary_ranges.append((start_idx, len(boundary_ring), k))

    M = len(boundary_ring)

    # -------------------------------------------------------------------------
    # 1. Single Continuous Seamless 360° Freeform Golden-Bronze Roof Shell!
    # -------------------------------------------------------------------------
    top_rings = []  # top_rings[ir][im]
    bot_rings = []  # bot_rings[ir][im]

    # Center apex vertex (r = 0)
    z0_top, th0 = eval_phoenix_roof_z(0.0, 0.0, 0.0)
    center_top = bm.verts.new((0.0, 0.0, z0_top))
    center_bot = bm.verts.new((0.0, 0.0, z0_top - th0))

    for ir in range(1, n_rad + 1):
        # Smooth radial spacing: slightly denser near central dome and near outer eave
        u = ir / n_rad
        u_ease = u ** 1.06
        t_ring = []
        b_ring = []
        for im in range(M):
            bx, by, ak, sp, is_dep = boundary_ring[im]
            x = bx * u_ease
            y = by * u_ease
            zt, th = eval_phoenix_roof_z(x, y, u, is_departure_bay=is_dep)
            t_ring.append(bm.verts.new((x, y, zt)))
            b_ring.append(bm.verts.new((x, y, zt - th)))
        top_rings.append(t_ring)
        bot_rings.append(b_ring)

    # Central fan around r=0
    for im in range(M):
        jm = (im + 1) % M
        ft = bm.faces.new([center_top, top_rings[0][jm], top_rings[0][im]])
        ft.material_index = 0
        ft.smooth = True
        for lp in ft.loops:
            co = lp.vert.co
            lp[uv_layer].uv = (co.x * 0.022, co.y * 0.022)

        fb = bm.faces.new([center_bot, bot_rings[0][im], bot_rings[0][jm]])
        fb.material_index = 1
        fb.smooth = True
        for lp in fb.loops:
            lp[uv_layer].uv = (0.5, 0.5)

    # Radial quad rings (seamless across all 6 valleys!)
    for ir in range(n_rad - 1):
        u0 = (ir + 1) / n_rad
        u1 = (ir + 2) / n_rad
        for im in range(M):
            jm = (im + 1) % M
            # Top Golden-Bronze Roof Exterior (oriented upward +Z!)
            ft = bm.faces.new([
                top_rings[ir][im],
                top_rings[ir][jm],
                top_rings[ir + 1][jm],
                top_rings[ir + 1][im],
            ])
            ft.material_index = 0
            ft.smooth = True
            # Radial-aligned standing-seam UVs so metallic seams radiate cleanly out along every wing!
            for lp in ft.loops:
                co = lp.vert.co
                r_pt = math.hypot(co.x, co.y)
                ang_pt = math.atan2(co.y, co.x)
                lp[uv_layer].uv = (ang_pt * 8.0, r_pt * 0.024)

            # Bottom Warm Ivory-Champagne Acoustic Soffit (oriented downward -Z)
            fb = bm.faces.new([
                bot_rings[ir][im],
                bot_rings[ir + 1][im],
                bot_rings[ir + 1][jm],
                bot_rings[ir][jm],
            ])
            fb.material_index = 1
            fb.smooth = True
            fb.loops[0][uv_layer].uv = (1.0 - u0, im * 0.15)
            fb.loops[1][uv_layer].uv = (1.0 - u1, im * 0.15)
            fb.loops[2][uv_layer].uv = (1.0 - u1, (im + 1) * 0.15)
            fb.loops[3][uv_layer].uv = (1.0 - u0, (im + 1) * 0.15)

    # Iconic Sculptural Ivory-White Aerodynamic Bullnose Fascia Rim around the ENTIRE 1.3km Perimeter!
    outer_top = top_rings[-1]
    outer_bot = bot_rings[-1]
    mid_rim = []
    for im in range(M):
        vt = outer_top[im].co
        vb = outer_bot[im].co
        # Slightly project bullnose outward by 1.3m for crisp curved aerodynamic lip
        out_dir = Vector((vt.x, vt.y, 0.0)).normalized()
        mid_rim.append(bm.verts.new((0.5 * (vt + vb)) + out_dir * 1.35))

    for im in range(M):
        jm = (im + 1) % M
        # Upper white fascia bevel
        f1 = bm.faces.new([outer_top[im], outer_top[jm], mid_rim[jm], mid_rim[im]])
        f1.material_index = 2
        f1.smooth = True
        # Lower white fascia bevel
        f2 = bm.faces.new([mid_rim[im], mid_rim[jm], outer_bot[jm], outer_bot[im]])
        f2.material_index = 2
        f2.smooth = True

    # -------------------------------------------------------------------------
    # 2. Central 6-Petal Hexagonal Flower Oculus + 6 Skylight Ribbons + 6 Bay Bubble Skylights
    # -------------------------------------------------------------------------
    # Central 6-Petal Hexagonal Flower Skylight Oculus (r = 46..68m star flower right at apex!)
    flower_pts = []
    n_fl = 72
    for i in range(n_fl):
        ang_deg = 360.0 * i / n_fl
        # Align the 6 petals smoothly with the 6 arm azimuths!
        min_d = min(abs(((ang_deg - a["az"] + 180.0) % 360.0) - 180.0) for a in ARMS)
        petal = math.exp(-((min_d) / 18.0) ** 2)
        rf = 40.0 + 26.0 * petal
        fx, fy = _az_unit(ang_deg)
        px, py = fx * rf, fy * rf
        pz, _ = eval_phoenix_roof_z(px, py, rf / 240.0)
        flower_pts.append((px, py, pz))
    _add_skylight_patch(bm, flower_pts, mat_glass=3, mat_frame=2, z_lift=0.35, frame_w=2.4)

    # 6 Iconic Radial White Structural Ribs inside Central Flower
    for arm in ARMS:
        ux, uy = _az_unit(arm["az"])
        px, py = ux * 64.0, uy * 64.0
        pz, _ = eval_phoenix_roof_z(px, py, 0.28)
        add_cylinder(bm, (0.0, 0.0, z0_top + 0.95), (px, py, pz + 0.45), 0.72, 0.52, segs=6, mat_idx=2)

    # 6 Sweeping Diagrid Skylight Ribbons streaming out along every arm spine!
    # (Arm 0 ends cleanly right at the North Departure canopy brow; Arms 1..5 run full length!)
    for k in range(6):
        _add_skylight_ribbon_along_arm(bm, k, mat_glass=3, mat_frame=2)

    # 6 Sculpted Smooth Oval/Teardrop Bay Skylights nestled compactly around the central hub (matching photo!)
    for k in range(6):
        vaz = _valley_az_deg(k)
        rc = 116.0 if k in (0, 5) else 108.0
        rx_rad = 22.0 if k in (0, 5) else 18.0
        ry_rad = 30.0 if k in (0, 5) else 24.0
        ux, uy = _az_unit(vaz)
        rx, ry = uy, -ux
        bub_pts = []
        for j in range(24):
            ang = 2.0 * math.pi * j / 24
            ca, sa = math.cos(ang), math.sin(ang)
            al = rc + ry_rad * ca
            ac = rx_rad * sa * (1.0 + 0.14 * ca)
            px = ux * al + rx * ac
            py = uy * al + ry * ac
            pz, _ = eval_phoenix_roof_z(px, py, min(0.82, al / VALLEY_RADII[k]))
            bub_pts.append((px, py, pz))
        _add_skylight_patch(bm, bub_pts, mat_glass=3, mat_frame=2, z_lift=0.14, frame_w=1.8)

    # -------------------------------------------------------------------------
    # 3. Continuous Sloped Multi-Story Glass Curtain Wall + Grounded Plinth + C-Columns!
    # -------------------------------------------------------------------------
    # Inset boundary points smoothly along local inward normal so overhang is uniform (~10m piers, ~17m departure bays)
    wall_xy = []
    wall_normals = []
    wall_top_z = []

    for im in range(M):
        p_prev = boundary_ring[(im - 1) % M]
        p_curr = boundary_ring[im]
        p_next = boundary_ring[(im + 1) % M]

        # Tangential vector along clockwise perimeter
        tx = p_next[0] - p_prev[0]
        ty = p_next[1] - p_prev[1]
        tl = max(1e-4, math.hypot(tx, ty))
        tx /= tl
        ty /= tl
        # Outward normal for clockwise ring (0° North -> 90° East -> 180° South): (-ty, +tx)
        nx, ny = -ty, tx
        # Verify outward sign relative to origin (for star-shaped perimeter, dot((x,y), n) > 0!)
        if nx * p_curr[0] + ny * p_curr[1] < 0.0:
            nx, ny = -nx, -ny

        is_dep = p_curr[4]
        inset = 10.2 + 7.5 * is_dep
        wx = p_curr[0] - nx * inset
        wy = p_curr[1] - ny * inset
        zt, th = eval_phoenix_roof_z(wx, wy, 0.88, is_departure_bay=is_dep)
        wall_xy.append((wx, wy, p_curr[2], p_curr[3], is_dep))
        wall_normals.append((nx, ny))
        wall_top_z.append(zt - th + 0.65)

    # Build sloped curtain wall (bases inset +2.2m outward at ground for dramatic sleek architectural batter)
    base_verts = []
    plinth_verts = []
    top_verts = []
    s_wall = [0.0]

    for im in range(M):
        wx, wy, ak, sp, is_dep = wall_xy[im]
        nx, ny = wall_normals[im]
        zt = wall_top_z[im]
        if im > 0:
            s_wall.append(s_wall[-1] + math.hypot(wx - wall_xy[im - 1][0], wy - wall_xy[im - 1][1]))
        # Subtle sleek outward slope at top (characteristic Zaha Hadid glass curtain lean!)
        top_verts.append(bm.verts.new((wx + nx * 1.4, wy + ny * 1.4, zt)))
        base_verts.append(bm.verts.new((wx, wy, 0.0)))
        plinth_verts.append(bm.verts.new((wx - nx * 0.4, wy - ny * 0.4, -1.5)))

    for im in range(M):
        jm = (im + 1) % M
        u0 = s_wall[im] / 42.0
        u1 = (s_wall[jm] if jm > 0 else (s_wall[-1] + math.hypot(wall_xy[0][0] - wall_xy[-1][0], wall_xy[0][1] - wall_xy[-1][1]))) / 42.0

        # Main multi-story glass curtain wall
        fw = bm.faces.new([base_verts[im], base_verts[jm], top_verts[jm], top_verts[im]])
        fw.material_index = 4
        fw.smooth = True
        fw.loops[0][uv_layer].uv = (u0, 0.0)
        fw.loops[1][uv_layer].uv = (u1, 0.0)
        fw.loops[2][uv_layer].uv = (u1, 1.0)
        fw.loops[3][uv_layer].uv = (u0, 1.0)

        # Grounded foundation plinth (Z = -1.5 .. 0.0m, ensures zero floating gaps on apron!)
        fp = bm.faces.new([plinth_verts[im], plinth_verts[jm], base_verts[jm], base_verts[im]])
        fp.material_index = 7
        fp.smooth = False

    # Sculptural White Perimeter C-Columns / Slanted Support Struts supporting the Cantilevered Canopy!
    for im in range(0, M, 3):
        wx, wy, ak, sp, is_dep = wall_xy[im]
        nx, ny = wall_normals[im]
        bx, by = boundary_ring[im][0], boundary_ring[im][1]
        zt_out, th_out = eval_phoenix_roof_z(bx - nx * 3.5, by - ny * 3.5, 0.96, is_departure_bay=is_dep)
        col_top_z = zt_out - th_out + 0.3

        # Outer leaning white V-column under overhanging eave (extra bold at North Departure Curb!)
        foot_x = wx + nx * (4.5 + 5.5 * is_dep)
        foot_y = wy + ny * (4.5 + 5.5 * is_dep)
        head_x = bx - nx * 3.8
        head_y = by - ny * 3.8
        rad_b = 1.05 if is_dep > 0.25 else 0.58
        rad_t = 0.85 if is_dep > 0.25 else 0.48
        add_cylinder(bm, (foot_x, foot_y, -1.0), (head_x, head_y, col_top_z), rad_b, rad_t, segs=8, mat_idx=2)

    # -------------------------------------------------------------------------
    # 4. Five Traditional Chinese Courtyard Gardens at Passenger Pier Tips (A, B, C, D, E)!
    #    Positioned right at the open sculpted nose terrace so pilots see the 5 iconic gardens!
    # -------------------------------------------------------------------------
    for k in range(1, 6):
        arm = ARMS[k]
        az = arm["az"]
        r_g = arm["r_tip"] + 2.0
        gx, gy = _arm_local_to_world(az, r_g, 0.0)
        rad_z = math.radians(-az)
        # Curved stone garden terrace deck extending cleanly beyond the rounded nose curtain wall
        add_box(bm, (gx, gy, 1.0), (28.0, 22.0, 2.2), mat_idx=7, rot_z=rad_z)
        add_box(bm, (gx, gy, 2.2), (24.0, 18.0, 0.5), mat_idx=8, rot_z=rad_z)
        # White sculptural Chinese garden screen wall & subtle pavilion frame
        px_w, py_w = _arm_local_to_world(az, r_g + 8.5, 0.0)
        add_box(bm, (px_w, py_w, 3.6), (18.0, 1.2, 3.2), mat_idx=2, rot_z=rad_z)
        for ox, oy, th in ((-7.5, -3.0, 5.8), (7.5, -3.0, 5.5), (-5.5, 3.5, 6.4), (5.5, 3.5, 6.0), (0.0, 1.5, 6.8)):
            tx, ty = _arm_local_to_world(az, r_g + oy, ox)
            add_cylinder(bm, (tx, ty, 2.2), (tx, ty, th), 2.9, 1.4, segs=8, mat_idx=8)

    obj = make_mesh_object("ZBAD_Phoenix_MainTerminal", bm, _shell_mat_list(mats), col)

    wall_info = {
        "wall_xy": wall_xy,
        "wall_normals": wall_normals,
        "arm_ranges": arm_boundary_ranges,
        "arms": ARMS,
    }
    return obj, wall_info
