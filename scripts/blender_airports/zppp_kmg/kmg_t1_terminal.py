"""Kunming Changshui International Airport (ZPPP / KMG) — 100% Mirror-Symmetric T1 Main Terminal
("七彩云南" Seven-Color Yunnan — SOM / Arup / BIAD), 7 Sweeping Structural Arch Ribbons,
Symmetric Checkered Skylight Roof, Symmetric Stepped Rear Piers (1,160 m span),
Symmetric Front Y-Piers (770 m span), 68 T1 Jet Bridges, and Teardrop GTC / Viaduct Complex.

Coordinate System (Esri z=16 upright-calibrated, 1:1 meters):
  Anchor: lat=25.099294 N, lon=102.926850 E (exact T1/ATC/S1 symmetry axis!)
  +Y = 38.232 deg True (NE, along Runways 03/21 & 04/22 toward ATC & S1 Satellite)
  +X = 128.232 deg True (SE, strictly perpendicular to symmetry spine X = 0)
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_sweeping_arch_ribbon,
    add_sculpted_wing_shell,
    add_curved_road,
    add_jetbridge,
)


def _smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def _t1_spine_half_width(y):
    """Exact upright-calibrated symmetric half-width of T1 Main Hall -> Concave Waist ->
    Central Spine -> North Y-Fork Hub (100% symmetric around X = 0)."""
    if y <= 65.0:
        # Grand Main Departure Hall: 356 m wide at rear curb (Y=-80..+65)
        return 178.0
    elif y <= 315.0:
        # Iconic sweeping hyperbolic concave curve narrowing from Main Hall into sleek Spine!
        t = (y - 65.0) / 250.0
        # Fast initial concave sweep (quarter-circle feel matching satellite photo!)
        curve = (1.0 - t) ** 2.35
        return 34.0 + 144.0 * curve
    elif y <= 495.0:
        # Sleek straight Central Spine (~68 m wide)
        return 34.0
    else:
        # Smooth concave flare into Symmetric North Y-Fork Hub (Y = 495 .. 648)
        t = max(0.0, min(1.0, (y - 495.0) / 153.0))
        return 34.0 + 96.0 * (t ** 2.05)


def _t1_roof_z(x, y):
    """Undulating double-curved golden canopy elevation over T1 Main Hall & Central Spine."""
    hw = max(28.0, _t1_spine_half_width(y))
    s = max(-1.0, min(1.0, x / hw))
    dome = math.sqrt(max(0.0, 1.0 - (s * s) * 0.90))

    if y <= 140.0:
        ty = _smoothstep(-82.0, 140.0, y)
        eave_z = 21.0 + 3.0 * math.sin(ty * math.pi)
        crest_z = 38.5 + 4.0 * math.sin(ty * math.pi * 0.85)
        ripple = 1.4 * math.cos(s * math.pi * 6.0) * (1.0 - abs(s) * 0.45) * (1.0 - ty * 0.35)
        return eave_z + (crest_z - eave_z) * (dome ** 0.85) + ripple
    elif y <= 320.0:
        t = _smoothstep(140.0, 320.0, y)
        eave_z = 21.0 - 3.2 * t
        crest_z = 38.5 - 11.5 * t
        return eave_z + (crest_z - eave_z) * (dome ** 0.90)
    else:
        eave_z = 17.8
        crest_z = 27.0 + 3.0 * _smoothstep(495.0, 625.0, y)
        return eave_z + (crest_z - eave_z) * (dome ** 0.90)


def _build_main_hall_and_spine(bm, m):
    """100% symmetric Main Hall, Concave Waist, Central Spine, North Y-Fork Hub,
    7 Sweeping '七彩云南' Golden Arch Ribbons, Two-Wing Checkered Skylights, and Spine Jet Bridges."""
    y_vals = [
        -82.0, -56.0, -24.0, 10.0, 40.0, 65.0,
        92.0, 122.0, 155.0, 192.0, 232.0, 274.0, 315.0,
        360.0, 405.0, 450.0, 495.0, 535.0, 572.0, 608.0, 634.0, 642.0,
    ]
    sections = []
    for y in y_vals:
        hw = _t1_spine_half_width(y)
        if y <= 140.0:
            ty = _smoothstep(-82.0, 140.0, y)
            ez = 21.0 + 3.0 * math.sin(ty * math.pi)
            cz = 38.5 + 4.0 * math.sin(ty * math.pi * 0.85)
        elif y <= 320.0:
            t = _smoothstep(140.0, 320.0, y)
            ez = 21.0 - 3.2 * t
            cz = 38.5 - 11.5 * t
        else:
            ez = 17.8
            cz = 27.0 + 3.0 * _smoothstep(495.0, 625.0, y)
        sections.append(dict(cx=0.0, cy=y, nx=1.0, ny=0.0, hw=hw, eave_z=ez, crest_z=cz, arch_pow=0.86))

    add_sculpted_wing_shell(
        bm,
        sections,
        wall_inset=7.5,
        base_z=-1.0,
        mat_roof=m["ZPPP_GoldenRoof"],
        mat_glass=m["ZPPP_CurtainGlass"],
        mat_fascia=m["ZPPP_DarkBronze"],
        mat_conc=m["ZPPP_Concrete"],
        uv_scale=0.012,
        cap_start=True,
        cap_end=True,
        n_u=15,
    )

    # Front Landside Warm Mezzanine Glow + 7 Symmetric V-Shaped Bronze-Gold Portal Mega-Columns
    add_box(bm, (0.0, -82.8, 12.2), (336.0, 1.4, 2.0), mat_idx=m["ZPPP_WarmLight"])
    ribbon_x_starts = [-150.0, -100.0, -50.0, 0.0, 50.0, 100.0, 150.0]
    for cx in ribbon_x_starts:
        z_top = _t1_roof_z(cx, -81.0) - 0.6
        add_cylinder(bm, (cx - 5.0, -86.8, 9.0), (cx - 1.3, -83.2, z_top), 1.30, 0.95, segs=8, mat_idx=m["ZPPP_RibbonGold"])
        add_cylinder(bm, (cx + 5.0, -86.8, 9.0), (cx + 1.3, -83.2, z_top), 1.30, 0.95, segs=8, mat_idx=m["ZPPP_RibbonGold"])
        add_cylinder(bm, (cx - 5.0, -86.8, -0.5), (cx - 5.0, -86.8, 9.2), 1.35, 1.30, segs=8, mat_idx=m["ZPPP_Concrete"])
        add_cylinder(bm, (cx + 5.0, -86.8, -0.5), (cx + 5.0, -86.8, 9.2), 1.35, 1.30, segs=8, mat_idx=m["ZPPP_Concrete"])

    # 7 Symmetric Sweeping '七彩云南' Golden Structural Arch Ribbons
    for r_idx, x0 in enumerate(ribbon_x_starts):
        pts = []
        z_front = _t1_roof_z(x0, -81.0)
        pts.append((x0, -88.8, max(12.5, z_front - 8.5)))
        pts.append((x0, -86.2, z_front - 2.0))
        pts.append((x0, -81.5, z_front + 1.35))

        is_inner = abs(x0) <= 55.0
        y_end = 638.0 if is_inner else 178.0
        n_steps = 28 if is_inner else 14
        for k in range(1, n_steps):
            t = k / (n_steps - 1)
            y = -81.0 + (y_end + 81.0) * t
            hw = _t1_spine_half_width(y)
            if y <= 65.0:
                x = x0
            else:
                frac = x0 / 178.0
                x = frac * hw * (0.68 if is_inner else 0.84)
            z = _t1_roof_z(x, y) + 1.35
            pts.append((x, y, z))
        add_sweeping_arch_ribbon(
            bm,
            pts,
            width=6.0 if r_idx == 3 else 4.6,
            depth=2.3,
            mat_idx=m["ZPPP_RibbonGold"],
            uv_scale=0.015,
        )

    # Symmetric Two-Wing Checkered Skylight Array (flanking central spine ridge, matching satellite 1:1!)
    bay_centers = [-125.0, -75.0, -25.0, 25.0, 75.0, 125.0]
    row_ys = [-58.0, -34.0, -10.0, 14.0, 38.0, 62.0, 86.0, 110.0]
    for ri, ry in enumerate(row_ys):
        hw_lim = _t1_spine_half_width(ry) - 22.0
        for bc in bay_centers:
            # Mirror-symmetric stagger across X = 0!
            sign = 1.0 if bc > 0 else -1.0
            stagger = (5.5 if (ri % 2 == 0) else -5.5) * sign
            bx = bc + stagger
            if abs(bx) > hw_lim or abs(bx) < 16.0:
                continue
            rz = _t1_roof_z(bx, ry)
            add_box(bm, (bx, ry, rz - 0.65), (13.0, 14.5, 2.8), mat_idx=m["ZPPP_DarkBronze"])
            add_box(bm, (bx, ry, rz + 0.82), (10.6, 12.0, 0.35), mat_idx=m["ZPPP_SkylightGlass"])

    # Symmetric Jet Bridges along BOTH Concave Waist Curves & Central Spine!
    # Straight spine gates (5 per side) + concave bay curve gates (2 per side)
    for side in (-1.0, 1.0):
        # 2 gates along the south concave waist (Y = 200, 260)
        for gy in (205.0, 265.0):
            hw = _t1_spine_half_width(gy)
            # Local tangent slope d(hw)/dy
            dhw = (_t1_spine_half_width(gy + 8.0) - _t1_spine_half_width(gy - 8.0)) / 16.0
            # Outward normal pointing into apron bay
            nx = side
            ny = -dhw
            nl = math.hypot(nx, ny) or 1.0
            add_jetbridge(
                bm,
                (side * (hw - 4.0), gy),
                (nx / nl, ny / nl),
                length=33.0,
                mat_body=m["ZPPP_WhiteCladding"],
                mat_glass=m["ZPPP_CurtainGlass"],
                mat_dark=m["ZPPP_DarkBronze"],
                mat_conc=m["ZPPP_Concrete"],
            )
        # 5 gates along straight Central Spine (Y = 325 .. 505)
        for k in range(5):
            gy = 325.0 + k * 45.0
            hw = _t1_spine_half_width(gy)
            add_jetbridge(
                bm,
                (side * (hw - 4.0), gy),
                (side, 0.0),
                length=34.0,
                mat_body=m["ZPPP_WhiteCladding"],
                mat_glass=m["ZPPP_CurtainGlass"],
                mat_dark=m["ZPPP_DarkBronze"],
                mat_conc=m["ZPPP_Concrete"],
            )


def _build_pier_along_curve(bm, m, spine_pts, half_widths, eave_z=16.5, crest_z=24.5, root_crest_z=29.5, rib_count=3, gate_specs=None):
    """Lofts a sweeping golden finger pier along a calibrated 2D curve with smooth hub height blend."""
    n = len(spine_pts)
    sections = []
    normals = []
    for i, (cx, cy) in enumerate(spine_pts):
        if i == 0:
            dx, dy = spine_pts[1][0] - cx, spine_pts[1][1] - cy
        elif i == n - 1:
            dx, dy = cx - spine_pts[n - 2][0], cy - spine_pts[n - 2][1]
        else:
            dx, dy = spine_pts[i + 1][0] - spine_pts[i - 1][0], spine_pts[i + 1][1] - spine_pts[i - 1][1]
        L = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / L, dx / L
        normals.append((nx, ny))
        blend = _smoothstep(0.0, 1.5, float(i))
        cz_i = root_crest_z * (1.0 - blend) + crest_z * blend
        ez_i = (eave_z + 1.0) * (1.0 - blend) + eave_z * blend
        sections.append(
            dict(
                cx=cx,
                cy=cy,
                nx=nx,
                ny=ny,
                hw=half_widths[i],
                eave_z=ez_i,
                crest_z=cz_i,
                arch_pow=0.90,
            )
        )

    add_sculpted_wing_shell(
        bm,
        sections,
        wall_inset=4.5,
        base_z=-1.0,
        mat_roof=m["ZPPP_GoldenRoof"],
        mat_glass=m["ZPPP_CurtainGlass"],
        mat_fascia=m["ZPPP_DarkBronze"],
        mat_conc=m["ZPPP_Concrete"],
        uv_scale=0.014,
        cap_start=False,
        cap_end=True,
        n_u=11,
    )

    fracs = [-0.46, 0.0, 0.46] if rib_count == 3 else ([-0.35, 0.35] if rib_count == 2 else [0.0])
    for fr in fracs:
        r_pts = []
        dome = math.sqrt(max(0.0, 1.0 - (fr * fr) * 0.92))
        for i, (cx, cy) in enumerate(spine_pts):
            nx, ny = normals[i]
            hw = half_widths[i]
            ez_i = sections[i]["eave_z"]
            cz_i = sections[i]["crest_z"]
            z_rib = ez_i + (cz_i - ez_i) * (dome ** 0.90) + 0.95
            r_pts.append((cx + nx * (fr * hw), cy + ny * (fr * hw), z_rib))
        add_sweeping_arch_ribbon(bm, r_pts, width=3.2 if fr == 0.0 else 2.2, depth=1.5, mat_idx=m["ZPPP_RibbonGold"])

    if gate_specs:
        cum = [0.0]
        for i in range(1, n):
            cum.append(cum[-1] + math.hypot(spine_pts[i][0] - spine_pts[i - 1][0], spine_pts[i][1] - spine_pts[i - 1][1]))
        total_l = cum[-1]

        def sample_at(dist):
            dist = max(0.0, min(total_l, dist))
            for i in range(n - 1):
                if cum[i] <= dist <= cum[i + 1]:
                    t = (dist - cum[i]) / max(1e-4, cum[i + 1] - cum[i])
                    px = spine_pts[i][0] * (1 - t) + spine_pts[i + 1][0] * t
                    py = spine_pts[i][1] * (1 - t) + spine_pts[i + 1][1] * t
                    nx = normals[i][0] * (1 - t) + normals[i + 1][0] * t
                    ny = normals[i][1] * (1 - t) + normals[i + 1][1] * t
                    nl = math.hypot(nx, ny) or 1.0
                    hw = half_widths[i] * (1 - t) + half_widths[i + 1] * t
                    return px, py, nx / nl, ny / nl, hw
            return spine_pts[-1][0], spine_pts[-1][1], normals[-1][0], normals[-1][1], half_widths[-1]

        for side, start_d, end_d, count in gate_specs:
            for k in range(count):
                t = k / max(1, count - 1) if count > 1 else 0.5
                d = start_d + (end_d - start_d) * t
                px, py, nx, ny, hw = sample_at(d)
                off = hw - 3.0
                rx = px + nx * (side * off)
                ry = py + ny * (side * off)
                add_jetbridge(
                    bm,
                    (rx, ry),
                    (nx * side, ny * side),
                    length=34.0,
                    mat_body=m["ZPPP_WhiteCladding"],
                    mat_glass=m["ZPPP_CurtainGlass"],
                    mat_dark=m["ZPPP_DarkBronze"],
                    mat_conc=m["ZPPP_Concrete"],
                )


def _build_symmetric_four_piers(bm, m):
    """100% Mirror-Symmetric 4 Golden Finger Piers of Kunming Changshui T1,
    calibrated directly against the upright 50 m Esri z=16 satellite photo!"""
    # =========================================================================
    # 1 & 2. SYMMETRIC REAR PIERS (SW & SE — strictly perpendicular along +-X!)
    #   Span: X = -580 m .. +580 m (1,160 m total wingspan!)
    #   Inner neck (|X| = 155..375): Y = +88, hw = 24 m (north edge Y=+112, south edge Y=+64)
    #   Iconic stepped wider outer head (|X| = 385..580): steps southward to Y=+48 (64 m wide, center Y=+80, hw=32 m!)
    # =========================================================================
    for sgn in (-1.0, 1.0):
        # Always march from root -> tip along sgn * X
        rear_pts = [
            (sgn * 118.0, 92.0),
            (sgn * 170.0, 91.0),
            (sgn * 225.0, 90.0),
            (sgn * 310.0, 90.0),
            (sgn * 372.0, 90.0),
            (sgn * 384.0, 81.0),  # Crisp iconic southward step at |X| = 380!
            (sgn * 465.0, 81.0),
            (sgn * 545.0, 81.0),
            (sgn * 580.0, 81.0),
        ]
        rear_hw = [44.0, 32.0, 23.0, 22.0, 22.0, 31.0, 31.0, 30.0, 28.0]
        # Normal (-dy, dx): for sgn=+1 (dx>0), normal=(0,+1)=NORTH; for sgn=-1 (dx<0), normal=(0,-1)=SOUTH!
        north_side = 1 if sgn > 0 else -1
        south_side = -north_side
        _build_pier_along_curve(
            bm, m, rear_pts, rear_hw,
            eave_z=16.5, crest_z=24.2, root_crest_z=25.5, rib_count=3,
            # 7 gates along full North face (+Y), 3 gates along South face of wider outer head (|X|=415..540)
            gate_specs=[
                (north_side, 112.0, 432.0, 7),
                (south_side, 302.0, 427.0, 3),
            ],
        )
        # Signature recessed golden-bronze skylight/equipment frame inset along outer head roof (clearly visible on satellite!)
        add_box(bm, (sgn * 475.0, 81.0, 23.8), (132.0, 16.0, 1.4), mat_idx=m["ZPPP_RibbonGold"])

    # =========================================================================
    # 3 & 4. SYMMETRIC FRONT Y-PIERS (NW & NE — 100% mirror-symmetric Y-fork!)
    #   Branching smoothly from North Y-Fork (X = 0, Y = +615) out to (+-385, +795)!
    #   Symmetrically sweeping at +-26 deg with flared chamfered ends (hw = 37 m at tip)!
    # =========================================================================
    for sgn in (-1.0, 1.0):
        front_pts = [
            (sgn * 0.0, 610.0),
            (sgn * 58.0, 624.0),
            (sgn * 125.0, 654.0),
            (sgn * 200.0, 695.0),
            (sgn * 285.0, 742.0),
            (sgn * 348.0, 776.0),
            (sgn * 388.0, 798.0),
        ]
        front_hw = [42.0, 33.0, 28.0, 28.5, 30.5, 34.0, 37.0]
        # dx has sign sgn, dy > 0 -> normal (-dy, dx):
        # For sgn=+1 (NE pier): normal=(-dy, +dx) = NW (north-outer face!); -normal = SE (south-inner face!)
        # For sgn=-1 (NW pier): normal=(-dy, -dx) = SW (south-inner face!); -normal = NE (north-outer face!)
        outer_north = 1 if sgn > 0 else -1
        inner_south = -outer_north
        _build_pier_along_curve(
            bm, m, front_pts, front_hw,
            eave_z=16.8, crest_z=25.5, root_crest_z=29.8, rib_count=3,
            # 6 gates along north-outer face + 5 gates along south-inner face on EACH Y-pier!
            gate_specs=[
                (outer_north, 125.0, 405.0, 6),
                (inner_south, 130.0, 395.0, 5),
            ],
        )
        # Tip nose gate right off each Y-pier's chamfered end!
        add_jetbridge(
            bm,
            (sgn * 388.0, 818.0),
            (sgn * 0.35, 0.94),
            length=34.0,
            mat_body=m["ZPPP_WhiteCladding"],
            mat_glass=m["ZPPP_CurtainGlass"],
            mat_dark=m["ZPPP_DarkBronze"],
            mat_conc=m["ZPPP_Concrete"],
        )


def _build_landside_viaduct_and_gtc(bm, m):
    """Symmetric teardrop elevated departure/arrival viaduct loop, landscaped sunken GTC courtyard,
    Metro Line 6 skylight concourse pavilion, and flanking parking / hotel blocks."""
    # 1. Main Curbside Departure Viaduct Deck right across T1 front (Y = -110 .. -84, Z = 10.5 m)
    add_box(bm, (0.0, -98.0, 9.7), (356.0, 28.0, 1.6), mat_idx=m["ZPPP_RoadAsphalt"], uv_scale=0.04)
    add_box(bm, (0.0, -112.5, 10.3), (356.0, 1.2, 2.2), mat_idx=m["ZPPP_Concrete"])
    for px in range(-160, 161, 32):
        add_cylinder(bm, (px, -99.0, -1.0), (px, -99.0, 9.1), 1.3, 1.5, segs=8, mat_idx=m["ZPPP_Concrete"])

    # 2. Smooth Symmetric Teardrop Elevated Viaduct Loop hugging GTC courtyard (Y = -98 .. -620)
    def _cubic(p0, p1, p2, p3, n=18):
        out = []
        for k in range(n):
            t = k / (n - 1)
            mt = 1.0 - t
            x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
            y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
            out.append((x, y))
        return out

    west_loop = (
        [(-22.0, -820.0), (-22.0, -680.0)]
        + _cubic((-22.0, -680.0), (-22.0, -560.0), (-248.0, -525.0), (-248.0, -355.0), 16)[1:]
        + _cubic((-248.0, -355.0), (-248.0, -175.0), (-248.0, -98.0), (-176.0, -98.0), 16)[1:]
    )
    add_curved_road(bm, west_loop, z_top=10.5, width=16.0, mat_asphalt=m["ZPPP_RoadAsphalt"], mat_conc=m["ZPPP_Concrete"], piers=True)

    east_loop = (
        _cubic((176.0, -98.0), (248.0, -98.0), (248.0, -175.0), (248.0, -355.0), 16)
        + _cubic((248.0, -355.0), (248.0, -525.0), (22.0, -560.0), (22.0, -680.0), 16)[1:]
        + [(22.0, -820.0)]
    )
    add_curved_road(bm, east_loop, z_top=10.5, width=16.0, mat_asphalt=m["ZPPP_RoadAsphalt"], mat_conc=m["ZPPP_Concrete"], piers=True)

    # 3. Landscaped Sunken GTC Courtyard & Glass Metro Line 6 Concourse Pavilion
    add_cylinder(bm, (0.0, -350.0, -0.4), (0.0, -350.0, 0.35), 188.0, 185.0, segs=24, mat_idx=m["ZPPP_CourtyardGreen"])
    add_box(bm, (0.0, -172.0, 4.5), (210.0, 72.0, 9.5), mat_idx=m["ZPPP_Concrete"])
    add_box(bm, (0.0, -172.0, 10.2), (192.0, 54.0, 2.6), mat_idx=m["ZPPP_SkylightGlass"])
    for sx in (-65.0, 0.0, 65.0):
        add_box(bm, (sx, -120.0, 13.8), (11.0, 42.0, 4.2), mat_idx=m["ZPPP_CurtainGlass"])
        add_box(bm, (sx, -120.0, 16.2), (12.2, 43.0, 0.6), mat_idx=m["ZPPP_GoldenRoof"])

    # 4. Flanking Airport Parking Garages & Airport Hotel (SW / SE landside)
    add_box(bm, (-325.0, -280.0, 6.5), (105.0, 190.0, 14.0), mat_idx=m["ZPPP_Concrete"])
    add_box(bm, (-325.0, -280.0, 13.9), (108.0, 193.0, 0.8), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (-520.0, -320.0, 14.0), (54.0, 145.0, 28.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (-520.0, -320.0, 14.5), (55.5, 132.0, 21.0), mat_idx=m["ZPPP_CurtainGlass"])
    add_box(bm, (-520.0, -320.0, 28.6), (58.0, 148.0, 1.4), mat_idx=m["ZPPP_GoldenRoof"])
    add_box(bm, (345.0, -395.0, 9.0), (110.0, 140.0, 18.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (345.0, -395.0, 18.4), (112.0, 142.0, 0.9), mat_idx=m["ZPPP_DarkBronze"])


def build_kmg_t1_terminal(mat_list, mat_idx, collection):
    bm = bmesh.new()
    _build_main_hall_and_spine(bm, mat_idx)
    _build_symmetric_four_piers(bm, mat_idx)
    _build_landside_viaduct_and_gtc(bm, mat_idx)
    return make_mesh_object("ZPPP_KMG_T1_Terminal", bm, mat_list, collection)
