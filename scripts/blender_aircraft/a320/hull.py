"""Airbus A320neo (37.57 m) fuselage with pixel-calibrated Type II rounded Airbus dolphin nose
(measured directly from StarFlyer JA31MC telephoto side profile), 6-pane Airbus A320 horizontal-sill
+ rear-notched cockpit windows, smooth circular-oval 3.95x4.14 m barrel, conformal belly fairing,
dorsal Wi-Fi Satcom dome, VHF blades & conical Airbus APU tailcone."""

from math import atan2, cos, exp, hypot, pi, sin, sqrt
from _shared.airframe import (
    TAU,
    catmull_rom_interp,
    clamp,
    fuselage_cylindrical_uv,
    subdivide_stations,
)
from a320.materials import A320Part, LENGTH

# Constant Barrel & Upswept Airbus A320 Tailcone Stations (s >= 6.20 m):
# Calibrated directly against JA31MC side profile (tailcone sweeps smoothly up to APU apex at s=37.57, y=+0.80!)
# Columns: (s_meters, half_width_rx, half_height_top, half_height_bot, y_center)
HULL_STATIONS = [
    (6.20, 1.975, 2.090, 2.050, 0.000),
    (11.50, 1.975, 2.090, 2.050, 0.000),
    (19.00, 1.975, 2.090, 2.050, 0.000),
    (25.20, 1.975, 2.090, 2.050, 0.000),
    (27.00, 1.920, 2.025, 1.880, 0.065),
    (29.00, 1.750, 1.860, 1.600, 0.180),
    (31.00, 1.475, 1.610, 1.320, 0.320),
    (33.00, 1.135, 1.290, 1.020, 0.480),
    (34.80, 0.785, 0.945, 0.715, 0.620),
    (36.10, 0.490, 0.610, 0.455, 0.715),
    (36.95, 0.280, 0.355, 0.275, 0.768),
    (37.26, 0.195, 0.240, 0.200, 0.785),
]

_NOSE_LEN = 6.20
_NOSE_Y_TIP = -0.620

# Pixel-Calibrated Airbus A320neo Nose Control Table (StarFlyer JA31MC telephoto datum!):
#   - Low, blunt, full Airbus radome tip at y_tip = -0.620 m (just ~20 cm above black/white cheatline!)
#   - Segment 1 (Rounded Airbus Radome, s = 0.00..1.30 m): Full blunt round dome rising cleanly to +0.460 m!
#   - Crisp Airbus windshield-base break at s = 1.30..1.45 m transitioning into flat-raked ~43 deg windshield!
#   - Segment 2 (Flat-Raked A320 Windshield, s = 1.45..2.20 m): Straight face rising cleanly to +1.20 m brow!
#   - Segment 3 (Smooth High-Crown Forehead, s = 2.20..6.20 m): Sweeps gracefully past Door 1 (s = 4.6..5.55 m)
#     into full +2.090 m crown at s = 6.20 m with exact C1 tangent!
# Columns: (u = sqrt(s/6.20), rx, y_top, y_bot, y_center)
_NOSE_U_TABLE = [
    (0.0000, 0.0006, -0.620, -0.620, -0.620),  # s = 0.000 m: low rounded Airbus A320neo nose tip!
    (0.1270, 0.3250, -0.322, -0.960, -0.620),  # s = 0.100 m: full blunt Airbus ellipsoidal radome tip
    (0.2008, 0.5150, -0.122, -1.115, -0.615),  # s = 0.250 m
    (0.2694, 0.6950, +0.045, -1.255, -0.600),  # s = 0.450 m
    (0.3360, 0.8650, +0.185, -1.375, -0.580),  # s = 0.700 m
    (0.4016, 1.0300, +0.365, -1.490, -0.550),  # s = 1.000 m: smooth full rounded upper radome shoulder
    (0.4579, 1.1750, +0.500, -1.575, -0.515),  # s = 1.300 m: SMOOTH AIRBUS WINDSHIELD BASE BREAK!
    (0.5080, 1.3100, +0.735, -1.655, -0.470),  # s = 1.600 m: straight flat-raked A320 windshield face
    (0.5462, 1.4150, +0.955, -1.720, -0.425),  # s = 1.850 m
    (0.5820, 1.5050, +1.155, -1.778, -0.375),  # s = 2.100 m: upper windshield brow!
    (0.6157, 1.5850, +1.320, -1.828, -0.325),  # s = 2.350 m: graceful rounded brow transition
    (0.6538, 1.6700, +1.475, -1.875, -0.270),  # s = 2.650 m
    (0.6956, 1.7500, +1.630, -1.918, -0.215),  # s = 3.000 m: high smooth Airbus forehead
    (0.7460, 1.8350, +1.772, -1.958, -0.155),  # s = 3.450 m
    (0.8032, 1.9050, +1.885, -1.995, -0.095),  # s = 4.000 m
    (0.8660, 1.9500, +1.975, -2.025, -0.045),  # s = 4.650 m: leading edge of Door 1
    (0.9333, 1.9700, +2.052, -2.044, -0.012),  # s = 5.400 m: over Door 1 aft edge
    (1.0000, 1.9750, +2.090, -2.050,  0.000),  # s = 6.200 m: exact C1 tangent into full 4.14 m barrel!
]


