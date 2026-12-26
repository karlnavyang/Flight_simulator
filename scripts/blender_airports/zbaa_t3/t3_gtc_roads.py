"""Ground Transportation Center (GTC 'Dragon's Pearl'), Parking Decks,
Landscaped Courtyards, Airport Express Rail Viaduct & Oval Departure Viaduct Loop.

Calibrated directly from t3_south_rect.png:
  - GTC Almond/Egg Space-Frame Glazed Shell: centered at (0, -1655), L=280m (Y=-1515..-1795), W=116m, H=25m
  - Glazed Skybridge connecting T3C (Y=-1455) -> GTC (Y=-1520) over elevated viaduct
  - Flanking Semicircular Concrete Parking Decks & Sunken Landscaped Green Courtyards inside oval
  - Sweeping Multi-Lane Elevated Departure Viaduct Loop (Z=9.5m) + Arrival Ground Loop + South Expressway Ramps
"""

import math
import random
import bmesh
from mathutils import Vector

from geometry_utils import (
    ensure_collection,
    make_mesh_object,
    add_box,
    add_cylinder,
)


def _gtc_mat_list(mats):
    return [
        mats["GtcGlass"],      # 0
        mats["SteelWhite"],    # 1
        mats["DarkAluminum"],  # 2
        mats["Concrete"],      # 3
        mats["PlazaDeck"],     # 4
        mats["ViaductRoad"],   # 5
        mats["Foliage"],       # 6
        mats["CurtainGlass"],  # 7
        mats["WarmLight"],     # 8
        mats["ImperialRed"],   # 9
    ]


def _build_gtc_pearl_shell(bm):
    """Build the iconic elongated almond/oval aquamarine-silver glazed shell of GTC."""
    cy = -1655.0
    half_len = 142.0   # Y = -1513 .. -1797 (284m long!)
    half_wid = 59.0    # X = -59 .. +59 (118m wide!)
    peak_h = 24.5

    nu = 28  # longitudinal rings
    nv = 18  # arch profile around perimeter
    uv_layer = bm.loops.layers.uv.verify()

    verts = []
    for iu in range(nu + 1):
        u = iu / nu  # 0 (north tip) .. 1 (south tip)
        # Parametric longitudinal coordinate with smooth rounded almond tips
        ang_l = u * math.pi  # 0 .. pi
        y = cy + math.cos(ang_l) * half_len
        # Width profile: full almond fullness (slightly broader toward north than south)
        s_l = math.sin(ang_l)
        w_local = half_wid * (s_l ** 0.78) * (1.03 - 0.06 * u)
        h_local = peak_h * (s_l ** 0.65)
        h_local = max(4.5, h_local)

        row = []
        for iv in range(nv + 1):
            fv = iv / nv  # 0 (west base) .. 1 (east base)
            theta = fv * math.pi  # 0 .. pi
            x = -math.cos(theta) * w_local
            z = math.sin(theta) * h_local
            # Grounded skirt at base
            if iv in (0, nv):
                z = -1.0
            row.append(bm.verts.new((x, y, z)))
        verts.append(row)

    for iu in range(nu):
        for iv in range(nv):
            try:
                f = bm.faces.new([verts[iu][iv], verts[iu][iv + 1], verts[iu + 1][iv + 1], verts[iu + 1][iv]])
            except ValueError:
                continue
            f.material_index = 0
            f.smooth = True
            u0, u1 = (iu / nu) * 6.0, ((iu + 1) / nu) * 6.0
            v0, v1 = (iv / nv) * 3.0, ((iv + 1) / nv) * 3.0
            f.loops[0][uv_layer].uv = (v0, u0)
            f.loops[1][uv_layer].uv = (v1, u0)
            f.loops[2][uv_layer].uv = (v1, u1)
            f.loops[3][uv_layer].uv = (v0, u1)

    # True 3D White Structural Steel Space-Frame Arches curving over the GTC Pearl Shell!
    for iu in range(2, nu - 1, 2):
        row = verts[iu]
        for iv in range(nv):
            p0 = row[iv].co
            p1 = row[iv + 1].co
            add_cylinder(bm, p0, p1, 0.42, 0.42, segs=6, mat_idx=1, cap_ends=False)

    # Longitudinal silver ridge spine beam along crown of GTC
    mid_v = nv // 2
    for iu in range(nu):
        add_cylinder(bm, verts[iu][mid_v].co, verts[iu + 1][mid_v].co, 0.55, 0.55, segs=6, mat_idx=1, cap_ends=False)

    # Glazed Central Pedestrian Skybridge linking T3C South Facade (Y=-1450) to GTC North Portal (Y=-1525)!
    # Bottom sits at Z = 14.4m -> crisp 4.9m highway clearance above the 9.5m elevated departure viaduct!
    add_box(bm, (0.0, -1488.0, 17.6), (34.0, 76.0, 5.2), mat_idx=0)
    add_box(bm, (0.0, -1488.0, 20.6), (37.0, 79.0, 1.1), mat_idx=1)
    add_box(bm, (0.0, -1488.0, 14.6), (35.5, 76.0, 0.9), mat_idx=3)
    # Skybridge concrete support piers straddling OUTSIDE the viaduct deck edges cleanly
    for sx in (-14.5, 14.5):
        for sy in (-1468.0, -1518.0):
            add_cylinder(bm, (sx, sy, -1.0), (sx, sy, 14.4), 1.0, 0.9, segs=8, mat_idx=3)


