"""Realistic 3D Passenger Boarding Piers, Glass-Walled Telescoping Jet Bridges,
and Apron High-Mast Floodlight Towers for Beijing Capital Airport Terminal 3.

Places ~70 realistic contact gates along T3C, T3D, and T3E (including widebody
dual-bridge international gates at T3E!), aligned directly to the exact curtain
wall perimeters measured from satellite imagery.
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
        mats["SteelWhite"],    # 0 - fixed pier body & telescoping tunnel roof/floor
        mats["BridgeGlass"],   # 1 - tinted passenger glass bridge side walls
        mats["DarkAluminum"],  # 2 - mullions, structural brackets, mast poles
        mats["DarkRubber"],    # 3 - aircraft docking accordion hood & rubber wheels
        mats["Concrete"],      # 4 - rotunda base plinth
        mats["WarmLight"],     # 5 - apron high-mast floodlights
        mats["ImperialRed"],   # 6 - subtle T3 red gate accent stripe
    ]


def _add_single_jetbridge_gate(
    bm,
    wall_xy,
    out_dir_xy,
    spur_len=15.0,
    bridge_len=24.0,
    bridge_yaw_deg=18.0,
    dual_widebody=False,
):
    """Build one complete realistic contact gate:
      1. Fixed elevated glazed pier spur attached into terminal wall (Z = 4.2..7.8m)
      2. Cylindrical rotunda pier (Z = 0..8.1m)
      3. Articulated glass-walled telescoping jet bridge + hydraulic drive leg + wheel bogie + docking hood
      4. Optional second parallel bridge arm for international widebody gates (A380/B747/B777)!
    """
    wx, wy = wall_xy
    od = Vector((out_dir_xy[0], out_dir_xy[1], 0.0)).normalized()
    base_ang = math.atan2(od.y, od.x)
    # Note: add_box has local +X along rot_z=0, so rot_z = base_ang aligns local +X with od!
    z_floor = 5.4

    # 1. Fixed Glazed Pier Spur projecting out from curtain wall
    spur_mid = Vector((wx, wy, z_floor)) + od * (spur_len * 0.5 - 1.5)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor), (spur_len + 3.0, 4.4, 3.4), mat_idx=1, rot_z=base_ang)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor + 1.85), (spur_len + 3.4, 4.8, 0.45), mat_idx=0, rot_z=base_ang)
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor - 1.75), (spur_len + 3.2, 4.6, 0.45), mat_idx=0, rot_z=base_ang)
    # Red T3 accent trim band along upper fixed pier fascia
    add_box(bm, (spur_mid.x, spur_mid.y, z_floor + 1.5), (spur_len + 3.5, 4.9, 0.28), mat_idx=6, rot_z=base_ang)
    # Support steel column under mid-spur
    col_p = Vector((wx, wy, 0.0)) + od * (spur_len * 0.55)
    add_cylinder(bm, (col_p.x, col_p.y, -0.5), (col_p.x, col_p.y, z_floor - 1.7), 0.48, 0.45, segs=6, mat_idx=0)

    # 2. Cylindrical Boarding Rotunda
    rot_pos = Vector((wx, wy, 0.0)) + od * spur_len
    add_cylinder(bm, (rot_pos.x, rot_pos.y, -0.5), (rot_pos.x, rot_pos.y, z_floor + 2.3), 2.75, 2.75, segs=10, mat_idx=0)
    add_cylinder(bm, (rot_pos.x, rot_pos.y, z_floor - 1.1), (rot_pos.x, rot_pos.y, z_floor + 1.4), 2.85, 2.85, segs=10, mat_idx=1)

    # 3. Telescoping Glass Jet Bridge Arm(s)
    arms = [(0.0, bridge_yaw_deg, bridge_len)]
    if dual_widebody:
        arms = [
            (-2.6, bridge_yaw_deg - 10.0, bridge_len * 0.92),
            (2.6, bridge_yaw_deg + 14.0, bridge_len * 1.15),
        ]

    perp = Vector((-od.y, od.x, 0.0))
    for lat_off, yaw_deg, b_len in arms:
        ang = base_ang + math.radians(yaw_deg)
        b_dir = Vector((math.cos(ang), math.sin(ang), 0.0))
        start = rot_pos + perp * lat_off
        # Outer telescoping tunnel segment (half 1: wider)
        seg1_l = b_len * 0.55
        p1 = start + b_dir * (seg1_l * 0.5 + 1.8)
        add_box(bm, (p1.x, p1.y, z_floor - 0.15), (seg1_l, 2.65, 2.75), mat_idx=1, rot_z=ang)
        add_box(bm, (p1.x, p1.y, z_floor + 1.32), (seg1_l + 0.3, 2.9, 0.32), mat_idx=0, rot_z=ang)
        add_box(bm, (p1.x, p1.y, z_floor - 1.55), (seg1_l + 0.2, 2.8, 0.32), mat_idx=0, rot_z=ang)

        # Inner telescoping tunnel segment (half 2: slightly narrower, sloping gently toward aircraft door)
        seg2_l = b_len * 0.50
        p2 = start + b_dir * (seg1_l + seg2_l * 0.5 + 1.2)
        add_box(bm, (p2.x, p2.y, z_floor - 0.35), (seg2_l, 2.35, 2.55), mat_idx=1, rot_z=ang)
        add_box(bm, (p2.x, p2.y, z_floor + 1.02), (seg2_l + 0.2, 2.55, 0.28), mat_idx=0, rot_z=ang)

        # Hydraulic Vertical Lift Column & Twin Rubber Wheel Bogie resting on Apron (Z=0)
        bogie_p = start + b_dir * (b_len - 2.2)
        add_cylinder(bm, (bogie_p.x, bogie_p.y, 0.55), (bogie_p.x, bogie_p.y, z_floor - 1.4), 0.32, 0.30, segs=6, mat_idx=2)
        # Axle crossbar + twin rubber tires
        b_perp = Vector((-b_dir.y, b_dir.x, 0.0))
        add_box(bm, (bogie_p.x, bogie_p.y, 0.65), (0.5, 2.6, 0.45), mat_idx=2, rot_z=ang)
        for ws in (-1.15, 1.15):
            wp = bogie_p + b_perp * ws
            add_box(bm, (wp.x, wp.y, 0.55), (1.15, 0.42, 1.1), mat_idx=3, rot_z=ang)

        # Rotating Aircraft Docking Cab & Black Accordion Rubber Canopy
        cab_p = start + b_dir * (b_len + 1.6)
        add_box(bm, (cab_p.x, cab_p.y, z_floor - 0.42), (3.4, 3.2, 2.95), mat_idx=0, rot_z=ang)
        hood_p = start + b_dir * (b_len + 3.6)
        add_box(bm, (hood_p.x, hood_p.y, z_floor - 0.42), (1.1, 3.35, 3.05), mat_idx=3, rot_z=ang)


def _add_apron_floodlight(bm, x, y, height_m=22.0, aim_dir_xy=(1.0, 0.0)):
    """Tall tapered apron floodlight mast with twin warm LED floodlight luminaires."""
    ad = Vector((aim_dir_xy[0], aim_dir_xy[1], 0.0)).normalized()
    ang = math.atan2(ad.y, ad.x)
    add_cylinder(bm, (x, y, -0.5), (x, y, height_m), 0.38, 0.16, segs=6, mat_idx=2)
    add_box(bm, (x, y, height_m + 0.3), (1.2, 3.8, 0.55), mat_idx=2, rot_z=ang)
    add_box(bm, (x + ad.x * 0.55, y + ad.y * 0.55, height_m + 0.2), (0.35, 3.4, 0.65), mat_idx=5, rot_z=ang)


def build_jetbridges_and_apron_props(mats, root_col, t3c_info=None, t3e_info=None):
    col = ensure_collection("T3_JetBridges_And_Lighting", root_col)
    bm = bmesh.new()

    wall_x = 49.5  # Exact base curtain wall X on straight spines

    # 1. T3C Straight Spine Contact Gates (Y = -620 .. -1030, 8 per side = 16 gates)
    for side in (-1.0, 1.0):
        for i in range(8):
            y = -635.0 - i * 54.0
            _add_single_jetbridge_gate(
                bm,
                (side * wall_x, y),
                (side, 0.0),
                spur_len=14.0,
                bridge_len=23.0,
                bridge_yaw_deg=16.0 * side,
                dual_widebody=(i in (1, 5)),
            )
            if i % 2 == 0:
                _add_apron_floodlight(bm, side * (wall_x + 4.0), y - 27.0, 21.0, (side, 0.0))

    # 2. T3C Flared Curved Wings Airside Gates (sampled smoothly along T3C outer wall curve!)
    if t3c_info and "outer_walls" in t3c_info:
        for side in (-1.0, 1.0):
            pts = t3c_info["outer_walls"][side]
            # Place 5 gates evenly along the sweeping concave flare (indices 5..23)
            for idx in (6, 11, 16, 21, 25):
                if idx + 1 >= len(pts):
                    continue
                p = Vector(pts[idx])
                p_next = Vector(pts[min(len(pts) - 1, idx + 1)])
                p_prev = Vector(pts[max(0, idx - 1)])
                tang = (p_next - p_prev)
                tang.z = 0.0
                tang.normalize()
                # Outward normal points away from building center (toward airside +Y and ±X)
                n1 = Vector((tang.y, -tang.x, 0.0))
                n2 = Vector((-tang.y, tang.x, 0.0))
                out_n = n1 if (n1.x * side + n1.y * 0.6) > (n2.x * side + n2.y * 0.6) else n2
                _add_single_jetbridge_gate(
                    bm,
                    (p.x, p.y),
                    (out_n.x, out_n.y),
                    spur_len=14.0,
                    bridge_len=24.0,
                    bridge_yaw_deg=14.0 * side,
                    dual_widebody=(idx in (11, 21)),
                )

    # 3. T3D Central Satellite Contact Gates (Y = -215 .. +85, 6 per side = 12 gates)
    for side in (-1.0, 1.0):
        for i in range(6):
            y = -215.0 + i * 60.0
            _add_single_jetbridge_gate(
                bm,
                (side * wall_x, y),
                (side, 0.0),
                spur_len=14.0,
                bridge_len=24.0,
                bridge_yaw_deg=-15.0 * side,
                dual_widebody=(i in (1, 4)),
            )
            if i % 2 == 0:
                _add_apron_floodlight(bm, side * (wall_x + 4.0), y + 30.0, 21.0, (side, 0.0))

    # 4. T3E Straight Spine International Contact Gates (Y = +495 .. +915, 8 per side = 16 gates, mostly widebody!)
    for side in (-1.0, 1.0):
        for i in range(8):
            y = 495.0 + i * 58.0
            _add_single_jetbridge_gate(
                bm,
                (side * wall_x, y),
                (side, 0.0),
                spur_len=15.0,
                bridge_len=25.0,
                bridge_yaw_deg=-18.0 * side,
                dual_widebody=(i % 2 == 0),
            )
            if i % 2 == 1:
                _add_apron_floodlight(bm, side * (wall_x + 4.0), y - 28.0, 22.0, (side, 0.0))

    # 5. T3E Y-Wings International Widebody Gates (BOTH South airside flare & North concave flank!)
    if t3e_info:
        for side in (-1.0, 1.0):
            # South concave flare of Y-wings
            pts_o = t3e_info["outer_walls"][side]
            for idx in (6, 11, 16, 21, 25):
                if idx + 1 >= len(pts_o):
                    continue
                p = Vector(pts_o[idx])
                p_next = Vector(pts_o[min(len(pts_o) - 1, idx + 1)])
                p_prev = Vector(pts_o[max(0, idx - 1)])
                tang = (p_next - p_prev)
                tang.z = 0.0
                tang.normalize()
                n1 = Vector((tang.y, -tang.x, 0.0))
                n2 = Vector((-tang.y, tang.x, 0.0))
                out_n = n1 if (n1.x * side - n1.y * 0.6) > (n2.x * side - n2.y * 0.6) else n2
                _add_single_jetbridge_gate(
                    bm,
                    (p.x, p.y),
                    (out_n.x, out_n.y),
                    spur_len=15.0,
                    bridge_len=25.0,
                    bridge_yaw_deg=-14.0 * side,
                    dual_widebody=True,
                )

            # North concave flank of Y-wings (facing North apron — widebody A380/B747/B777 gates!)
            pts_i = t3e_info["inner_walls"][side]
            if len(pts_i) >= 8:
                for frac in (0.28, 0.52, 0.76, 0.92):
                    idx = min(len(pts_i) - 2, max(1, int(round(frac * (len(pts_i) - 1)))))
                    p = Vector(pts_i[idx])
                    p_next = Vector(pts_i[min(len(pts_i) - 1, idx + 1)])
                    p_prev = Vector(pts_i[max(0, idx - 1)])
                    tang = (p_next - p_prev)
                    tang.z = 0.0
                    tang.normalize()
                    n1 = Vector((tang.y, -tang.x, 0.0))
                    n2 = Vector((-tang.y, tang.x, 0.0))
                    # North flank outward normal has positive Y!
                    out_n = n1 if n1.y > n2.y else n2
                    _add_single_jetbridge_gate(
                        bm,
                        (p.x, p.y),
                        (out_n.x, out_n.y),
                        spur_len=14.0,
                        bridge_len=25.0,
                        bridge_yaw_deg=12.0 * side,
                        dual_widebody=True,
                    )

    obj = make_mesh_object("ZBAA_T3_JetBridges", bm, _jb_mat_list(mats), col)
    return obj
