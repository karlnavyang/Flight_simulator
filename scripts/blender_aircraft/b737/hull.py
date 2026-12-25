"""Boeing 737-800 (737-8, 39.47 m) fuselage with AUTHENTIC TWO-SEGMENT BOEING 737 NOSE PROFILE:
  - Segment 1 (Radome Beak, s = 0.00..1.52 m): Pointed forward-jutting radome flattening to ~14 deg at nose bridge!
  - Concave Nose-Bridge Inflection (s ~ 1.52..1.72 m): Unmistakable 707/727/737 upward bend at windshield base!
  - Segment 2 (Steep Flat-Raked Cockpit Windshield, s = 1.72..2.66 m): Straight ~42 deg angled windshield plane!
  - Segment 3 (Forehead Crown Transition, s = 2.66..5.65 m): Brisk curve from brow into flat roof barrel!
Plus 6-pane Boeing 737 rising-sill cockpit windows, conformal belly fairing, Satcom, VHF blades & APU."""

from math import atan2, cos, exp, hypot, pi, sin, sqrt
from _shared.airframe import (
    TAU,
    catmull_rom_interp,
    clamp,
    fuselage_cylindrical_uv,
    subdivide_stations,
)
from b737.materials import B737Part, LENGTH

# Constant Barrel & Upswept Tailcone Stations (s >= 6.20 m):
# Columns: (s_meters, half_width_rx, half_height_top, half_height_bot, y_center)
HULL_STATIONS = [
    (6.20, 1.880, 2.040, 1.970, 0.000),
    (11.50, 1.880, 2.040, 1.970, 0.000),
    (19.50, 1.880, 2.040, 1.970, 0.000),
    (28.35, 1.880, 2.040, 1.970, 0.000),
    (30.35, 1.815, 1.975, 1.860, 0.085),
    (32.45, 1.630, 1.810, 1.610, 0.240),
    (34.45, 1.335, 1.535, 1.265, 0.445),
    (36.25, 0.960, 1.150, 0.890, 0.655),
    (37.65, 0.585, 0.725, 0.560, 0.830),
    (38.50, 0.340, 0.425, 0.345, 0.925),
    (38.92, 0.220, 0.260, 0.235, 0.965),
]

_NOSE_LEN = 6.20
_NOSE_Y_TIP = -0.280

# Calibrated Boeing 737-800 Nose Control Table (aligned to JA83AN Door 1 / Window / Nose Tip datum!):
#   - Nose tip lowered cleanly to y_tip = -0.280 m (slightly below fuselage centerline & Door 1 mid-height!)
#   - Segment 1 (Radome Cone, s = 0.00..1.60 m): Sleek pointed cone rising cleanly to +0.720 m!
#   - Crisp subtle concave windshield break at s = 1.60..2.18 m rising straight to +1.20 m!
#   - Long, graceful forehead sweeping smoothly across Door 1 (s = 5.45 m) into +2.040 m barrel crown at s = 6.20 m!
# Columns: (u = sqrt(s/6.20), rx, y_top, y_bot, y_center)
_NOSE_U_TABLE = [
    (0.0000, 0.0006, -0.280, -0.280, -0.280),  # s = 0.000 m: balanced sleek Boeing 737-800 nose tip!
    (0.1391, 0.2500, -0.045, -0.525, -0.285),  # s = 0.120 m: smooth ellipsoidal radome tip
    (0.2008, 0.3750, +0.070, -0.640, -0.285),  # s = 0.250 m
    (0.2694, 0.5200, +0.195, -0.775, -0.285),  # s = 0.450 m
    (0.3360, 0.6700, +0.325, -0.900, -0.282),  # s = 0.700 m
    (0.4016, 0.8300, +0.475, -1.045, -0.275),  # s = 1.000 m: sleek pointed upper radome cone
    (0.4579, 0.9750, +0.605, -1.180, -0.265),  # s = 1.300 m
    (0.5080, 1.1000, +0.720, -1.295, -0.250),  # s = 1.600 m: CRISP 737 WINDSHIELD BASE BREAK!
    (0.5462, 1.2000, +0.935, -1.395, -0.235),  # s = 1.850 m: straight flat-raked windshield face!
    (0.5761, 1.2750, +1.100, -1.468, -0.220),  # s = 2.058 m: upper windshield brow!
    (0.6024, 1.3450, +1.225, -1.535, -0.205),  # s = 2.250 m: graceful brow transition
    (0.6413, 1.4450, +1.385, -1.625, -0.180),  # s = 2.550 m: long sleek forehead
    (0.6839, 1.5450, +1.535, -1.720, -0.150),  # s = 2.900 m
    (0.7405, 1.6650, +1.700, -1.820, -0.110),  # s = 3.400 m
    (0.8032, 1.7750, +1.845, -1.900, -0.068),  # s = 4.000 m
    (0.8707, 1.8480, +1.955, -1.950, -0.030),  # s = 4.700 m
    (0.9333, 1.8740, +2.020, -1.967, -0.008),  # s = 5.400 m: gentle roof blend above Door 1
    (1.0000, 1.8800, +2.040, -1.970,  0.000),  # s = 6.200 m: exact C1 tangent into full barrel!
]


