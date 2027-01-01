"""Shenzhen Bao'an Iconic X-Shaped Satellite Concourse (深圳机场卫星厅, 48 Gates),
85 m Shenzhen ATC Control Tower, and Maintenance Hangars.

Calibrated 1:1 to Esri Z=14/Z=16 satellite imagery:
  - X-Shaped Satellite Concourse center: Blender (-15.0, +2028.0)
  - 85 m Shenzhen ATC Control Tower:     Blender (-185.0, +1065.0)
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_sculpted_shell_with_walls,
    add_jetbridge,
)


def build_szx_satellite_and_tower(mat_list, idx, col):
    bm = bmesh.new()

    m_sat = idx["SZX_SatelliteRoof"]
    m_glass = idx["SZX_CurtainGlass"]
    m_sky = idx["SZX_SkylightGlass"]
    m_white = idx["SZX_WhiteCladding"]
    m_conc = idx["SZX_Concrete"]
    m_dark = idx["SZX_DarkMetal"]
    m_hangar = idx["SZX_HangarRoof"]
    m_warm = idx["SZX_WarmLight"]
    m_red = idx["SZX_RedBeacon"]

    # =========================================================================
    # 1. ICONIC X-SHAPED SATELLITE CONCOURSE (X = -15, Y = +2028, SPAN = 540 m!)
    # =========================================================================
    scx, scy = -15.0, 2028.0

    # Central Sculptural Diamond/Octagonal Skylight Hub Atrium
    add_cylinder(bm, (scx, scy, -1.0), (scx, scy, 24.0), 86.0, 82.0, segs=8, mat_idx=m_glass)
    add_cylinder(bm, (scx, scy, 23.5), (scx, scy, 31.5), 92.0, 56.0, segs=8, mat_idx=m_sat)
    add_cylinder(bm, (scx, scy, 31.2), (scx, scy, 34.0), 54.0, 32.0, segs=8, mat_idx=m_sky)
    add_cylinder(bm, (scx, scy, 25.0), (scx, scy, 26.8), 84.0, 84.0, segs=8, mat_idx=m_warm)

    # 4 Sweeping Curved X-Arms (NW, NE, SW, SE matching zgsz_z14_grid.jpg!)
    arm_angles_deg = [34.0, 146.0, 214.0, 326.0]
    for a_deg in arm_angles_deg:
        a_rad = math.radians(a_deg)
        ux, uy = math.cos(a_rad), math.sin(a_rad)
        nx, ny = -uy, ux

        arm_secs = []
        n_a = 11
        for i in range(n_a + 1):
            t = i / n_a
            s = 48.0 + 225.0 * t
            # Gentle graceful outward flare/curve matching the real X-satellite arms
            cx = scx + ux * s
            cy = scy + uy * s
            hw = 32.0 - 11.0 * (t ** 0.7)
            if t > 0.88:
                hw *= 0.45 + 0.55 * math.cos(((t - 0.88) / 0.12) * math.pi * 0.5)
            ez = 16.5 - 2.5 * t
            cz = 26.5 - 5.5 * t
            arm_secs.append({
                "cx": cx, "cy": cy, "nx": nx, "ny": ny,
                "hw": max(8.0, hw), "eave_z": ez, "crest_z": cz,
            })
        add_sculpted_shell_with_walls(
            bm, arm_secs, wall_inset=4.5, base_z=-1.0,
            mat_roof=m_sat, mat_glass=m_glass, mat_fascia=m_white, mat_conc=m_conc, uv_scale=0.016,
        )

        # 12 Boarding Jet Bridges per X-arm (6 on each side -> 48 satellite gates!)
        ang_l = math.atan2(ny, nx)
        ang_r = ang_l + math.pi
        for k in range(6):
            s = 92.0 + k * 31.0
            gx = scx + ux * s
            gy = scy + uy * s
            hw = 22.0
            add_jetbridge(bm, gx + nx * hw, gy + ny * hw, ang_l, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)
            add_jetbridge(bm, gx - nx * hw, gy - ny * hw, ang_r, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # =========================================================================
    # 2. 85 m SHENZHEN ATC CONTROL TOWER (X = -185, Y = +1065 — NW of T3 Nose!)
    # =========================================================================
    tx, ty = -185.0, 1065.0
    # Base podium
    add_box(bm, (tx, ty, 5.5), (46.0, 42.0, 11.0), mat_idx=m_white)
    add_box(bm, (tx, ty, 6.0), (48.0, 36.0, 5.5), mat_idx=m_glass)
    # Sleek tapered sculptural white tower shaft rising to Z = 69 m
    add_cylinder(bm, (tx, ty, 10.0), (tx, ty, 69.0), 8.0, 5.0, segs=16, mat_idx=m_white)
    # Vertical structural architectural ribs on shaft
    for r_ang in (0.0, math.pi * 0.5):
        add_box(bm, (tx, ty, 39.5), (13.6, 2.2, 56.0), mat_idx=m_white, rot_z=r_ang)
    # Equipment collar + panoramic outward-slanted blue glass cab (Z = 72 .. 80 m)
    add_cylinder(bm, (tx, ty, 68.0), (tx, ty, 72.2), 5.8, 11.5, segs=16, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 72.2), (tx, ty, 79.8), 11.2, 14.0, segs=16, mat_idx=m_glass)
    add_cylinder(bm, (tx, ty, 73.2), (tx, ty, 75.5), 10.2, 11.2, segs=12, mat_idx=m_warm)
    # Overhanging aerospace roof disc + ASR radome + aviation red beacon (Z = 88 m)
    add_cylinder(bm, (tx, ty, 79.8), (tx, ty, 82.4), 15.6, 12.2, segs=16, mat_idx=m_sat)
    add_cylinder(bm, (tx, ty, 82.4), (tx, ty, 85.8), 3.6, 2.2, segs=12, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 85.8), (tx, ty, 88.8), 0.35, 0.2, segs=8, mat_idx=m_dark)
    add_cylinder(bm, (tx, ty, 88.8), (tx, ty, 90.2), 0.9, 0.9, segs=8, mat_idx=m_red)

    # =========================================================================
    # 3. SHENZHEN AIRLINES / CSN MAINTENANCE HANGARS & CARGO COMPLEX (South-East & North-East)
    # =========================================================================
    for hx, hy, sx, sy, sz in [
        (335.0, -490.0, 140.0, 110.0, 26.0),
        (335.0, -640.0, 140.0, 110.0, 26.0),
        (-360.0, 1220.0, 118.0, 130.0, 24.0),
        (-360.0, 1400.0, 118.0, 130.0, 24.0),
    ]:
        add_box(bm, (hx, hy, sz * 0.5), (sx, sy, sz), mat_idx=m_white)
        add_box(bm, (hx, hy, sz + 1.4), (sx + 6.0, sy + 6.0, 2.8), mat_idx=m_hangar)
        door_x = hx - sx * 0.5 if hx > 0 else hx + sx * 0.5
        add_box(bm, (door_x, hy, sz * 0.42), (3.5, sy * 0.84, sz * 0.78), mat_idx=m_dark)

    return make_mesh_object("SZX_Satellite_Tower_Hangars", bm, mat_list, col)