def _build_parking_decks_and_courtyards(bm):
    """Build the curved East & West multi-level parking garage decks inside the GTC oval
    plus the distinctive grid of landscaped sunken green courtyards visible on satellite!
    """
    cy = -1662.0
    # Curved elliptical deck footprint inside the inner viaduct loop
    # Inner boundary hugs the GTC pearl (|x| >= 64m), outer boundary follows ellipse (rx=278m, ry=152m)
    rx_out, ry_out = 276.0, 148.0
    deck_z = 6.2
    n_seg = 24
    uv_layer = bm.loops.layers.uv.verify()

    for side in (-1.0, 1.0):
        outer_pts = []
        inner_pts = []
        for i in range(n_seg + 1):
            # Angle from north (-pi/2 -> +pi/2) on east side
            ang = -math.pi * 0.44 + (math.pi * 0.88) * (i / n_seg)
            ox = side * math.cos(ang) * rx_out
            oy = cy + math.sin(ang) * ry_out
            # Inner curve hugs GTC pearl shell cleanly
            ix = side * (60.0 + 6.0 * math.cos(ang))
            iy = cy + math.sin(ang) * 134.0
            outer_pts.append((ox, oy))
            inner_pts.append((ix, iy))

        # Top deck surface + vertical perimeter garage facade
        top_o = [bm.verts.new((p[0], p[1], deck_z)) for p in outer_pts]
        top_i = [bm.verts.new((p[0], p[1], deck_z)) for p in inner_pts]
        bot_o = [bm.verts.new((p[0], p[1], -1.2)) for p in outer_pts]

        for i in range(n_seg):
            quad_top = [top_i[i], top_o[i], top_o[i + 1], top_i[i + 1]] if side > 0 else [top_o[i], top_i[i], top_i[i + 1], top_o[i + 1]]
            try:
                ft = bm.faces.new(quad_top)
                ft.material_index = 4
                ft.smooth = False
                for lp in ft.loops:
                    lp[uv_layer].uv = (lp.vert.co.x * 0.04, lp.vert.co.y * 0.04)
            except ValueError:
                pass

            quad_wall = [bot_o[i], bot_o[i + 1], top_o[i + 1], top_o[i]] if side > 0 else [bot_o[i + 1], bot_o[i], top_o[i], top_o[i + 1]]
            try:
                fw = bm.faces.new(quad_wall)
                fw.material_index = 3
                fw.smooth = False
            except ValueError:
                pass

            # Low concrete parapet curb along outer edge of parking deck
            p0 = Vector((outer_pts[i][0], outer_pts[i][1], deck_z + 0.7))
            p1 = Vector((outer_pts[i + 1][0], outer_pts[i + 1][1], deck_z + 0.7))
            add_cylinder(bm, p0, p1, 0.55, 0.55, segs=4, mat_idx=3)

        # Landscaped Green Garden Courtyards & Tree Groves on top of the GTC parking decks!
        rng = random.Random(2008 if side > 0 else 2009)
        for gx in (102.0, 156.0, 212.0):
            for gy_off in (-88.0, -32.0, 26.0, 82.0):
                px = side * gx
                py = cy + gy_off
                # Check strictly inside ellipse
                if (px / (rx_out - 24.0)) ** 2 + ((py - cy) / (ry_out - 20.0)) ** 2 > 0.92:
                    continue
                # Raised planter bed + lush green lawn square
                add_box(bm, (px, py, deck_z + 0.45), (30.0, 28.0, 0.9), mat_idx=3)
                add_box(bm, (px, py, deck_z + 0.95), (27.5, 25.5, 0.35), mat_idx=6)
                # Stylized multi-canopy trees inside each landscaped square
                for _ in range(4):
                    tx = px + rng.uniform(-9.5, 9.5)
                    ty = py + rng.uniform(-8.5, 8.5)
                    th = rng.uniform(4.2, 6.8)
                    tr = rng.uniform(2.6, 4.0)
                    add_cylinder(bm, (tx, ty, deck_z + 1.0), (tx, ty, deck_z + 1.0 + th * 0.45), 0.32, 0.22, segs=5, mat_idx=3)
                    add_cylinder(bm, (tx, ty, deck_z + 1.0 + th * 0.35), (tx, ty, deck_z + 1.0 + th), tr, tr * 0.35, segs=7, mat_idx=6)