def hull_params(s):
    """Evaluate exact Boeing 737-800 cross-section (rx, rt, rb, yc) with 2-segment concave-bridge nose."""
    if s < _NOSE_LEN:
        u = sqrt(clamp(s / _NOSE_LEN, 0.0, 1.0))
        rx, y_top, y_bot, yc = catmull_rom_interp(u, _NOSE_U_TABLE)
        rt = max(0.0006, y_top - yc)
        rb = max(0.0006, yc - y_bot)
        return max(0.0006, rx), rt, rb, yc
    rx, rt, rb, yc = catmull_rom_interp(s, HULL_STATIONS)
    return max(0.015, rx), max(0.015, rt), max(0.015, rb), yc


def hull_y_center(s):
    return hull_params(s)[3]


def _nose_facet_radial_scale(s, ct, st):
    """
    Controlled strict-convex Boeing 737 flat-faceted cockpit windshield plane & A-pillar crispness:
      - Flattens the front windshield zone (s ~ 1.60..2.75 m, upper half) so the twin angled 737 front
        panes sit on crisp planar V-facets above the round radome beak, with ZERO saddle concavity!
      - Strictly zero flattening on the radome beak (s < 1.25 m) so the nose cone stays smoothly rounded!
    """
    if s >= 4.4 or s <= 1.15 or st <= 0.0:
        return 1.0
    ws_s_env = exp(-(((s - 1.98) / 0.56) ** 2))
    ws_st_env = st ** 1.95
    ws_center = exp(-((ct / 0.55) ** 2))
    center_press = 0.072 * ws_s_env * ws_st_env * ws_center

    sh_env = exp(-(((s - 2.15) / 0.90) ** 2)) * (st ** 1.2)
    c4 = 8.0 * (ct ** 4) - 8.0 * (ct ** 2) + 1.0
    shoulder_crisp = 0.010 * sh_env * c4

    return 1.0 - center_press - shoulder_crisp


def hull_surface_point(s, theta, offset=0.0):
    rx, rt, rb, yc = hull_params(s)
    ct = cos(theta)
    st = sin(theta)
    ry = rt if st >= 0.0 else rb
    # Classic subtle Boeing 737 double-bubble lower-cheek crease
    bubble = 1.0
    if s > 3.5 and s < 32.0 and st < -0.05:
        barrel_env = clamp((s - 3.5) / 2.5, 0.0, 1.0) * clamp((32.0 - s) / 4.0, 0.0, 1.0)
        crease = exp(-(((st + 0.34) / 0.22) ** 2))
        bubble = 1.0 - 0.014 * barrel_env * crease
    f_sc = _nose_facet_radial_scale(s, ct, st)
    return ((rx * f_sc * bubble + offset) * ct, yc + (ry * f_sc + offset) * st, s)


