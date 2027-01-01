"""Articulated widebody & multi-level Airbus A380 glazed jet bridges for OMDB / DXB."""

import math
import bmesh
from geometry_utils import add_box, add_cylinder, make_mesh_object


def _add_single_bridge_arm(bm, rot_x, rot_y, dir_x, dir_y, arm_len, z_lvl, ang_offset, M):
    """Build one glazed telescoping jet bridge tunnel, docking hood, wheel bogie & column."""
    base_ang = math.atan2(dir_y, dir_x) + ang_offset
    ux, uy = math.cos(base_ang), math.sin(base_ang)
    # Main telescopic glazed corridor
    cx = rot_x + ux * (arm_len * 0.5)
    cy = rot_y + uy * (arm_len * 0.5)
    add_box(bm, (cx, cy, z_lvl), (arm_len, 3.6, 3.8), mat_idx=M["BridgeGlass"], rot_z=base_ang)
    add_box(bm, (cx, cy, z_lvl + 2.05), (arm_len + 0.6, 4.0, 0.55), mat_idx=M["SteelWhite"], rot_z=base_ang)
    add_box(bm, (cx, cy, z_lvl - 2.05), (arm_len + 0.6, 4.0, 0.55), mat_idx=M["SteelWhite"], rot_z=base_ang)

    # Aircraft-side docking cab & dark rubber bellows
    hx = rot_x + ux * (arm_len + 2.2)
    hy = rot_y + uy * (arm_len + 2.2)
    add_box(bm, (hx, hy, z_lvl), (4.2, 4.4, 4.2), mat_idx=M["SteelWhite"], rot_z=base_ang)
    bx = rot_x + ux * (arm_len + 4.6)
    by = rot_y + uy * (arm_len + 4.6)
    add_box(bm, (bx, by, z_lvl), (1.4, 4.6, 4.4), mat_idx=M["DarkRubber"], rot_z=base_ang)

    # Telescoping drive column & twin rubber bogie tires
    wx = rot_x + ux * (arm_len * 0.78)
    wy = rot_y + uy * (arm_len * 0.78)
    add_cylinder(bm, (wx, wy, 0.8), (wx, wy, z_lvl - 2.0), 0.52, 0.48, segs=6, mat_idx=M["SteelWhite"])
    add_box(bm, (wx, wy, 0.85), (2.4, 3.4, 1.5), mat_idx=M["DarkRubber"], rot_z=base_ang)


def build_dxb_jetbridges(mats, collection, gate_specs):
    """Build 84 articulated Dubai contact gates (including double-deck A380 multi-bridges!)."""
    mat_names = [
        "SteelWhite",    # 0
        "BridgeGlass",   # 1
        "DarkAluminum",  # 2
        "DarkRubber",    # 3
        "Concrete",      # 4
    ]
    mat_list = [mats[k] for k in mat_names]
    M = {k: i for i, k in enumerate(mat_names)}

    bm = bmesh.new()

    for (gx, gy, dx, dy, is_a380) in gate_specs:
        norm = math.hypot(dx, dy) or 1.0
        ux, uy = dx / norm, dy / norm
        ang = math.atan2(uy, ux)

        # Elevated glazed boarding lounge pier / fixed bridge stem jutting out from concourse facade
        stem_len = 17.0
        sx = gx + ux * (stem_len * 0.5)
        sy = gy + uy * (stem_len * 0.5)
        stem_h = 8.4 if is_a380 else 4.8
        stem_z = 8.8 if is_a380 else 6.8
        add_box(bm, (sx, sy, stem_z), (stem_len, 5.2, stem_h), mat_idx=M["BridgeGlass"], rot_z=ang)
        add_box(bm, (sx, sy, stem_z + stem_h * 0.5 + 0.35), (stem_len + 1.0, 5.8, 0.7), mat_idx=M["SteelWhite"], rot_z=ang)

        # Cylindrical boarding rotunda tower & concrete pedestal
        rx = gx + ux * (stem_len + 2.2)
        ry = gy + uy * (stem_len + 2.2)
        rot_top = 13.6 if is_a380 else 9.8
        add_cylinder(bm, (rx, ry, -1.2), (rx, ry, 4.6), 2.2, 2.0, segs=8, mat_idx=M["Concrete"])
        add_cylinder(bm, (rx, ry, 4.6), (rx, ry, rot_top), 3.6, 3.6, segs=10, mat_idx=M["BridgeGlass"])
        add_cylinder(bm, (rx, ry, rot_top), (rx, ry, rot_top + 0.9), 3.9, 3.9, segs=10, mat_idx=M["SteelWhite"])

        if is_a380:
            # Iconic DXB A380 Dual-Deck Multi-Bridge Gate:
            # 1) Upper-Deck First/Business direct boarding bridge (Z=9.4m, angled slightly right)
            _add_single_bridge_arm(bm, rx, ry, ux, uy, 28.0, 9.4, -0.22, M)
            # 2) Main-Deck Forward Economy bridge (Z=6.2m, straight-left)
            _add_single_bridge_arm(bm, rx, ry, ux, uy, 25.0, 6.2, +0.20, M)
        else:
            # Widebody Twin/Single articulated bridge
            _add_single_bridge_arm(bm, rx, ry, ux, uy, 26.0, 6.4, -0.14, M)
            _add_single_bridge_arm(bm, rx, ry, ux, uy, 22.0, 6.2, +0.26, M)

    obj = make_mesh_object("DXB_JetBridges", bm, mat_list, collection)
    return obj, len(gate_specs)