def _add_elevated_road_ribbon(bm, centerline_pts, width_m, deck_z_fn, add_piers=True, pier_step=3, add_lamps=True):
    """Extrude a smooth multi-lane concrete box-girder viaduct with asphalt road surface,
    safety barriers, cylindrical piers, and warm highway light poles.
    """
    n = len(centerline_pts)
    if n < 2:
        return
    uv_layer = bm.loops.layers.uv.verify()
    half_w = width_m * 0.5
    deck_th = 1.65

    left_top, right_top = [], []
    left_bot, right_bot = [], []
    cum_s = [0.0]

    for i in range(n):
        p = Vector(centerline_pts[i])
        if i > 0:
            cum_s.append(cum_s[-1] + (p - Vector(centerline_pts[i - 1])).length)
        if i == 0:
            tang = Vector(centerline_pts[1]) - p
        elif i == n - 1:
            tang = p - Vector(centerline_pts[n - 2])
        else:
            tang = Vector(centerline_pts[i + 1]) - Vector(centerline_pts[i - 1])
        tang.z = 0.0
        tang = tang.normalized() if tang.length > 1e-4 else Vector((1.0, 0.0, 0.0))
        right = Vector((tang.y, -tang.x, 0.0))

        z = deck_z_fn(i, n, p)
        lt = bm.verts.new((p.x - right.x * half_w, p.y - right.y * half_w, z))
        rt = bm.verts.new((p.x + right.x * half_w, p.y + right.y * half_w, z))
        lb = bm.verts.new((p.x - right.x * (half_w - 1.4), p.y - right.y * (half_w - 1.4), z - deck_th))
        rb = bm.verts.new((p.x + right.x * (half_w - 1.4), p.y + right.y * (half_w - 1.4), z - deck_th))
        left_top.append(lt)
        right_top.append(rt)
        left_bot.append(lb)
        right_bot.append(rb)

        # Concrete bridge piers & highway street lamps
        if add_piers and z > 2.4 and (i % pier_step == 0):
            for off in (-half_w * 0.52, half_w * 0.52):
                px = p.x + right.x * off
                py = p.y + right.y * off
                add_cylinder(bm, (px, py, -1.5), (px, py, z - deck_th + 0.1), 0.95, 0.85, segs=8, mat_idx=3)
        if add_lamps and (i % max(2, pier_step) == 0):
            # Sleek tapered white light pole + warm LED luminaire on outer viaduct curb
            lx = p.x + right.x * (half_w - 0.5)
            ly = p.y + right.y * (half_w - 0.5)
            add_cylinder(bm, (lx, ly, z), (lx, ly, z + 8.5), 0.16, 0.10, segs=5, mat_idx=1)
            add_box(bm, (lx - right.x * 1.1, ly - right.y * 1.1, z + 8.6), (2.4, 0.65, 0.35), mat_idx=8)

    for i in range(n - 1):
        # Roadway asphalt top surface
        try:
            ft = bm.faces.new([left_top[i], right_top[i], right_top[i + 1], left_top[i + 1]])
            ft.material_index = 5
            ft.smooth = False
            v0, v1 = cum_s[i] / 26.0, cum_s[i + 1] / 26.0
            ft.loops[0][uv_layer].uv = (0.0, v0)
            ft.loops[1][uv_layer].uv = (1.0, v0)
            ft.loops[2][uv_layer].uv = (1.0, v1)
            ft.loops[3][uv_layer].uv = (0.0, v1)
        except ValueError:
            pass

        # Concrete box girder sides & underside
        for quad in (
            [left_bot[i], left_top[i], left_top[i + 1], left_bot[i + 1]],
            [right_top[i], right_bot[i], right_bot[i + 1], right_top[i + 1]],
            [right_bot[i], left_bot[i], left_bot[i + 1], right_bot[i + 1]],
        ):
            try:
                f = bm.faces.new(quad)
                f.material_index = 3
                f.smooth = False
            except ValueError:
                pass


