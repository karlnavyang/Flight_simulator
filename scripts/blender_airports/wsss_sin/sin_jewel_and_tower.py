"""Build Singapore Changi's world-famous Jewel Changi (星耀樟宜) toroidal diagrid glass dome &
40m Rain Vortex indoor waterfall, the iconic 78m Changi Twin-Saucer ATC Control Tower,
Changi Skytrain elevated viaducts, and tropical rain-tree-lined Airport Boulevard.
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
    add_rain_tree,
    make_mesh_object,
)


def _add_jewel_changi(bm, m_idx):
    """Build Moshe Safdie's iconic Jewel Changi elliptical toroidal glass-and-steel diagrid dome
    centered at (0, 0), rx=108m E-W, ry=86m N-S, peak Z=41m, dipping smoothly into the recessed
    central Rain Vortex oculus (r=15m, Z=25m) with glowing 40m waterfall & terraced Forest Valley!
    """
    uv_layer = bm.loops.layers.uv.verify()
    mat_jewel = m_idx["SIN_JewelDiagrid"]
    mat_vortex = m_idx["SIN_RainVortex"]
    mat_fascia = m_idx["SIN_WhiteFascia"]
    mat_forest = m_idx["SIN_ForestGreen"]
    mat_conc = m_idx["SIN_Concrete"]
    mat_glass = m_idx["SIN_CurtainGlass"]
    mat_warm = m_idx["SIN_WarmLight"]

    rx_outer, ry_outer = 108.0, 86.0
    n_ang = 48
    # Parametric toroidal profile: s in [0..1] from outer ground base -> outer shoulder -> peak -> inner oculus lip!
    # (r_frac, z_height)
    prof = [
        (1.00, -1.5),
        (1.00,  5.5),
        (0.96, 16.5),
        (0.86, 27.5),
        (0.72, 35.8),
        (0.56, 40.2),
        (0.42, 41.2),  # Toroidal crest!
        (0.30, 38.5),
        (0.21, 33.2),
        (0.15, 26.8),  # Recessed Rain Vortex Oculus lip!
    ]
    n_p = len(prof)
    rings = []
    for ip, (rf, zh) in enumerate(prof):
        ring = []
        for ia in range(n_ang):
            ang = 2.0 * math.pi * ia / n_ang
            x = math.cos(ang) * rx_outer * rf
            y = math.sin(ang) * ry_outer * rf
            ring.append(bm.verts.new((x, y, zh)))
        rings.append(ring)

    # Skin the toroidal diagrid shell
    for ip in range(n_p - 1):
        m_i = mat_conc if ip == 0 else mat_jewel
        v0 = ip * 0.55
        v1 = (ip + 1) * 0.55
        for ia in range(n_ang):
            ib = (ia + 1) % n_ang
            f = bm.faces.new([rings[ip][ia], rings[ip][ib], rings[ip + 1][ib], rings[ip + 1][ia]])
            f.material_index = m_i
            f.smooth = True
            u0 = ia / n_ang * 12.0
            u1 = (ia + 1) / n_ang * 12.0
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    # Crisp luminous white steel oculus rim + 12 structural meridian arches
    for ia in range(n_ang):
        ib = (ia + 1) % n_ang
        p0 = rings[-1][ia].co
        p1 = rings[-1][ib].co
        add_cylinder(bm, p0, p1, 0.95, 0.95, segs=6, mat_idx=mat_fascia, cap_ends=False)
    for ia in range(0, n_ang, 4):
        for ip in range(1, n_p - 1):
            add_cylinder(bm, rings[ip][ia].co, rings[ip + 1][ia].co, 0.52, 0.52, segs=6, mat_idx=mat_fascia, cap_ends=False)

    # Inside the Oculus: World's Tallest Indoor Waterfall — 40m HSBC Rain Vortex!
    # Graceful hourglass funnel cascading from oculus (Z=27m) down into luminous pool (Z=1.5m)
    add_cylinder(bm, (0.0, 0.0, 27.2), (0.0, 0.0, 18.0), 14.5, 4.2, segs=20, mat_idx=mat_vortex)
    add_cylinder(bm, (0.0, 0.0, 18.0), (0.0, 0.0, 1.5), 4.2, 7.5, segs=20, mat_idx=mat_vortex)
    add_cylinder(bm, (0.0, 0.0, 0.5), (0.0, 0.0, 2.2), 20.0, 18.5, segs=24, mat_idx=mat_vortex)
    add_cylinder(bm, (0.0, 0.0, 2.0), (0.0, 0.0, 3.0), 22.0, 22.0, segs=24, mat_idx=mat_warm)

    # Shiseido Forest Valley — 4 lush terraced emerald greenery amphitheater rings surrounding the waterfall
    for r_t, z_t in ((34.0, 4.5), (48.0, 9.5), (62.0, 14.5), (76.0, 19.5)):
        add_cylinder(bm, (0.0, 0.0, z_t - 2.2), (0.0, 0.0, z_t), r_t, r_t - 3.0, segs=24, mat_idx=mat_forest)

    # Three grand glazed pedestrian skybridges linking Jewel directly to T1 (North), T2 (East) & T3 (West)
    add_box(bm, (0.0, 102.0, 13.0), (34.0, 38.0, 10.0), mat_idx=mat_glass)
    add_box(bm, (0.0, 102.0, 18.8), (36.0, 40.0, 1.6), mat_idx=mat_fascia)
    for side in (-1.0, 1.0):
        add_box(bm, (side * 124.0, -4.0, 13.0), (46.0, 24.0, 9.5), mat_idx=mat_glass)
        add_box(bm, (side * 124.0, -4.0, 18.5), (48.0, 26.0, 1.5), mat_idx=mat_fascia)


def _add_changi_atc_tower(bm, m_idx):
    """Build Singapore Changi's iconic 78m Twin-Saucer ATC Control Tower at (0, -218)!"""
    cx, cy = 0.0, -218.0
    mat_white = m_idx["SIN_WhiteFascia"]
    mat_green = m_idx["SIN_TowerGreen"]
    mat_conc = m_idx["SIN_Concrete"]
    mat_dark = m_idx["SIN_DarkTrim"]
    mat_warm = m_idx["SIN_WarmLight"]
    mat_red = m_idx["SIN_RedBeacon"]

    # Base podium hidden cleanly inside the lush tropical Airport Boulevard median
    add_cylinder(bm, (cx, cy, -1.5), (cx, cy, 8.5), 14.5, 12.5, segs=18, mat_idx=mat_conc)
    add_cylinder(bm, (cx, cy, 8.5), (cx, cy, 10.2), 13.5, 13.5, segs=18, mat_idx=mat_white)

    # Sleek tapered pure-white cylindrical tower shaft up to Z=52m
    add_cylinder(bm, (cx, cy, 10.0), (cx, cy, 52.0), 6.2, 4.7, segs=20, mat_idx=mat_white)

    # LOWER SAUCER DISC (Main Panoramic ATC Control Cab, Z=52..62.5m — Changi's signature wide white disc!)
    add_cylinder(bm, (cx, cy, 51.5), (cx, cy, 54.5), 6.0, 16.8, segs=24, mat_idx=mat_white)
    add_cylinder(bm, (cx, cy, 54.5), (cx, cy, 56.2), 16.8, 16.4, segs=24, mat_idx=mat_white)
    add_cylinder(bm, (cx, cy, 56.2), (cx, cy, 61.2), 13.6, 15.6, segs=24, mat_idx=mat_green, smooth=False)
    add_cylinder(bm, (cx, cy, 60.0), (cx, cy, 61.0), 11.8, 11.8, segs=24, mat_idx=mat_warm)
    add_cylinder(bm, (cx, cy, 61.2), (cx, cy, 63.4), 17.2, 13.8, segs=24, mat_idx=mat_white)

    # Narrow waist column between lower and upper saucers (Z=63.4..67.5m)
    add_cylinder(bm, (cx, cy, 63.2), (cx, cy, 67.5), 5.6, 5.2, segs=18, mat_idx=mat_dark)

    # UPPER SAUCER DISC (Changi's famous double-saucer crown! Z=67.5..73.5m)
    add_cylinder(bm, (cx, cy, 67.2), (cx, cy, 69.4), 6.8, 13.8, segs=24, mat_idx=mat_white)
    add_cylinder(bm, (cx, cy, 69.4), (cx, cy, 71.8), 13.8, 13.4, segs=24, mat_idx=mat_green)
    add_cylinder(bm, (cx, cy, 71.8), (cx, cy, 73.8), 14.4, 9.6, segs=24, mat_idx=mat_white)

    # Surface movement radar radome & red aviation obstruction beacon (top ~82m)
    add_cylinder(bm, (cx, cy, 73.8), (cx, cy, 77.8), 3.4, 3.0, segs=14, mat_idx=mat_white)
    add_cylinder(bm, (cx, cy, 77.6), (cx, cy, 82.8), 0.40, 0.16, segs=6, mat_idx=mat_white)
    add_cylinder(bm, (cx, cy, 82.5), (cx, cy, 84.0), 0.85, 0.85, segs=8, mat_idx=mat_red)


