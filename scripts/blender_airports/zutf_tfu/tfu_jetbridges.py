"""Build ~88 curved-aligned glass-and-silver boarding jet bridges (including A380/widebody twin bridges)
along all 6 graceful curved wings of Chengdu Tianfu Terminals T1 & T2."""

import math
import bmesh
from mathutils import Vector

from geometry_utils import eval_catmull_rom, add_box, add_cylinder, make_mesh_object
from tfu_sunbird_terminals import get_sunbird_spine_ctrl, get_sunbird_outer_wing_ctrl


def _add_single_jetbridge(bm, root_xy, dir_xy, m_idx, is_twin=False):
    mat_jb = m_idx["TFU_Jetbridge"]
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_dark = m_idx["TFU_DarkTrim"]
    mat_conc = m_idx["TFU_Concrete"]

    root = Vector((root_xy[0], root_xy[1], 0.0))
    d = Vector((dir_xy[0], dir_xy[1], 0.0)).normalized()
    ang = math.atan2(d.y, d.x)

    rot_p = root + d * 6.0
    add_cylinder(bm, (rot_p.x, rot_p.y, -1.0), (rot_p.x, rot_p.y, 9.0), 2.5, 2.5, segs=8, mat_idx=mat_jb)
    add_box(bm, (root.x + d.x * 3.0, root.y + d.y * 3.0, 7.0), (6.5, 3.8, 3.4), mat_idx=mat_jb, rot_z=ang)

    branches = [(0.15, 29.0, 5.4)]
    if is_twin:
        branches.append((-0.24, 33.5, 7.2))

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


def _add_bridges_along_spline(bm, sampled, i_start, i_end, count, side_sign, m_idx, twin_every=3):
    """Place `count` boarding bridges evenly along sampled spline indices [i_start..i_end]."""
    n = len(sampled)
    for k in range(count):
        f_idx = i_start + (i_end - i_start) * ((k + 0.5) / count)
        i0 = max(1, min(n - 2, int(f_idx)))
        frac = f_idx - int(f_idx)
        x = sampled[i0][0] * (1.0 - frac) + sampled[i0 + 1][0] * frac
        y = sampled[i0][1] * (1.0 - frac) + sampled[i0 + 1][1] * frac
        w = sampled[i0][2] * (1.0 - frac) + sampled[i0 + 1][2] * frac
        tang = Vector((sampled[i0 + 1][0] - sampled[i0 - 1][0], sampled[i0 + 1][1] - sampled[i0 - 1][1], 0.0)).normalized()
        out = Vector((tang.y * side_sign, -tang.x * side_sign, 0.0))
        root = Vector((x, y, 0.0)) + out * (w * 0.5 + 1.0)
        _add_single_jetbridge(bm, (root.x, root.y), (out.x, out.y), m_idx, is_twin=(twin_every > 0 and k % twin_every == 0))


def build_tfu_jetbridges(mats, m_idx, collection):
    bm = bmesh.new()
    total = 0

    for side in (-1.0, 1.0):
        spine = eval_catmull_rom(get_sunbird_spine_ctrl(side), 36)
        outer = eval_catmull_rom(get_sunbird_outer_wing_ctrl(side), 20)

        # Note: spine travels from South -> North!
        # Right-hand perpendicular (+1) points EAST; (-1) points WEST!
        airside_out = +1.0 if side > 0 else -1.0
        inner_court = -airside_out

        # 1. South Wing (indices 1..9): gates on BOTH airside outer face AND inner hand-in-hand apron!
        _add_bridges_along_spline(bm, spine, 1, 9, 6, airside_out, m_idx, twin_every=2)
        _add_bridges_along_spline(bm, spine, 1, 7, 5, inner_court, m_idx, twin_every=3)
        total += 11

        # 2. North Curved Wing (indices 26..34): gates on BOTH outer & north-inner concourse faces!
        _add_bridges_along_spline(bm, spine, 26, 34, 7, airside_out, m_idx, twin_every=2)
        _add_bridges_along_spline(bm, spine, 27, 34, 5, inner_court, m_idx, twin_every=3)
        total += 12

        # 3. Outer Middle Wing (indices 5..18): gates on BOTH North & South faces!
        _add_bridges_along_spline(bm, outer, 5, 18, 7, +1.0, m_idx, twin_every=2)
        _add_bridges_along_spline(bm, outer, 5, 18, 7, -1.0, m_idx, twin_every=2)
        total += 14

        # 4. Main Hall Airside Apron gates (indices 12..24, split cleanly around Outer Wing root!)
        _add_bridges_along_spline(bm, spine, 10, 14, 3, airside_out, m_idx, twin_every=2)
        _add_bridges_along_spline(bm, spine, 21, 25, 3, airside_out, m_idx, twin_every=2)
        total += 6

    obj = make_mesh_object("ZUTF_JetBridges", bm, mats, collection)
    return obj, total