def _build_viaduct_network(bm):
    """Build the sweeping elliptical elevated departure viaduct loop hugging T3C & GTC,
    ground-level arrival loop, twin southern expressway feeder ramps, and Airport Express rail bridge!
    """
    cy = -1668.0
    rx = 345.0
    ry = 186.0

    # 1. Main Elevated Departure Viaduct Loop (Z = 9.5m, wrapping seamlessly around GTC and along T3C curb!)
    loop_pts = []
    n_loop = 56
    for i in range(n_loop + 1):
        ang = -math.pi * 0.5 + 2.0 * math.pi * (i / n_loop)
        x = math.cos(ang) * rx
        y = cy + math.sin(ang) * ry
        # Flatten the northern arc slightly so it hugs T3C's curved south departure curb!
        if y > -1510.0:
            y = -1510.0 + (y + 1510.0) * 0.45
        loop_pts.append((x, y, 0.0))

    _add_elevated_road_ribbon(
        bm,
        loop_pts,
        width_m=24.0,
        deck_z_fn=lambda i, n, p: 9.5,
        add_piers=True,
        pier_step=3,
        add_lamps=True,
    )

    # 2. Outer Ground-Level Arrival & Bus Ring Road (Z = 0.65m)
    outer_pts = []
    for i in range(n_loop + 1):
        ang = -math.pi * 0.5 + 2.0 * math.pi * (i / n_loop)
        x = math.cos(ang) * (rx + 28.0)
        y = cy + math.sin(ang) * (ry + 22.0)
        if y > -1495.0:
            y = -1495.0 + (y + 1495.0) * 0.45
        outer_pts.append((x, y, 0.0))

    _add_elevated_road_ribbon(
        bm,
        outer_pts,
        width_m=20.0,
        deck_z_fn=lambda i, n, p: 0.75,
        add_piers=False,
        add_lamps=False,
    )

    # 3. Twin Sweeping Southern Airport Expressway Approach & Exit Viaduct Ramps
    # Merge smoothly and tangentially into the elevated oval loop (Z = 9.5m) on its southern shoulder!
    for side in (-1.0, 1.0):
        ramp_pts = []
        n_r = 18
        for i in range(n_r + 1):
            t = i / n_r  # 0 at south expressway (Y=-2060) -> 1 tangential merge at oval south shoulder
            # Smooth cubic S-curve merging neatly into ellipse at angle ~ -52 deg (x ~ 212, y ~ -1815)
            x = side * (36.0 + 180.0 * (3.0 * t * t - 2.0 * t * t * t))
            y = -2060.0 + 245.0 * t
            ramp_pts.append((x, y, 0.0))
        _add_elevated_road_ribbon(
            bm,
            ramp_pts,
            width_m=18.0,
            deck_z_fn=lambda i, n, p: 2.2 + 7.3 * (3.0 * ((i / max(1, n - 1)) ** 2) - 2.0 * ((i / max(1, n - 1)) ** 3)),
            add_piers=True,
            pier_step=3,
            add_lamps=True,
        )

    # 4. Beijing Airport Express Elevated Rail Viaduct entering GTC South Portal along X = 0!
    rail_pts = [(0.0, -2030.0 + (i / 14.0) * 245.0, 0.0) for i in range(15)]
    _add_elevated_road_ribbon(
        bm,
        rail_pts,
        width_m=11.5,
        deck_z_fn=lambda i, n, p: 7.4,
        add_piers=True,
        pier_step=2,
        add_lamps=False,
    )
    # Crimson-red & steel rail guideway side parapets
    add_box(bm, (-5.4, -1908.0, 8.2), (0.6, 244.0, 1.4), mat_idx=1)
    add_box(bm, (5.4, -1908.0, 8.2), (0.6, 244.0, 1.4), mat_idx=1)


def build_gtc_and_roads(mats, root_col):
    col = ensure_collection("T3_GTC_And_Viaducts", root_col)
    bm = bmesh.new()

    _build_gtc_pearl_shell(bm)
    _build_parking_decks_and_courtyards(bm)
    _build_viaduct_network(bm)

    obj = make_mesh_object("ZBAA_T3_GTC_Viaducts", bm, _gtc_mat_list(mats), col)
    return obj