def _rounded_polygon_2d(corners, radii, pts_per_corner=8, max_edge_step=0.030):
    """Dense closed 2D rounded-corner polygon outline hugging the double-curved 3D nose within < 0.3 mm."""
    n = len(corners)
    pts = []
    t1_list = []
    t2_list = []
    for i in range(n):
        p_prev = corners[(i - 1) % n]
        p_curr = corners[i]
        p_next = corners[(i + 1) % n]
        r = radii[i]

        v1x, v1y = p_prev[0] - p_curr[0], p_prev[1] - p_curr[1]
        v2x, v2y = p_next[0] - p_curr[0], p_next[1] - p_curr[1]
        l1 = hypot(v1x, v1y) or 1e-6
        l2 = hypot(v2x, v2y) or 1e-6
        u1x, u1y = v1x / l1, v1y / l1
        u2x, u2y = v2x / l2, v2y / l2

        cos_a = clamp(u1x * u2x + u1y * u2y, -0.999, 0.999)
        sin_half = ((1.0 - cos_a) * 0.5) ** 0.5
        cos_half = ((1.0 + cos_a) * 0.5) ** 0.5
        tan_half = sin_half / max(1e-4, cos_half)
        d = min(r / max(1e-4, tan_half), l1 * 0.44, l2 * 0.44)

        t1_list.append((p_curr[0] + u1x * d, p_curr[1] + u1y * d))
        t2_list.append((p_curr[0] + u2x * d, p_curr[1] + u2y * d))

    for i in range(n):
        p_curr = corners[i]
        t1 = t1_list[i]
        t2 = t2_list[i]
        next_t1 = t1_list[(i + 1) % n]

        for k in range(pts_per_corner):
            t = k / float(pts_per_corner)
            om = 1.0 - t
            px = om * om * t1[0] + 2.0 * om * t * p_curr[0] + t * t * t2[0]
            py = om * om * t1[1] + 2.0 * om * t * p_curr[1] + t * t * t2[1]
            pts.append((px, py))

        seg_len = hypot(next_t1[0] - t2[0], next_t1[1] - t2[1])
        steps = max(2, int(seg_len / max_edge_step + 0.999))
        for k in range(steps):
            t = k / float(steps)
            pts.append((t2[0] + (next_t1[0] - t2[0]) * t, t2[1] + (next_t1[1] - t2[1]) * t))

    return pts