def hull_params(s):
    """Evaluate exact Airbus A320neo cross-section (rx, rt, rb, yc) with pixel-calibrated Type II nose."""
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
    Controlled strict-convex Airbus A320 flat-faceted front windshield plane & subtle A-pillar crispness:
      - Strictly zero flattening on the blunt round radome (s <= 1.05 m).
      - Center press <= 0.070 keeps strict convexity (Anti-Pitfall Rule #5: ZERO saddle concavity!).
    """
    if s >= 4.2 or s <= 1.05 or st <= 0.0:
        return 1.0
    ws_s_env = exp(-(((s - 1.78) / 0.54) ** 2))
    ws_st_env = st ** 1.90
    ws_center = exp(-((ct / 0.56) ** 2))
    center_press = 0.068 * ws_s_env * ws_st_env * ws_center

    sh_env = exp(-(((s - 2.00) / 0.88) ** 2)) * (st ** 1.2)
    c4 = 8.0 * (ct ** 4) - 8.0 * (ct ** 2) + 1.0
    shoulder_crisp = 0.009 * sh_env * c4

    return 1.0 - center_press - shoulder_crisp


def hull_surface_point(s, theta, offset=0.0):
    rx, rt, rb, yc = hull_params(s)
    ct = cos(theta)
    st = sin(theta)
    ry = rt if st >= 0.0 else rb
    # Airbus A320 has a clean smooth oval-circular cross-section (no Boeing 737 double-bubble waist!)
    f_sc = _nose_facet_radial_scale(s, ct, st)
    return ((rx * f_sc + offset) * ct, yc + (ry * f_sc + offset) * st, s)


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

    bezel_outer = inset_ring(1.068, 0.004)
    bezel_inner = inset_ring(1.020, 0.010)
    part.loft([bezel_outer, bezel_inner], material="WindowFrame", flip=flip, cap=False, smooth=True, closed_ring=True)

    seal_outer = inset_ring(1.024, 0.011)
    seal_inner = inset_ring(0.955, 0.013)
    part.loft([seal_outer, seal_inner], material="Seal", flip=flip, cap=False, smooth=True, closed_ring=True)

    glass_scales = (0.985, 0.86, 0.70, 0.52, 0.34, 0.16, 0.000001)
    glass_rings = [inset_ring(sc, 0.016) for sc in glass_scales]
    part.loft(glass_rings, material="Glass", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_cockpit_windshield(part):
    """
    Build the unmistakable 6-pane Airbus A320neo cockpit windshield seated cleanly on the flat-raked
    windshield plane (s ~ 1.42..2.18 m), calibrated directly to StarFlyer JA31MC:
      - Pane 1 (Front): Tall, generous Airbus rectangular-trapezoid front pane (y = 0.60..1.12 m).
      - Pane 2 (Side Sliding): Classic Airbus HORIZONTAL LOWER SILL (y = 0.60..1.12 m — NOT Boeing's sloped sill!).
      - Pane 3 (Aft Side Fixed): Signature Airbus A320 NOTCHED / CHAMFERED REAR-BOTTOM CORNER (5-vertex polygon!).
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
        """Direct exact-theta front mapping (Anti-Pitfall Rule #5: ZERO u_x inversion V-split!)."""
        u_x_c = clamp(u_x, 0.008, 0.92)
        u_y_c = (1.0 - u_x_c * u_x_c) ** 0.5
        s = nose_s_for_y_ux(y_abs, u_x_c)
        th_c = atan2(u_y_c, side * u_x_c)
        return surface_pt_with_normal(s, th_c, normal_offset)

    # 1. PANE 1 (Front Windshield) — Generous Airbus A320 horizontal-sill pane (y = 0.60..1.12 m, well below Door 1 top +1.76 m!)
    front_corners = [
        (0.036, 0.61),   # inner-bottom (cleanly above radome break at s ~ 1.44 m!)
        (0.032, 1.12),   # inner-top (right below brow!)
        (0.575, 1.11),   # outer-top (A-pillar top)
        (0.640, 0.60),   # outer-bottom (A-pillar bottom)
    ]
    front_radii = [0.026, 0.030, 0.032, 0.028]
    front_outline = _rounded_polygon_2d(front_corners, front_radii, pts_per_corner=7, max_edge_step=0.025)

    s_fb = nose_s_for_y_ux(0.60, 0.640)
    s_ft = nose_s_for_y_ux(1.11, 0.575)
    pillar_a = 0.085

    # 2. PANE 2 (Forward Side Sliding Window) — Unmistakable Airbus HORIZONTAL LOWER SILL (y = 0.60..1.11 m)!
    s2_fb = s_fb + pillar_a
    s2_ft = s_ft + pillar_a
    s2_rear = max(s2_ft, s2_fb) + 0.44
    side2_corners = [
        (s2_fb, 0.60),   # front-bottom
        (s2_ft, 1.11),   # front-top (parallel to A-pillar)
        (s2_rear, 1.11), # rear-top
        (s2_rear, 0.60), # rear-bottom — signature Airbus level horizontal lower sill!
    ]
    side2_radii = [0.028, 0.032, 0.028, 0.028]
    side2_outline = _rounded_polygon_2d(side2_corners, side2_radii, pts_per_corner=7, max_edge_step=0.026)

    # 3. PANE 3 (Aft Side Fixed Window) — Signature Airbus A320 5-corner NOTCHED rear-bottom cutout!
    pillar_b = 0.075
    s3_f = s2_rear + pillar_b
    s3_r = s3_f + 0.52
    side3_corners = [
        (s3_f, 0.60),           # front-bottom (continues level Airbus sill)
        (s3_f, 1.11),           # front-top
        (s3_r, 1.11),           # rear-top (level top + upright aft edge)
        (s3_r, 0.77),           # rear-mid (above Airbus aft-bottom diagonal notch!)
        (s3_f + 0.22, 0.60),    # bottom-mid notch knee!
    ]
    side3_radii = [0.028, 0.030, 0.038, 0.038, 0.035]
    side3_outline = _rounded_polygon_2d(side3_corners, side3_radii, pts_per_corner=7, max_edge_step=0.026)

    for side in (-1, 1):
        _build_conformed_window(part, front_outline, front_map, side, flip=(side > 0))
        _build_conformed_window(part, side2_outline, nose_pt_from_sy, side, flip=(side < 0))
        _build_conformed_window(part, side3_outline, nose_pt_from_sy, side, flip=(side < 0))

        # Authentic parked Airbus A320 wipers tucked flush along windshield lower sill
        p_sock = front_map(0.08, 0.56, side, 0.006)
        p_arm1 = front_map(0.24, 0.60, side, 0.013)
        p_arm2 = front_map(0.42, 0.62, side, 0.015)
        p_tip = front_map(0.55, 0.63, side, 0.014)
        part.ellipsoid(p_sock, (0.020, 0.014, 0.020), material="Seal", u_seg=10, v_seg=6)
        part.tube(p_sock, p_arm1, 0.007, material="Seal", segments=8, r1=0.006)
        part.tube(p_arm1, p_arm2, 0.006, material="Seal", segments=8, r1=0.005)
        part.tube(p_arm2, p_tip, 0.005, material="Seal", segments=8, r1=0.004)

    # 4. Dynamically-positioned 3D Airbus Radome Seam Ring cleanly forward of wiper sockets!
    s_wiper_crown = nose_s_for_y_ux(0.50, 0.05)
    s_crown_seam = clamp(s_wiper_crown - 0.16, 0.80, 1.24)
    n_seam = 64
    seam_a = []
    seam_b = []
    for i in range(n_seam):
        th = pi * 0.5 - TAU * i / n_seam
        st = sin(th)
        crown_arch = max(0.0, st) ** 1.40
        s_seam = (s_crown_seam - 0.08) + 0.02 * st + 0.06 * crown_arch
        seam_a.append(hull_surface_point(s_seam - 0.004, th, offset=0.004))
        seam_b.append(hull_surface_point(s_seam + 0.004, th, offset=0.004))
    part.loft([seam_a, seam_b], material="Seal", cap=False, smooth=True, closed_ring=True)


def _build_belly_fairing(part):
    """Prominent sculpted Airbus A320neo conformal wing-to-body fairing + twin forward ECS ram-air scoops."""
    fairing_table = [
        (10.50, 0.28, -1.80, -2.04),
        (11.80, 1.24, -1.25, -2.16),
        (13.20, 1.96, -0.68, -2.24),
        (14.50, 2.15, -0.34, -2.28),
        (16.80, 2.17, -0.30, -2.29),
        (19.40, 2.14, -0.36, -2.28),
        (21.40, 1.92, -0.76, -2.23),
        (23.10, 1.38, -1.30, -2.15),
        (24.50, 0.68, -1.72, -2.08),
        (25.60, 0.12, -1.94, -2.04),
    ]
    stations = subdivide_stations([r[0] for r in fairing_table], 0.38)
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

    # Twin Airbus A320 belly pack ram-air inlet scoops
    for side in (-1, 1):
        scoop_rings = []
        for s_sc, w_sc, h_sc, yc_sc in [
            (12.20, 0.06, 0.022, -2.14),
            (12.65, 0.15, 0.044, -2.19),
            (13.10, 0.17, 0.048, -2.23),
            (13.30, 0.14, 0.032, -2.22),
        ]:
            ring = []
            for j in range(14):
                a = TAU * j / 14
                ring.append((side * 0.72 + w_sc * cos(a), yc_sc + h_sc * sin(a), s_sc))
            scoop_rings.append(ring)
        part.loft(scoop_rings, lambda k: "Rubber" if k == 2 else "Porcelain", cap=True, smooth=True)


def _build_antennas_and_apu(part):
    """Dorsal Wi-Fi Satcom dome (exact StarFlyer JA31MC s = 24.6..27.0 m), VHF blades & conical Airbus APU."""
    radome_stations = [
        (24.55, 0.04, 0.015),
        (24.95, 0.30, 0.18),
        (25.45, 0.45, 0.34),
        (26.05, 0.44, 0.33),
        (26.60, 0.28, 0.17),
        (27.05, 0.05, 0.015),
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

    # VHF communication blades matching StarFlyer JA31MC reference photo!
    for s_ant, is_top, h_ant, chord_ant in [
        (5.62, True, 0.34, 0.30),    # Forward VHF blade right behind Door 1!
        (21.45, True, 0.28, 0.28),   # Mid-aft VHF blade behind wing!
        (8.80, False, 0.28, 0.28),   # Forward ventral VHF
        (24.80, False, 0.26, 0.26),  # Aft ventral VHF
    ]:
        _, rt, rb, yc = hull_params(s_ant)
        y0 = (yc + rt - 0.025) if is_top else (yc - rb + 0.025)
        sgn = 1.0 if is_top else -1.0
        b_rings = []
        for f, sweep, thick, ch in [
            (0.0, 0.00, 0.018, chord_ant),
            (0.55, 0.10, 0.013, chord_ant * 0.72),
            (1.0, 0.19, 0.007, chord_ant * 0.44),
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

    # Brushed-Titanium Airbus A320 Conical APU Exhaust (tucked flange inside s=37.26 m bulkhead -> ZERO seam jaggies!)
    apu_rings = []
    n_apu = 32
    apu_profile = [
        (37.18, 0.175, 0.215, 0.782, 0.00, "Seal"),
        (37.265, 0.196, 0.240, 0.785, 0.00, "ApuMetal"),
        (37.44, 0.155, 0.185, 0.793, 0.015, "ApuMetal"),
        (37.56, 0.120, 0.138, 0.798, 0.030, "ApuMetal"),
        (37.57, 0.100, 0.115, 0.798, 0.030, "ApuMetal"),
        (37.22, 0.090, 0.102, 0.785, 0.00, "Rubber"),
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
    """Build complete Airbus A320neo (37.57 m) fuselage with calibrated Type II nose & non-mirrored 4K UVs."""
    hull = A320Part("Fuselage")

    # Dense nose sampling clustered around blunt radome tip & windshield-base break
    n_nose = 84
    nose_s = [_NOSE_LEN * ((k / float(n_nose)) ** 1.55) for k in range(n_nose + 1)]
    mid_s = subdivide_stations([6.20, 11.50, 19.00, 25.20], 1.10)[1:]
    tail_s = subdivide_stations([r[0] for r in HULL_STATIONS if r[0] >= 25.20], 0.34)[1:]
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
        mapper=lambda poly: fuselage_cylindrical_uv(poly, LENGTH, hull_y_center, y_mid=0.013, y_half=2.110),
    )

    hull_obj = hull.build(parent)

    details = A320Part("FuselageDetails")
    _build_cockpit_windshield(details)
    _build_belly_fairing(details)
    _build_antennas_and_apu(details)
    details.build(parent)

    return hull_obj
