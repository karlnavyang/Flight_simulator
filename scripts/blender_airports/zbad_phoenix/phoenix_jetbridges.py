"""Realistic 3D Passenger Boarding Piers, Articulated Telescoping Glass Jet Bridges,
and Apron High-Mast Floodlight Towers for Beijing Daxing International Airport (ZBAD).

Places ~79 contact gates precisely along the curved curtain-wall normals of all 5
radiating passenger piers (A/NE, B/SE, C/South International, D/SW, E/NW) and the
4 scalloped airside bays, including dual widebody gates on International Pier C & Pier B!
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    ensure_collection,
    make_mesh_object,
    add_box,
    add_cylinder,
)


def _jb_mat_list(mats):
    return [
        mats["SteelWhite"],    # 0 - fixed pier spur & telescoping tunnel roof/floor
        mats["BridgeGlass"],   # 1 - tinted passenger glass bridge side walls
        mats["DarkAluminum"],  # 2 - structural legs, brackets, floodlight masts
        mats["DarkRubber"],    # 3 - aircraft docking accordion hood & rubber wheels
        mats["BronzeTrim"],    # 4 - subtle ZBAD champagne-bronze gate accent stripe
        mats["WarmLight"],     # 5 - apron high-mast LED floodlights
    ]


def _add_single_jetbridge_gate(
    bm,
    wall_xy,
    out_dir_xy,
    spur_len=14.5,
    bridge_len=23.0,
    bridge_yaw_deg=15.0,
    dual_widebody=False,
):
    wx, wy = wall_xy
    od = Vector((out_dir_xy[0], out_dir_xy[1], 0.0)).normalized()
    base_ang = math.atan2(od.y, od.x)
    z_floor = 5.4

    # 1. Fixed Glazed Pier Spur anchored into curved terminal curtain wall
    spur_mid = Vector((wx, wy, z_floor)) + od * (spur_len * 0.5 - 2.0)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor), (spur_len + 4.0, 4.2, 3.3), mat_idx=1, rot_z=base_ang)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor + 1.8), (spur_len + 4.4, 4.6, 0.42), mat_idx=0, rot_z=base_ang)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor - 1.7), (spur_len + 4.2, 4.4, 0.42), mat_idx=0, rot_z=base_ang)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor + 1.48), (spur_len + 4.5, 4.7, 0.25), mat_idx=4, rot_z=base_ang)

    # Support column under spur
    col_p = Vector((wx, wy, 0.0)) + od * (spur_len * 0.55)
    add_cylinder(bm, (col_p.x, col_p.y, -0.8), (col_p.x, col_p.y, z_floor - 1.7), 0.45, 0.42, segs=6, mat_idx=0)

    # 2. Cylindrical Rotunda
    rot_pos = Vector((wx, wy, 0.0)) + od * spur_len
    add_cylinder(bm, (rot_pos.x, rot_pos.y, -0.8), (rot_pos.x, rot_pos.y, z_floor + 2.2), 2.65, 2.65, segs=8, mat_idx=0)
    add_cylinder(bm, (rot_pos.x, rot_pos.y, z_floor - 1.0), (rot_pos.x, rot_pos.y, z_floor + 1.3), 2.75, 2.75, segs=8, mat_idx=1)

    # 3. Telescoping Glass Jet Bridge Arm(s)
    arms = [(0.0, bridge_yaw_deg, bridge_len)]
    if dual_widebody:
        arms = [
            (-2.4, bridge_yaw_deg - 9.0, bridge_len * 0.90),
            (2.4, bridge_yaw_deg + 13.0, bridge_len * 1.14),
        ]

    perp = Vector((-od.y, od.x, 0.0))
    for lat_off, yaw_deg, b_len in arms:
        ang = base_ang + math.radians(yaw_deg)
        b_dir = Vector((math.cos(ang), math.sin(ang), 0.0))
        start = rot_pos + perp * lat_off

        seg1_l = b_len * 0.54
        p1 = start + b_dir * (seg1_l * 0.5 + 1.8)
        add_box(bm, (p1.x, p1.y, z_floor - 0.15), (seg1_l, 2.55, 2.65), mat_idx=1, rot_z=ang)
        add_box(bm, (p1.x, p1.y, z_floor + 1.28), (seg1_l + 0.3, 2.8, 0.30), mat_idx=0, rot_z=ang)
        add_box(bm, (p1.x, p1.y, z_floor - 1.50), (seg1_l + 0.2, 2.7, 0.30), mat_idx=0, rot_z=ang)

        seg2_l = b_len * 0.50
        p2 = start + b_dir * (seg1_l + seg2_l * 0.5 + 1.2)
        add_box(bm, (p2.x, p2.y, z_floor - 0.35), (seg2_l, 2.28, 2.48), mat_idx=1, rot_z=ang)
        add_box(bm, (p2.x, p2.y, z_floor + 0.98), (seg2_l + 0.2, 2.48, 0.26), mat_idx=0, rot_z=ang)

        # Hydraulic lift column & twin rubber wheels resting on concrete apron
        bogie_p = start + b_dir * (b_len - 2.2)
        add_cylinder(bm, (bogie_p.x, bogie_p.y, 0.50), (bogie_p.x, bogie_p.y, z_floor - 1.4), 0.30, 0.28, segs=6, mat_idx=2)
        b_perp = Vector((-b_dir.y, b_dir.x, 0.0))
        add_box(bm, (bogie_p.x, bogie_p.y, 0.60), (0.48, 2.45, 0.42), mat_idx=2, rot_z=ang)
        for ws in (-1.08, 1.08):
            wp = bogie_p + b_perp * ws
            add_box(bm, (wp.x, wp.y, 0.52), (1.10, 0.40, 1.05), mat_idx=3, rot_z=ang)

        # Docking cab & black rubber accordion hood
        cab_p = start + b_dir * (b_len + 1.5)
        add_box(bm, (cab_p.x, cab_p.y, z_floor - 0.40), (3.2, 3.05, 2.85), mat_idx=0, rot_z=ang)
        hood_p = start + b_dir * (b_len + 3.4)
        add_box(bm, (hood_p.x, hood_p.y, z_floor - 0.40), (1.05, 3.20, 2.95), mat_idx=3, rot_z=ang)


def _add_apron_floodlight(bm, x, y, height_m=22.0, aim_dir_xy=(1.0, 0.0)):
    ad = Vector((aim_dir_xy[0], aim_dir_xy[1], 0.0)).normalized()
    ang = math.atan2(ad.y, ad.x)
    add_cylinder(bm, (x, y, -0.6), (x, y, height_m), 0.36, 0.16, segs=6, mat_idx=2)
    add_box(bm, (x, y, height_m + 0.3), (1.1, 3.6, 0.52), mat_idx=2, rot_z=ang)
    add_box(bm, (x + ad.x * 0.52, y + ad.y * 0.52, height_m + 0.2), (0.34, 3.2, 0.62), mat_idx=5, rot_z=ang)


def build_zbad_jetbridges(mats, root_col, wall_info):
    """Walk the exact airside curtain-wall perimeter of all 5 passenger piers (A, B, C, D, E)
    and place evenly spaced (~54m pitch) contact gates & apron floodlights!
    """
    col = ensure_collection("ZBAD_JetBridges_And_Lighting", root_col)
    bm = bmesh.new()

    wall_xy = wall_info["wall_xy"]
    wall_normals = wall_info["wall_normals"]
    M = len(wall_xy)

    # Walk perimeter and place gates at ~54m arc-length spacing along airside segments only
    last_gate_pos = None
    gate_count = 0
    for im in range(M):
        wx, wy, ak, sp, is_dep = wall_xy[im]
        # Skip North Landside collar (ak == 0), both North departure curb bays (is_dep > 0.08),
        # and the extreme rounded garden tips (|sp| < 0.14) where Chinese gardens sit!
        if ak == 0 or is_dep > 0.08:
            last_gate_pos = None
            continue
        if abs(sp) < 0.13:
            last_gate_pos = None
            continue

        # Also skip very deep acute valley corners where adjacent gates would overlap
        r_pt = math.hypot(wx, wy)
        if r_pt < 192.0:
            continue

        p = Vector((wx, wy, 0.0))
        if last_gate_pos is not None and (p - last_gate_pos).length < 38.0:
            continue

        nx, ny = wall_normals[im]
        # International Pier C (ak == 3) and Pier B (ak == 2) get widebody dual jet bridges!
        dual = (ak == 3 and r_pt > 270.0) or (ak == 2 and (gate_count % 3 == 0) and r_pt > 320.0)
        yaw = 14.0 if sp > 0 else -14.0

        _add_single_jetbridge_gate(
            bm,
            (wx, wy),
            (nx, ny),
            spur_len=14.0,
            bridge_len=23.5 if dual else 21.5,
            bridge_yaw_deg=yaw,
            dual_widebody=dual,
        )
        if gate_count % 2 == 0:
            _add_apron_floodlight(bm, wx + nx * 6.0, wy + ny * 6.0, 21.5, (nx, ny))

        last_gate_pos = p
        gate_count += 1

    obj = make_mesh_object("ZBAD_Phoenix_JetBridges", bm, _jb_mat_list(mats), col)
    obj["gateCount"] = gate_count
    return obj, gate_count