def _build_conformed_window(part, outline_2d, map_2d_to_3d, side, flip=False):
    """Build 3D flush metallic bezel + rubber seal + deep dark reflective curved glass (ZERO pinhole!)."""
    n = len(outline_2d)
    cu = sum(p[0] for p in outline_2d) / n
    cv = sum(p[1] for p in outline_2d) / n

    def inset_ring(scale, normal_offset):
        pts = []
        for u, v in outline_2d:
            uu = cu + (u - cu) * scale
            vv = cv + (v - cv) * scale
            pts.append(map_2d_to_3d(uu, vv, side, normal_offset))
        return pts

    bezel_outer = inset_ring(1.072, 0.004)
    bezel_inner = inset_ring(1.022, 0.010)
    part.loft([bezel_outer, bezel_inner], material="WindowFrame", flip=flip, cap=False, smooth=True, closed_ring=True)

    seal_outer = inset_ring(1.026, 0.011)
    seal_inner = inset_ring(0.955, 0.013)
    part.loft([seal_outer, seal_inner], material="Seal", flip=flip, cap=False, smooth=True, closed_ring=True)

    glass_scales = (0.985, 0.86, 0.70, 0.52, 0.34, 0.16, 0.000001)
    glass_rings = [inset_ring(sc, 0.016) for sc in glass_scales]
    part.loft(glass_rings, material="Glass", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_cockpit_windshield(part):
    """
    Build the unmistakable 6-pane Boeing 737-800 cockpit windshield seated directly on the steep 42-deg
    windshield face (s ~ 1.72..2.58 m) right above the concave nose-bridge inflection!
      - Pane 1 (Front): Flat-raked 42-deg trapezoid with slim center pillar.
      - Pane 2 (Forward Side Sliding): Signature 737 UPWARD-SLANTING LOWER SILL rising from y=0.52 to y=0.69!
      - Pane 3 (Aft Side Fixed): Raised-sill trapezoidal aft window (y=0.69..1.10).
    """
    def surface_pt_with_normal(s, th_c, normal_offset=0.0):
        p_c = hull_surface_point(s, th_c, 0.0)
        if abs(normal_offset) < 1e-7:
            return p_c
        p_s = hull_surface_point(s + 0.018, th_c, 0.0)
        p_t = hull_surface_point(s, th_c + 0.014, 0.0)
        ts = (p_s[0] - p_c[0], p_s[1] - p_c[1], p_s[2] - p_c[2])
        tt = (p_t[0] - p_c[0], p_t[1] - p_c[1], p_t[2] - p_c[2])
        nx = ts[1] * tt[2] - ts[2] * tt[1]
        ny = ts[2] * tt[0] - ts[0] * tt[2]
        ns = ts[0] * tt[1] - ts[1] * tt[0]
        if nx * cos(th_c) + ny * sin(th_c) < 0.0:
            nx, ny, ns = -nx, -ny, -ns
        nlen = (nx * nx + ny * ny + ns * ns) ** 0.5 or 1.0
        return (
            p_c[0] + (nx / nlen) * normal_offset,
            p_c[1] + (ny / nlen) * normal_offset,
            p_c[2] + (ns / nlen) * normal_offset,
        )

    def nose_pt_from_sy(s, y_abs, side, normal_offset=0.0):
        rx, rt, rb, yc = hull_params(s)
        dy = y_abs - yc
        ry = rt if dy >= 0.0 else rb
        u_y = clamp(dy / max(0.08, ry), -0.996, 0.996)
        u_x = (1.0 - u_y * u_y) ** 0.5
        for _ in range(12):
            f_sc = _nose_facet_radial_scale(s, u_x, u_y)
            u_y_new = clamp(dy / max(0.08, ry * f_sc), -0.996, 0.996)
            u_y = 0.45 * u_y + 0.55 * u_y_new
            u_x = (1.0 - u_y * u_y) ** 0.5
        th_c = atan2(u_y, side * u_x)
        return surface_pt_with_normal(s, th_c, normal_offset)

    def nose_s_for_y_ux(y_target, u_x_target):
        u_y_t = (1.0 - u_x_target * u_x_target) ** 0.5
        lo, hi = 0.25, 5.8
        for _ in range(34):
            mid = 0.5 * (lo + hi)
            _, rt, _, yc = hull_params(mid)
            f_sc = _nose_facet_radial_scale(mid, u_x_target, u_y_t)
            y_at = yc + rt * f_sc * u_y_t
            if y_at < y_target:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def front_map(u_x, y_abs, side, normal_offset):
        """Direct exact-theta front mapping (Anti-Pitfall Rule #3: ZERO u_x inversion V-split!)."""
        u_x_c = clamp(u_x, 0.008, 0.92)
        u_y_c = (1.0 - u_x_c * u_x_c) ** 0.5
        s = nose_s_for_y_ux(y_abs, u_x_c)
        th_c = atan2(u_y_c, side * u_x_c)
        return surface_pt_with_normal(s, th_c, normal_offset)

    # 1. PANE 1 (Front Windshield) — Lowered seamlessly with nose datum (y = 0.65..1.05 m, aligned cleanly with Door 1 top!)
    front_corners = [
        (0.036, 0.67),   # inner-bottom (cleanly above radome-to-windshield break at s ~ 1.64 m!)
        (0.032, 1.05),   # inner-top (right below brow!)
        (0.585, 1.03),   # outer-top (A-pillar top)
        (0.655, 0.65),   # outer-bottom (A-pillar bottom)
    ]
    front_radii = [0.024, 0.028, 0.032, 0.028]
    front_outline = _rounded_polygon_2d(front_corners, front_radii, pts_per_corner=7, max_edge_step=0.025)

    s_fb = nose_s_for_y_ux(0.65, 0.655)
    s_ft = nose_s_for_y_ux(1.03, 0.585)
    pillar_a = 0.082

    # 2. PANE 2 (Forward Side Sliding Window) — Signature Boeing 737 rising lower sill (0.65 -> 0.77 m)!
    s2_fb = s_fb + pillar_a
    s2_ft = s_ft + pillar_a
    s2_rb = s2_fb + 0.52
    s2_rt = s2_ft + 0.44
    side2_corners = [
        (s2_fb, 0.65),   # front-bottom
        (s2_ft, 1.03),   # front-top (parallel to A-pillar)
        (s2_rt, 1.04),   # rear-top
        (s2_rb, 0.77),   # rear-bottom — signature Boeing 737 rising lower cheek sill!
    ]
    side2_radii = [0.028, 0.032, 0.030, 0.032]
    side2_outline = _rounded_polygon_2d(side2_corners, side2_radii, pts_per_corner=7, max_edge_step=0.026)

    # 3. PANE 3 (Aft Side Fixed Window) — Crisp upright-aft raised window matching JA83AN!
    pillar_b = 0.072
    s3_fb = s2_rb + pillar_b
    s3_ft = s2_rt + pillar_b
    s3_rear = max(s3_ft, s3_fb) + 0.36
    side3_corners = [
        (s3_fb, 0.78),           # front-bottom (raised sill!)
        (s3_ft, 1.04),           # front-top
        (s3_rear, 1.04),         # rear-top (horizontal top + upright aft edge matching JA83AN!)
        (s3_rear - 0.03, 0.86),  # rear-bottom (crisp upright rounded aft bottom corner!)
    ]
    side3_radii = [0.028, 0.030, 0.040, 0.055]
    side3_outline = _rounded_polygon_2d(side3_corners, side3_radii, pts_per_corner=7, max_edge_step=0.026)

    for side in (-1, 1):
        _build_conformed_window(part, front_outline, front_map, side, flip=(side > 0))
        _build_conformed_window(part, side2_outline, nose_pt_from_sy, side, flip=(side < 0))
        _build_conformed_window(part, side3_outline, nose_pt_from_sy, side, flip=(side < 0))

        # Authentic parked Boeing 737 windshield wipers tucked flush along windshield lower sill!
        p_sock = front_map(0.09, 0.62, side, 0.006)
        p_arm1 = front_map(0.24, 0.66, side, 0.013)
        p_arm2 = front_map(0.42, 0.68, side, 0.015)
        p_tip = front_map(0.56, 0.69, side, 0.014)
        part.ellipsoid(p_sock, (0.020, 0.014, 0.020), material="Seal", u_seg=10, v_seg=6)
        part.tube(p_sock, p_arm1, 0.007, material="Seal", segments=8, r1=0.006)
        part.tube(p_arm1, p_arm2, 0.006, material="Seal", segments=8, r1=0.005)
        part.tube(p_arm2, p_tip, 0.005, material="Seal", segments=8, r1=0.004)

    # 4. Dynamically-positioned 3D Radome Dielectric Seam Ring cleanly forward of nose-bridge wiper sockets!
    s_wiper_crown = nose_s_for_y_ux(0.56, 0.05)
    s_crown_seam = clamp(s_wiper_crown - 0.16, 0.85, 1.32)
    n_seam = 64
    seam_a = []
    seam_b = []
    for i in range(n_seam):
        th = pi * 0.5 - TAU * i / n_seam
        st = sin(th)
        crown_arch = max(0.0, st) ** 1.45
        s_seam = (s_crown_seam - 0.08) + 0.02 * st + 0.06 * crown_arch
        seam_a.append(hull_surface_point(s_seam - 0.004, th, offset=0.004))
        seam_b.append(hull_surface_point(s_seam + 0.004, th, offset=0.004))
    part.loft([seam_a, seam_b], material="Seal", cap=False, smooth=True, closed_ring=True)


def _build_belly_fairing(part):
    """Sculpted Boeing 737-800 conformal wing-to-body fairing + flush forward ECS ram-air inlets."""
    fairing_table = [
        (11.60, 0.25, -1.75, -1.96),
        (12.80, 1.15, -1.25, -2.06),
        (14.00, 1.82, -0.68, -2.13),
        (15.20, 2.04, -0.34, -2.16),
        (17.50, 2.06, -0.30, -2.17),
        (20.20, 2.04, -0.36, -2.16),
        (22.20, 1.85, -0.72, -2.12),
        (24.00, 1.38, -1.25, -2.05),
        (25.60, 0.72, -1.65, -1.99),
        (26.80, 0.12, -1.88, -1.96),
    ]
    stations = subdivide_stations([r[0] for r in fairing_table], 0.40)
    n_seg = 44
    rings = []
    for s in stations:
        hw, y_top, y_bot = catmull_rom_interp(s, fairing_table)
        hw = max(0.06, hw)
        yc = 0.5 * (y_top + y_bot)
        ry = max(0.05, 0.5 * (y_top - y_bot))
        ring = []
        for i in range(n_seg):
            ang = TAU * i / n_seg
            ca, sa = cos(ang), sin(ang)
            sgn_c = 1.0 if ca >= 0.0 else -1.0
            sgn_s = 1.0 if sa >= 0.0 else -1.0
            if sa < 0.0:
                x_val = hw * sgn_c * (abs(ca) ** 0.78)
                y_val = yc + ry * sgn_s * (abs(sa) ** 0.86)
            else:
                x_val = hw * sgn_c * (abs(ca) ** 0.64)
                y_val = yc + ry * (sa ** 0.92)
            ring.append((x_val, y_val, s))
        rings.append(ring)
    part.loft(rings, material="Porcelain", cap=True, smooth=True)

    for side in (-1, 1):
        scoop_rings = []
        for s_sc, w_sc, h_sc, yc_sc in [
            (13.10, 0.06, 0.020, -2.04),
            (13.55, 0.14, 0.042, -2.08),
            (14.00, 0.16, 0.046, -2.12),
            (14.18, 0.13, 0.030, -2.11),
        ]:
            ring = []
            for j in range(14):
                a = TAU * j / 14
                ring.append((side * 0.68 + w_sc * cos(a), yc_sc + h_sc * sin(a), s_sc))
            scoop_rings.append(ring)
        part.loft(scoop_rings, lambda k: "Rubber" if k == 2 else "Porcelain", cap=True, smooth=True)


def _build_antennas_and_apu(part):
    """Dorsal Wi-Fi Satcom dome (matching ANA JA64AN ref photo), VHF blades & titanium APU exhaust."""
    radome_stations = [
        (22.40, 0.04, 0.015),
        (22.85, 0.28, 0.14),
        (23.55, 0.42, 0.24),
        (24.35, 0.40, 0.23),
        (25.00, 0.26, 0.13),
        (25.45, 0.05, 0.015),
    ]
    rings = []
    for s, w, h in radome_stations:
        _, rt, _, yc = hull_params(s)
        y_base = yc + rt - 0.035
        ring = []
        for i in range(18):
            a = pi * i / 17.0
            ring.append((-w * cos(a), y_base + h * sin(a), s))
        ring.append((w * 0.85, y_base - 0.05, s))
        ring.append((-w * 0.85, y_base - 0.05, s))
        rings.append(ring)
    part.loft(rings, material="Porcelain", cap=True, smooth=True)

    for s_ant, is_top, h_ant, chord_ant in [
        (10.80, True, 0.34, 0.32),
        (17.90, True, 0.30, 0.30),
        (9.20, False, 0.30, 0.30),
        (26.50, False, 0.28, 0.28),
    ]:
        _, rt, rb, yc = hull_params(s_ant)
        y0 = (yc + rt - 0.025) if is_top else (yc - rb + 0.025)
        sgn = 1.0 if is_top else -1.0
        b_rings = []
        for f, sweep, thick, ch in [
            (0.0, 0.00, 0.018, chord_ant),
            (0.55, 0.11, 0.013, chord_ant * 0.72),
            (1.0, 0.21, 0.007, chord_ant * 0.44),
        ]:
            y = y0 + sgn * h_ant * f
            b_rings.append(
                [
                    (0.0, y, s_ant + sweep),
                    (thick, y, s_ant + sweep + ch * 0.35),
                    (0.0, y, s_ant + sweep + ch),
                    (-thick, y, s_ant + sweep + ch * 0.35),
                ]
            )
        part.loft(b_rings, material="Porcelain", flip=(not is_top), cap=True, smooth=False)

    # Brushed-Titanium APU Exhaust Nozzle (tucked flange inside tailcone bulkhead -> ZERO seam jaggies!)
    apu_rings = []
    n_apu = 32
    apu_profile = [
        (38.82, 0.200, 0.235, 0.963, 0.00, "Seal"),
        (38.925, 0.222, 0.258, 0.965, 0.00, "ApuMetal"),
        (39.20, 0.186, 0.212, 0.972, 0.02, "ApuMetal"),
        (39.45, 0.150, 0.168, 0.980, 0.045, "ApuMetal"),
        (39.47, 0.128, 0.142, 0.980, 0.045, "ApuMetal"),
        (39.00, 0.115, 0.128, 0.968, 0.00, "Rubber"),
    ]
    for s, rx_a, ry_a, yc_a, slash, _ in apu_profile:
        apu_rings.append(
            [
                (
                    rx_a * cos(i * TAU / n_apu),
                    yc_a + ry_a * sin(i * TAU / n_apu),
                    s - slash * sin(i * TAU / n_apu),
                )
                for i in range(n_apu)
            ]
        )
    part.loft(
        apu_rings,
        lambda k: apu_profile[k + 1][5],
        cap=False,
        smooth=True,
        sharp_ring_indices=[1, 3, 4],
    )


def build_fuselage(parent):
    """Build complete Boeing 737-800 (39.47 m) fuselage with authentic 2-segment nose & non-mirrored 4K UVs."""
    hull = B737Part("Fuselage")

    # Dense nose sampling clustered around radome tip AND the concave nose-bridge + windshield brow!
    n_nose = 84
    nose_s = [_NOSE_LEN * ((k / float(n_nose)) ** 1.55) for k in range(n_nose + 1)]
    mid_s = subdivide_stations([6.20, 11.50, 19.50, 28.35], 1.15)[1:]
    tail_s = subdivide_stations([r[0] for r in HULL_STATIONS if r[0] >= 28.35], 0.34)[1:]
    all_s = nose_s + mid_s + tail_s

    n_circ = 64
    rings = []
    for s in all_s:
        ring = []
        for i in range(n_circ):
            theta = pi * 0.5 - TAU * i / n_circ
            ring.append(hull_surface_point(s, theta))
        rings.append(ring)

    hull.loft(
        rings,
        material="Fuselage",
        cap=True,
        smooth=True,
        mapper=lambda poly: fuselage_cylindrical_uv(poly, LENGTH, hull_y_center, y_mid=0.038, y_half=2.050),
    )

    hull_obj = hull.build(parent)

    details = B737Part("FuselageDetails")
    _build_cockpit_windshield(details)
    _build_belly_fairing(details)
    _build_antennas_and_apu(details)
    details.build(parent)

    return hull_obj
