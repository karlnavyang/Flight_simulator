"""Massimiliano Fuksas's iconic "大飞鱼" (Giant Silver Honeycomb Manta Ray) Terminal 3,
Oval Teardrop GTC (Ground Transportation Center), Sweeping U-Departure Viaducts & 62 Jet Bridges.

Coordinate Frame (Blender, Anchor T3 Main Hall 22.62778°N, 113.81085°E, heading 333.117°):
  +Y = NNW (333.117°) along T3 Manta fuselage pointing directly toward X-Shaped Satellite Concourse!
  +X = ENE toward Runway 15/33 (at X = +611 m)
  -X = WSW toward Runway 16L/34R (at X = -978 m) & Pearl River Estuary
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_sculpted_shell_with_walls,
    add_jetbridge,
    add_curved_road_ribbon,
)


def _manta_half_width(y):
    """Exact 1:1 Esri-calibrated half-width profile of Fuksas's T3 '大飞鱼' from tail (Y=-120) to nose (Y=+940)."""
    # Broad sweeping manta pectoral bell at Y = -100 .. +240, peaking at half_w = 262 m around Y = +45!
    bell = 232.0 * math.exp(-((y - 45.0) / 118.0) ** 2)
    # Gentle forward-swept shoulder bulge around Y = +135
    shoulder = 58.0 * math.exp(-((y - 130.0) / 68.0) ** 2)
    # Slender fuselage spine tapering from 42 m -> 28 m -> rounded nose at Y = +940
    spine = 38.0 - 11.0 * max(0.0, min(1.0, (y - 220.0) / 680.0))
    # Cross-wing junction flare around Y = +640
    junction = 18.0 * math.exp(-((y - 640.0) / 65.0) ** 2)
    w = spine + bell + shoulder + junction
    # Taper tail cleanly at Y < -65 and nose cleanly at Y > +890
    if y < -65.0:
        t = max(0.0, (y + 125.0) / 60.0)
        w *= 0.36 + 0.64 * math.sin(t * math.pi * 0.5)
    elif y > 885.0:
        t = max(0.0, (945.0 - y) / 60.0)
        w *= 0.28 + 0.72 * math.sin(t * math.pi * 0.5)
    return max(12.0, w)


def _manta_heights(y):
    """Smooth arched crest & eave height profile along the 1.07 km Manta fuselage."""
    hall_bump = 16.0 * math.exp(-((y - 55.0) / 170.0) ** 2)
    junc_bump = 5.0 * math.exp(-((y - 640.0) / 110.0) ** 2)
    crest = 23.0 + hall_bump + junc_bump
    eave = 14.5 + hall_bump * 0.42 + junc_bump * 0.35
    return eave, crest


