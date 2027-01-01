"""Build ~106 realistic glass-walled HKIA passenger boarding jet bridges (including A380 twin bridges)
across Terminal 1, North Satellite Concourse, Midfield Concourse, and 3RS T2 Concourse."""

import math
import bmesh
from mathutils import Vector

from geometry_utils import cal, add_box, add_cylinder, make_mesh_object


def _add_single_jetbridge(bm, root_xy, dir_xy, m_idx, is_a380_twin=False):
    """Place a realistic telescoping HKIA glass-and-silver boarding bridge extending from root_xy along dir_xy."""
    mat_jb = m_idx["HKG_Jetbridge"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_dark = m_idx["HKG_DarkTrim"]
    mat_conc = m_idx["HKG_Concrete"]

    root = Vector((root_xy[0], root_xy[1], 0.0))
    d = Vector((dir_xy[0], dir_xy[1], 0.0)).normalized()
    perp = Vector((-d.y, d.x, 0.0))
    ang = math.atan2(d.y, d.x)

    # Fixed terminal rotunda node & support column
    rot_p = root + d * 6.0
    add_cylinder(bm, (rot_p.x, rot_p.y, -1.0), (rot_p.x, rot_p.y, 9.2), 2.6, 2.6, segs=8, mat_idx=mat_jb)
    add_box(bm, (root.x + d.x * 3.0, root.y + d.y * 3.0, 7.2), (6.5, 3.8, 3.4), mat_idx=mat_jb, rot_z=ang)

    # Primary telescoping glazed bridge tunnel (angled slightly toward aircraft nose door)
    branches = [(0.16, 30.0, 5.4)]
    if is_a380_twin:
        branches.append((-0.24, 34.0, 7.2))  # Upper-deck / second widebody bridge!

    for yaw_off, length, tip_z in branches:
        ca, sa = math.cos(yaw_off), math.sin(yaw_off)
        bd = Vector((d.x * ca - d.y * sa, d.x * sa + d.y * ca, 0.0))
        bang = math.atan2(bd.y, bd.x)
        mid = rot_p + bd * (length * 0.52)
        z_mid = 0.5 * (7.2 + tip_z)
        # Main silver roof/floor shell + glass side panels
        add_box(bm, (mid.x, mid.y, z_mid), (length, 3.1, 3.0), mat_idx=mat_jb, rot_z=bang)
        add_box(bm, (mid.x, mid.y, z_mid + 0.1), (length - 2.0, 3.22, 1.8), mat_idx=mat_glass, rot_z=bang)
        # Boarding cab & docking canopy
        tip = rot_p + bd * length
        add_box(bm, (tip.x, tip.y, tip_z), (4.2, 4.0, 3.4), mat_idx=mat_dark, rot_z=bang)
        # Twin drive-wheel bogie strut down to apron
        wheel_p = rot_p + bd * (length - 4.5)
        add_cylinder(bm, (wheel_p.x, wheel_p.y, 0.0), (wheel_p.x, wheel_p.y, tip_z - 1.4), 0.45, 0.45, segs=6, mat_idx=mat_dark)
        add_box(bm, (wheel_p.x, wheel_p.y, 0.7), (1.8, 3.8, 1.4), mat_idx=mat_conc, rot_z=bang)


def _add_line_gates(bm, p0_img, p1_img, count, offset_side, side_sign, m_idx, a380_every=3):
    """Distribute `count` gates evenly along a pier segment from p0_img to p1_img."""
    v0 = Vector(cal(*p0_img))
    v1 = Vector(cal(*p1_img))
    delta = v1 - v0
    tang = delta.normalized()
    # Right-hand perpendicular in XY: (tang.y, -tang.x)
    out = Vector((tang.y * side_sign, -tang.x * side_sign))
    for i in range(count):
        t = (i + 0.5) / count
        p = v0 + delta * t + out * offset_side
        _add_single_jetbridge(bm, (p.x, p.y), (out.x, out.y), m_idx, is_a380_twin=(a380_every > 0 and i % a380_every == 0))


def build_hkg_jetbridges(mats, m_idx, collection):
    """Build all contact boarding bridges for T1, NSC, Midfield Concourse & 3RS T2 Concourse."""
    bm = bmesh.new()
    gate_count = 0

    # 1. T1 Central Concourse (North & South sides, 8 gates each — skipping Sky Bridge zone X=1030..1080 on North)
    _add_line_gates(bm, (585, -172), (1000, -172), 7, 29.0, -1, m_idx, a380_every=2)
    gate_count += 7
    _add_line_gates(bm, (585, -172), (1140, -172), 9, 29.0, +1, m_idx, a380_every=3)
    gate_count += 9

    # 2. T1 East-North Pier & East-South Pier (West & East faces)
    _add_line_gates(bm, (1300, 32), (1300, 168), 3, 25.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (1300, 32), (1300, 168), 3, 25.0, +1, m_idx, a380_every=0)
    _add_line_gates(bm, (1300, -370), (1300, -508), 3, 25.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (1300, -370), (1300, -508), 3, 25.0, +1, m_idx, a380_every=0)
    gate_count += 12

    # 3. T1 Northwest Y-Wing (NE & SW sides, 7 gates each!)
    _add_line_gates(bm, (465, -112), (195, 164), 7, 24.0, +1, m_idx, a380_every=2)
    _add_line_gates(bm, (455, -102), (205, 152), 6, 24.0, -1, m_idx, a380_every=3)
    gate_count += 13

    # 4. T1 Southwest Y-Wing (NW & SE sides, 7 gates each!)
    _add_line_gates(bm, (465, -230), (205, -492), 7, 24.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (455, -240), (215, -482), 6, 24.0, +1, m_idx, a380_every=3)
    gate_count += 13

    # 5. North Satellite Concourse (NSC — West & East sides, 5 gates each)
    _add_line_gates(bm, (956, 152), (956, 262), 4, 34.0, -1, m_idx, a380_every=0)
    _add_line_gates(bm, (956, 152), (956, 262), 4, 34.0, +1, m_idx, a380_every=0)
    gate_count += 8

    # 6. Midfield Concourse (MFC — 10 gates West, 10 gates East, split around central hub Y=-255..-155!)
    _add_line_gates(bm, (-510, -520), (-510, -270), 5, 28.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (-510, -520), (-510, -270), 5, 28.0, +1, m_idx, a380_every=2)
    _add_line_gates(bm, (-510, -140), (-510, 162), 5, 28.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (-510, -140), (-510, 162), 5, 28.0, +1, m_idx, a380_every=2)
    gate_count += 20

    # 7. 3RS New T2 Concourse (North Reclaimed Island — 22 gates!)
    _add_line_gates(bm, (-255, 1395), (65, 1395), 5, 26.0, -1, m_idx, a380_every=2)
    _add_line_gates(bm, (-255, 1395), (65, 1395), 5, 26.0, +1, m_idx, a380_every=2)
    _add_line_gates(bm, (130, 1435), (330, 1690), 6, 22.0, -1, m_idx, a380_every=3)
    _add_line_gates(bm, (130, 1355), (315, 1115), 6, 22.0, +1, m_idx, a380_every=3)
    gate_count += 22

    obj = make_mesh_object("HKG_JetBridges", bm, mats, collection)
    return obj, gate_count
