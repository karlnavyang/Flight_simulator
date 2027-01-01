"""Build ~102 realistic Singapore Changi glass boarding jet bridges (including A380 twin bridges)
across Terminals 1, 2, 3, and 4."""

import math
import bmesh
from mathutils import Vector

from geometry_utils import add_box, add_cylinder, make_mesh_object


def _add_single_jetbridge(bm, root_xy, dir_xy, m_idx, is_a380_twin=False):
    mat_jb = m_idx["SIN_Jetbridge"]
    mat_glass = m_idx["SIN_CurtainGlass"]
    mat_dark = m_idx["SIN_DarkTrim"]
    mat_conc = m_idx["SIN_Concrete"]

    root = Vector((root_xy[0], root_xy[1], 0.0))
    d = Vector((dir_xy[0], dir_xy[1], 0.0)).normalized()
    ang = math.atan2(d.y, d.x)

    rot_p = root + d * 6.0
    add_cylinder(bm, (rot_p.x, rot_p.y, -1.0), (rot_p.x, rot_p.y, 9.0), 2.5, 2.5, segs=8, mat_idx=mat_jb)
    add_box(bm, (root.x + d.x * 3.0, root.y + d.y * 3.0, 7.0), (6.5, 3.8, 3.4), mat_idx=mat_jb, rot_z=ang)

    branches = [(0.15, 29.0, 5.4)]
    if is_a380_twin:
        branches.append((-0.24, 34.0, 7.2))

    for yaw_off, length, tip_z in branches:
        ca, sa = math.cos(yaw_off), math.sin(yaw_off)
        bd = Vector((d.x * ca - d.y * sa, d.x * sa + d.y * ca, 0.0))
        bang = math.atan2(bd.y, bd.x)
        mid = rot_p + bd * (length * 0.52)
        z_mid = 0.5 * (7.0 + tip_z)
        add_box(bm, (mid.x, mid.y, z_mid), (length, 3.0, 2.9), mat_idx=mat_jb, rot_z=bang)
        add_box(bm, (mid.x, mid.y, z_mid + 0.1), (length - 2.0, 3.12, 1.75), mat_idx=mat_glass, rot_z=bang)
        tip = rot_p + bd * length
        add_box(bm, (tip.x, tip.y, tip_z), (4.0, 3.8, 3.3), mat_idx=mat_dark, rot_z=bang)
        wp = rot_p + bd * (length - 4.5)
        add_cylinder(bm, (wp.x, wp.y, 0.0), (wp.x, wp.y, tip_z - 1.4), 0.44, 0.44, segs=6, mat_idx=mat_dark)
        add_box(bm, (wp.x, wp.y, 0.7), (1.8, 3.6, 1.4), mat_idx=mat_conc, rot_z=bang)


def _add_line_gates(bm, p0, p1, count, offset_side, side_sign, m_idx, twin_every=3):
    v0, v1 = Vector(p0), Vector(p1)
    delta = v1 - v0
    tang = delta.normalized()
    out = Vector((tang.y * side_sign, -tang.x * side_sign))
    for i in range(count):
        t = (i + 0.5) / count
        p = v0 + delta * t + out * offset_side
        _add_single_jetbridge(bm, (p.x, p.y), (out.x, out.y), m_idx, is_a380_twin=(twin_every > 0 and i % twin_every == 0))


def build_sin_jetbridges(mats, m_idx, collection):
    bm = bmesh.new()
    gates = 0

    # 1. Terminal 1 C & D Piers (West & East straight spines + angled NW & NE fingers)
    for side in (-1.0, 1.0):
        out_s = +1.0 if side > 0 else -1.0
        _add_line_gates(bm, (side * 190, 260), (side * 190, 480), 4, 24.0, out_s, m_idx, twin_every=2)
        _add_line_gates(bm, (side * 190, 280), (side * 190, 470), 3, 24.0, -out_s, m_idx, twin_every=3)
        _add_line_gates(bm, (side * 208, 522), (side * 316, 718), 4, 23.0, out_s, m_idx, twin_every=2)
        _add_line_gates(bm, (side * 208, 522), (side * 316, 718), 4, 23.0, -out_s, m_idx, twin_every=3)
        gates += 15

    # 2. Terminal 3 (West Airside Spine + NW/SW Angled Fingers + South Hook!)
    _add_line_gates(bm, (-188, -240), (-188, 95), 6, 24.0, -1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (-188, -1300), (-188, -825), 8, 24.0, -1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (-218, -286), (-352, -374), 3, 22.0, +1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (-218, -286), (-352, -374), 3, 22.0, -1.0, m_idx, twin_every=0)
    _add_line_gates(bm, (-218, -780), (-352, -718), 3, 22.0, +1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (-218, -780), (-352, -718), 3, 22.0, -1.0, m_idx, twin_every=0)
    _add_line_gates(bm, (-208, -1342), (-305, -1435), 3, 22.0, -1.0, m_idx, twin_every=2)
    gates += 29

    # 3. Terminal 2 (East Airside Spine + Iconic E-Pier NE & F-Pier SE Fingers!)
    _add_line_gates(bm, (192, -365), (192, 95), 7, 24.0, +1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (192, -1415), (192, -725), 9, 24.0, +1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (415, -365), (582, -98), 6, 22.0, -1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (415, -365), (582, -98), 5, 22.0, +1.0, m_idx, twin_every=3)
    _add_line_gates(bm, (415, -725), (585, -992), 6, 22.0, +1.0, m_idx, twin_every=2)
    _add_line_gates(bm, (415, -725), (585, -992), 5, 22.0, -1.0, m_idx, twin_every=3)
    gates += 38

    # 4. Terminal 4 (West-facing linear contact gates!)
    _add_line_gates(bm, (242, -2625), (242, -2165), 10, 4.0, -1.0, m_idx, twin_every=3)
    gates += 10

    obj = make_mesh_object("WSSS_JetBridges", bm, mats, collection)
    return obj, gates