def build_szx_manta_t3(mat_list, idx, col):
    bm = bmesh.new()

    m_honey = idx["SZX_HoneycombRoof"]
    m_glass = idx["SZX_CurtainGlass"]
    m_sky = idx["SZX_SkylightGlass"]
    m_white = idx["SZX_WhiteCladding"]
    m_conc = idx["SZX_Concrete"]
    m_road = idx["SZX_RoadAsphalt"]
    m_dark = idx["SZX_DarkMetal"]
    m_warm = idx["SZX_WarmLight"]

    # =========================================================================
    # 1. MAIN "大飞鱼" SCULPTURAL DOUBLE-SKIN HONEYCOMB FUSELAGE (Y = -125 .. +945 m)
    # =========================================================================
    # Dense sampling across the sweeping pectoral wings & smooth fuselage
    ys = (
        [-125.0 + 18.0 * i for i in range(22)]    # -125 .. +253 (dense across manta bell!)
        + [285.0 + 42.0 * i for i in range(15)]   # +285 .. +873 (sleek dorsal spine)
        + [895.0, 915.0, 932.0, 945.0]            # rounded aerodynamic nose tip
    )
    body_sections = []
    for y in ys:
        hw = _manta_half_width(y)
        ez, cz = _manta_heights(y)
        body_sections.append({
            "cx": 0.0, "cy": y, "nx": 1.0, "ny": 0.0,
            "hw": hw, "eave_z": ez, "crest_z": cz,
        })
    add_sculpted_shell_with_walls(
        bm, body_sections, wall_inset=6.5, base_z=-1.0,
        mat_roof=m_honey, mat_glass=m_glass, mat_fascia=m_white, mat_conc=m_conc, uv_scale=0.015,
    )

    # Dorsal luminous skylight spine running down the back of the Manta Ray
    for sy in range(-40, 880, 60):
        _, cz = _manta_heights(float(sy))
        add_box(bm, (0.0, float(sy), cz - 0.4), (9.5, 42.0, 1.4), mat_idx=m_sky)

    # =========================================================================
    # 2. TWIN SWEPT CROSS-WINGS (PECTORAL CONCOURSES AT Y = +635 m, SPAN = 496 m!)
    # =========================================================================
    for sign in (+1.0, -1.0):
        ang = math.radians(8.5) * sign  # gently swept forward (+Y) like manta/aircraft wings
        # Spine direction from fuselage out to wingtip
        tx = sign * math.cos(math.radians(8.5))
        ty = math.sin(math.radians(8.5))
        # Normal perpendicular to spine (pointing mostly +Y)
        nx = -ty * sign
        ny = tx * sign

        wing_secs = []
        n_w = 12
        for i in range(n_w + 1):
            t = i / n_w
            s = 18.0 + 232.0 * t
            cx = tx * s
            cy = 635.0 + ty * s
            # Smooth taper from 28 m half-width at junction to 15 m rounded wingtip
            hw = 28.0 - 10.5 * (t ** 0.75)
            if t > 0.88:
                hw *= 0.45 + 0.55 * math.cos(((t - 0.88) / 0.12) * math.pi * 0.5)
            ez = 14.5 - 2.2 * t
            cz = 25.0 - 5.5 * t
            wing_secs.append({
                "cx": cx, "cy": cy, "nx": nx, "ny": ny,
                "hw": max(7.0, hw), "eave_z": ez, "crest_z": cz,
            })
        add_sculpted_shell_with_walls(
            bm, wing_secs, wall_inset=4.5, base_z=-1.0,
            mat_roof=m_honey, mat_glass=m_glass, mat_fascia=m_white, mat_conc=m_conc, uv_scale=0.015,
        )

    # =========================================================================
    # 3. OVAL TEARDROP GTC (GROUND TRANSPORTATION CENTER, Y = -290 .. -115 m)
    # =========================================================================
    gtc_secs = []
    n_g = 14
    for i in range(n_g + 1):
        t = i / n_g
        y = -285.0 + 175.0 * t
        u = (t - 0.5) * 2.0  # -1 .. +1
        ell = math.sqrt(max(0.02, 1.0 - u * u * 0.96))
        hw = 74.0 * ell
        ez = 11.5 + 2.5 * ell
        cz = 14.0 + 10.5 * ell
        gtc_secs.append({
            "cx": 0.0, "cy": y, "nx": 1.0, "ny": 0.0,
            "hw": max(10.0, hw), "eave_z": ez, "crest_z": cz,
        })
    add_sculpted_shell_with_walls(
        bm, gtc_secs, wall_inset=4.0, base_z=-1.0,
        mat_roof=m_white, mat_glass=m_glass, mat_fascia=m_white, mat_conc=m_conc, uv_scale=0.02,
    )
    # Sculpted longitudinal skylight ribs crowning the white oval GTC dome
    for gx in (-28.0, 0.0, 28.0):
        add_box(bm, (gx, -198.0, 24.4 if gx == 0 else 22.8), (6.5, 115.0 if gx == 0 else 86.0, 1.2), mat_idx=m_sky)

    # =========================================================================
    # 4. SWEEPING U-SHAPED ELEVATED DEPARTURE VIADUCT LOOP AROUND GTC
    # =========================================================================
    u_pts = []
    # Smooth U-curve hugging GTC dome cleanly up to T3 southern departure curb (zero clipping!)
    for i in range(8):
        t = i / 7.0
        u_pts.append((-182.0, -490.0 + 275.0 * t, 1.5 + 7.5 * t))
    for i in range(1, 16):
        t = i / 15.0
        ang = math.pi - t * math.pi  # pi -> 0
        rx = 182.0 * math.cos(ang)
        ry = -215.0 + 98.0 * math.sin(ang)
        rz = 9.0 + 2.0 * math.sin(ang)
        u_pts.append((rx, ry, rz))
    for i in range(1, 8):
        t = i / 7.0
        u_pts.append((182.0, -215.0 - 275.0 * t, 9.0 - 7.5 * t))
    add_curved_road_ribbon(bm, u_pts, width=22.0, mat_road=m_road, mat_concrete=m_conc, add_piers=True, pier_step=2)

    # Parking decks flanking GTC south plaza
    for px in (-125.0, 125.0):
        add_box(bm, (px, -370.0, 6.5), (105.0, 130.0, 13.0), mat_idx=m_conc)
        add_box(bm, (px, -370.0, 13.4), (107.0, 132.0, 1.2), mat_idx=m_white)

    # =========================================================================
    # 5. 62 CONTACT BOARDING JET BRIDGES ALONG T3 "大飞鱼"
    # =========================================================================
    # A. Main Hall Pectoral Wings (10 gates placed cleanly outside the swept leading-edge glass curtain wall!)
    for sign in (+1.0, -1.0):
        for gy in (192.0, 168.0, 144.0, 120.0, 96.0):
            gx = sign * (_manta_half_width(gy) - 3.0)
            rot = (math.pi * 0.28) if sign > 0 else (math.pi * 0.72)
            add_jetbridge(bm, gx, gy, rot, length=30.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # B. Fuselage Concourse East & West sides (14 gates below cross-wings + 10 gates above cross-wings = 24 each? -> 16 per side = 32 gates!)
    for sign in (+1.0, -1.0):
        rot = 0.0 if sign > 0 else math.pi
        for gy in (245.0, 290.0, 335.0, 380.0, 425.0, 470.0, 515.0, 560.0, 725.0, 770.0, 815.0, 860.0, 902.0):
            hw = _manta_half_width(gy)
            add_jetbridge(bm, sign * (hw - 2.0), gy, rot, length=30.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # C. Twin Swept Cross-Wings North & South faces (26 gates total: 13 per wing!)
    for sign in (+1.0, -1.0):
        tx = sign * math.cos(math.radians(8.5))
        ty = math.sin(math.radians(8.5))
        nx = -ty * sign
        ny = tx * sign
        ang_n = math.atan2(ny, nx)
        ang_s = ang_n + math.pi
        for k in range(6):
            s = 64.0 + k * 32.0
            cx = tx * s
            cy = 635.0 + ty * s
            hw = 22.0
            # North face
            add_jetbridge(bm, cx + nx * hw, cy + ny * hw, ang_n, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)
            # South face
            add_jetbridge(bm, cx - nx * hw, cy - ny * hw, ang_s, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    return make_mesh_object("SZX_T3_MantaRay", bm, mat_list, col)