def _add_skytrain_and_airport_boulevard(bm, m_idx):
    """Build Changi's iconic elevated Skytrain dual-track viaducts slicing right through Jewel's south side
    between T3 & T2, plus lush tropical rain-tree-lined Airport Boulevard down the central spine."""
    mat_road = m_idx["SIN_RoadAsphalt"]
    mat_conc = m_idx["SIN_Concrete"]
    mat_dark = m_idx["SIN_DarkTrim"]
    mat_forest = m_idx["SIN_ForestGreen"]

    # 1. Iconic Skytrain Viaduct slicing across Jewel (T3 West X=-185 -> Jewel Y=-62 -> T2 East X=+185)
    sky_pts = [(-185.0 + 370.0 * (i / 14.0), -62.0, 14.5) for i in range(15)]
    add_curved_road_ribbon(bm, sky_pts, width=10.5, deck_thick=1.2, parapet_h=0.9, mat_road=mat_dark, mat_concrete=mat_conc, pier_step=3)
    # Second Skytrain Link between T3 & T2 at South (Y=-955)
    sky_s = [(-165.0 + 330.0 * (i / 12.0), -955.0, 13.5) for i in range(13)]
    add_curved_road_ribbon(bm, sky_s, width=9.5, deck_thick=1.2, parapet_h=0.9, mat_road=mat_dark, mat_concrete=mat_conc, pier_step=3)

    # 2. Airport Boulevard Dual Departure Expressways — seamlessly looped around ATC Tower & Jewel South Plaza!
    blvd_loop = []
    # Southbound-to-Northbound West lane up to Jewel Plaza
    for i in range(18):
        blvd_loop.append((-34.0, -1720.0 + 1550.0 * (i / 17.0), 1.2))
    # Smooth semicircular U-loop curving cleanly north of ATC Tower (-218) right in front of Jewel (-102)
    for i in range(13):
        ang = math.pi - math.pi * (i / 12.0)
        blvd_loop.append((math.cos(ang) * 34.0, -170.0 + math.sin(ang) * 34.0, 1.2))
    # Northbound-to-Southbound East lane heading south
    for i in range(1, 18):
        blvd_loop.append((+34.0, -170.0 - 1550.0 * (i / 17.0), 1.2))
    add_curved_road_ribbon(bm, blvd_loop, width=16.0, deck_thick=0.8, parapet_h=0.5, mat_road=mat_road, mat_concrete=mat_conc, add_piers=False)

    # 3. Lush Tropical Garden City Median Strip & Iconic Umbrella Rain Trees along Airport Boulevard!
    add_box(bm, (0.0, -960.0, 0.35), (36.0, 1460.0, 0.9), mat_idx=mat_forest)
    for ky in range(-1580, -290, 68):
        add_rain_tree(bm, -9.0, float(ky), 0.5, 9.5, 13.5, mat_dark, mat_forest)
        add_rain_tree(bm, +9.0, float(ky + 32), 0.5, 9.0, 12.8, mat_dark, mat_forest)


def build_sin_jewel_and_tower(mats, m_idx, collection):
    bm = bmesh.new()
    _add_jewel_changi(bm, m_idx)
    _add_changi_atc_tower(bm, m_idx)
    _add_skytrain_and_airport_boulevard(bm, m_idx)
    return make_mesh_object("WSSS_Jewel_ATC_Boulevard", bm, mats, collection)
