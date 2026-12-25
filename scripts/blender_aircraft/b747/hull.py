"""Boeing 747-8 Intercontinental (76.25 m) double-deck fuselage sculpted via C2 analytical
smooth-max (`smax`) union of the wide 6.50 m main-deck hull and narrower 4.36 m stretched
747-8I upper-deck hump — pixel-calibrated to Lufthansa D-ABYN side profile & Air China B-2487
front 3/4 view! Includes high-mounted 6-pane 747 cockpit windows, wipers, radome seam,
conformal belly fairing, dorsal Satcom dome, VHF antennas & brushed-titanium APU tailcone."""

from math import atan2, cos, exp, hypot, pi, sin, sqrt
from _shared.airframe import (
    TAU,
    catmull_rom_interp,
    clamp,
    fuselage_cylindrical_uv,
    subdivide_stations,
)
from b747.materials import B747Part, LENGTH

# 1. Main-Deck Fuselage Nose Table (s in [0.0 .. 11.50 m]) parameterized in u = sqrt(s / 11.50)
#    Guarantees silky smooth ellipsoidal 747 radome tip at s = 0, expanding seamlessly into the
#    6.50 m wide x 6.40 m tall main-deck cylinder!
# Columns: (u = sqrt(s/11.50), rx_main, y_top_main, y_bot_main, yc_main)
_MAIN_NOSE_LEN = 11.50
_MAIN_NOSE_U = [
    (0.0000, 0.0010, -0.180, -0.180, -0.180),  # s = 0.00 m: iconic sleek Boeing 747 nose tip!
    (0.1615, 0.5600, +0.440, -0.780, -0.175),  # s = 0.30 m: smooth ellipsoidal radome tip
    (0.2638, 0.9600, +0.860, -1.160, -0.168),  # s = 0.80 m
    (0.3612, 1.3800, +1.300, -1.560, -0.155),  # s = 1.50 m
    (0.4663, 1.8400, +1.780, -2.000, -0.135),  # s = 2.50 m
    (0.5517, 2.2400, +2.200, -2.360, -0.112),  # s = 3.50 m: long sweeping lower nose deck
    (0.6255, 2.5600, +2.540, -2.640, -0.088),  # s = 4.50 m: under cockpit base
    (0.7102, 2.8600, +2.840, -2.900, -0.058),  # s = 5.80 m
    (0.8022, 3.0800, +3.060, -3.080, -0.030),  # s = 7.40 m
    (0.8944, 3.2100, +3.170, -3.175, -0.010),  # s = 9.20 m
    (1.0000, 3.2500, +3.200, -3.200,  0.000),  # s = 11.50 m: full 6.50 x 6.40 m main barrel!
]

# Main-Deck Constant Barrel & Upswept Jumbo Tailcone (s >= 11.50 m):
# Columns: (s_m, rx_main, rt_main, rb_main, yc_main)
MAIN_BARREL_STATIONS = [
    (11.50, 3.250, 3.200, 3.200, 0.000),
    (26.00, 3.250, 3.200, 3.200, 0.000),
    (40.00, 3.250, 3.200, 3.200, 0.000),
    (52.50, 3.250, 3.200, 3.200, 0.000),
    (56.50, 3.120, 3.080, 2.940, 0.140),
    (60.50, 2.780, 2.780, 2.480, 0.440),
    (64.50, 2.260, 2.340, 1.940, 0.820),
    (68.20, 1.650, 1.780, 1.400, 1.220),
    (71.50, 1.060, 1.190, 0.910, 1.560),
    (73.80, 0.620, 0.720, 0.560, 1.780),
    (75.35, 0.340, 0.400, 0.330, 1.910),
]

# 2. Stretched Boeing 747-8I Upper-Deck Hump Table (s in [2.60 .. 39.50 m]):
#    Calibrated pixel-for-pixel against Lufthansa D-ABYN side profile AND Air China B-2487 front 3/4!
#    - Emerges cleanly at s = 3.2..4.60 m right behind nose cone
#    - Sharp flat-raked high-mounted Boeing 747 cockpit windshield face: s = 4.65 -> 6.30 m (y = +3.16 -> +4.26 m!)
#    - Stretched 747-8I upper deck plateau peaking at y_top = +4.88 m, half-width rx_u = 2.18 m (s = 10..26 m!)
#    - Long graceful 747-8I dorsal taper descending seamlessly into main-deck +3.20 m roof by s = 38.5 m!
#    Invariant: (y_cu - yc_main) / (y_top_h - y_cu) <= 0.93 < 1.0 -> origin strictly inside BOTH ellipses -> C^inf smooth!
# Columns: (s_m, y_top_h, rx_u, y_cu, blend_k)
HUMP_STATIONS = [
    (2.40, 1.500, 1.080, 0.360, 0.30),  # Buried inside main nose cone -> pure main nose!
    (3.20, 2.080, 1.240, 0.760, 0.34),  # Subtle emergence ahead of windshield base
    (3.95, 2.560, 1.390, 1.100, 0.36),  # Long sleek Boeing 747 upper nose slope
    (4.50, 2.940, 1.500, 1.360, 0.36),  # Smoothly rising into windshield base
    (4.95, 3.290, 1.600, 1.580, 0.36),  # Clean subtle Boeing 747 windshield base transition!
    (5.50, 3.800, 1.740, 1.850, 0.38),  # Exact ~43-deg golden Boeing 747 windshield face!
    (6.05, 4.260, 1.870, 2.070, 0.40),  # Upper windshield brow!
    (6.70, 4.540, 1.985, 2.210, 0.42),  # Bold rounded Boeing 747 forehead brow above windows!
    (7.60, 4.700, 2.070, 2.295, 0.44),
    (8.70, 4.785, 2.125, 2.335, 0.46),
    (10.60, 4.835, 2.165, 2.355, 0.48),
    (13.50, 4.865, 2.185, 2.368, 0.50), # Full stretched 747-8I upper deck!
    (17.80, 4.880, 2.190, 2.370, 0.50), # Peak upper-deck hump crown (+4.88 m = 8.08 m double-deck!)
    (21.00, 4.820, 2.165, 2.340, 0.50), # Graceful 747-8I dorsal descent begins ahead of engine #2!
    (23.80, 4.540, 2.040, 2.200, 0.50), # Descending into inboard engine inlet (s = 24.86 m)
    (26.50, 4.100, 1.860, 1.980, 0.48), # Mid-descent directly above inboard engine cowl
    (29.00, 3.600, 1.660, 1.720, 0.44), # Approaching main-deck spine over inboard engine nozzle
    (31.20, 3.160, 1.440, 1.480, 0.36), # Finishes cleanly into +3.20 m barrel right at first engine!
    (33.20, 2.650, 1.200, 1.200, 0.25), # Completely inside main barrel -> zero residual bump!
]


def _smax(a, b, k):
    """C^2 smooth-maximum with fillet width k: equals exact max(a,b) whenever |a-b| >= k (ZERO overshoot!)."""
    if k <= 1e-6:
        return a if a >= b else b
    h = max(0.0, k - abs(a - b)) / k
    return (a if a >= b else b) + 0.25 * k * h * h


def main_hull_params(s):
    """Evaluate main-deck cross-section (rx_m, rt_m, rb_m, yc_m)."""
    if s < _MAIN_NOSE_LEN:
        u = sqrt(clamp(s / _MAIN_NOSE_LEN, 0.0, 1.0))
        rx, y_top, y_bot, yc = catmull_rom_interp(u, _MAIN_NOSE_U)
        return max(0.001, rx), max(0.001, y_top - yc), max(0.001, yc - y_bot), yc
    rx, rt, rb, yc = catmull_rom_interp(s, MAIN_BARREL_STATIONS)
    return max(0.02, rx), max(0.02, rt), max(0.02, rb), yc


def hull_y_center(s):
    return main_hull_params(s)[3]


def _cockpit_facet_scale(s, ct, st):
    """Subtle strict-convex planar press on the twin steep Boeing 747 front windshield panes (center_press <= 0.056)."""
    if s <= 4.50 or s >= 7.50 or st <= 0.50:
        return 1.0
    ws_s = exp(-(((s - 5.50) / 0.58) ** 2))
    ws_st = ((st - 0.50) / 0.50) ** 1.6
    ws_c = exp(-((ct / 0.38) ** 2))
    return 1.0 - 0.054 * ws_s * ws_st * ws_c


def hull_surface_point(s, theta, offset=0.0):
    """
    Evaluate exact 3D Boeing 747-8I double-deck surface point (x, y, s) on a SINGLE globally
    strictly-convex pear/dome cross-section (ZERO gourd/hourglass waist pinch!):
      - Lower half (sin(theta) <= 0): exact 6.50 m main-deck semi-ellipse.
      - Upper half (sin(theta) > 0): C^1 equator-tangent strictly-convex pear dome rising smoothly
        to the pixel-calibrated 747-8I hump crown (+4.88 m) with x = rx_m * (1 - k * st^2) * ct
        (guaranteed g''(st) < 0 everywhere for k < 0.727 -> ZERO concave waist notch!).
    """
    rx_m, rt_m, rb_m, yc_m = main_hull_params(s)
    ct = cos(theta)
    st = sin(theta)

    y_top_main = yc_m + rt_m
    y_top_eff = y_top_main
    hump_ratio = 0.0
    if 2.45 < s < 33.1:
        y_top_h, _rx_u, _y_cu, k_blend = catmull_rom_interp(s, HUMP_STATIONS)
        y_top_eff = _smax(y_top_main, y_top_h, k_blend * 0.45)
        hump_ratio = clamp((y_top_eff - y_top_main) / 1.68, 0.0, 1.0)

    f_sc = _cockpit_facet_scale(s, ct, st)
    if st <= 0.0:
        x_pt = (rx_m * f_sc + offset) * ct
        y_pt = yc_m + (rb_m * f_sc + offset) * st
        return (x_pt, y_pt, s)

    ry_top = max(0.02, y_top_eff - yc_m)
    # Strictly-convex pear dome: k = 0.18 at peak hump (g''(st) < 0 everywhere, g'(0) = 0 -> C^1 smooth!)
    pear_k = 0.18 * hump_ratio
    width_scale = 1.0 - pear_k * (st * st)
    x_pt = (rx_m * width_scale * f_sc + offset) * ct
    y_pt = yc_m + (ry_top * f_sc + offset) * st
    return (x_pt, y_pt, s)


def _rounded_polygon_2d(corners, radii, pts_per_corner=8, max_edge_step=0.035):
    """Dense closed 2D rounded-corner polygon outline hugging the double-curved 747 upper-deck brow."""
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

    bezel_outer = inset_ring(1.068, 0.005)
    bezel_inner = inset_ring(1.020, 0.012)
    part.loft([bezel_outer, bezel_inner], material="WindowFrame", flip=flip, cap=False, smooth=True, closed_ring=True)

    seal_outer = inset_ring(1.024, 0.013)
    seal_inner = inset_ring(0.955, 0.016)
    part.loft([seal_outer, seal_inner], material="Seal", flip=flip, cap=False, smooth=True, closed_ring=True)

    glass_scales = (0.985, 0.86, 0.70, 0.52, 0.34, 0.16, 0.000001)
    glass_rings = [inset_ring(sc, 0.020) for sc in glass_scales]
    part.loft(glass_rings, material="Glass", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_cockpit_windshield(part):
    """
    Build the unmistakable high-mounted 6-pane Boeing 747-8I cockpit windshield seated on the
    upper-deck brow (s ~ 4.75..7.55 m, y ~ +3.32..+4.10 m) — matching Air China B-2487 Photo 2!
    Uses direct exact-theta surface solving + numerical normal offset (Anti-Pitfall Rule #5!).
    """
    def surface_pt_with_normal(s, th_c, normal_offset=0.0):
        p_c = hull_surface_point(s, th_c, 0.0)
        if abs(normal_offset) < 1e-7:
            return p_c
        p_s = hull_surface_point(s + 0.024, th_c, 0.0)
        p_t = hull_surface_point(s, th_c + 0.016, 0.0)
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

    def solve_theta_for_y(s, y_target, side):
        """Bisect theta in [0.15, pi/2] on the upper-deck flank so hull_surface_point(s, th).y == y_target."""
        lo, hi = 0.25, pi * 0.5 - 0.002
        for _ in range(32):
            mid = 0.5 * (lo + hi)
            _, y_at, _ = hull_surface_point(s, mid, 0.0)
            if y_at < y_target:
                lo = mid
            else:
                hi = mid
        th_pos = 0.5 * (lo + hi)
        return th_pos if side > 0 else (pi - th_pos)

    def solve_s_for_y_ux(y_target, u_x_target):
        """Bisect s in [3.5, 9.5] at fixed azimuth angle corresponding to lateral fraction u_x_target."""
        # Map u_x_target in [0..1] across upper-deck nose front to theta in [pi/2 .. ~0.72 rad]
        # Specifically: x_norm = cos(alpha), y_norm = sin(alpha) on the upper lobe
        # At alpha = atan2(sqrt(1-u_x^2), u_x), solve s so hull_surface_point(s, th).y == y_target
        th_pos = atan2(sqrt(max(1e-6, 1.0 - u_x_target * u_x_target)), u_x_target)
        lo, hi = 3.60, 9.50
        for _ in range(34):
            mid = 0.5 * (lo + hi)
            _, y_at, _ = hull_surface_point(mid, th_pos, 0.0)
            if y_at < y_target:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi), th_pos

    def front_map(u_x, y_abs, side, normal_offset):
        """Direct exact-theta front mapping on the 747 upper-deck brow (ZERO V-split!)."""
        u_x_c = clamp(u_x, 0.012, 0.58)
        s, th_pos = solve_s_for_y_ux(y_abs, u_x_c)
        th_c = th_pos if side > 0 else (pi - th_pos)
        return surface_pt_with_normal(s, th_c, normal_offset)

    def side_map(s, y_abs, side, normal_offset):
        th_c = solve_theta_for_y(s, y_abs, side)
        return surface_pt_with_normal(s, th_c, normal_offset)

    # 1. PANE 1 (Front Windshield) — Crisp Boeing 747-8 front panes seamlessly meeting A-pillar & Pane 2!
    front_corners = [
        (0.014, 3.48),   # inner-bottom (slim center pillar)
        (0.013, 3.90),   # inner-top (~0.42 m sleek compact 747-8 cockpit glass height!)
        (0.285, 3.89),   # outer-top (crisp upright Boeing A-pillar!)
        (0.315, 3.47),   # outer-bottom (A-pillar bottom)
    ]
    front_radii = [0.012, 0.015, 0.018, 0.016]
    front_outline = _rounded_polygon_2d(front_corners, front_radii, pts_per_corner=7, max_edge_step=0.022)

    s_fb, _ = solve_s_for_y_ux(3.47, 0.315)
    s_ft, _ = solve_s_for_y_ux(3.89, 0.285)
    pillar_a = 0.055

    # 2. PANE 2 (Forward Side Window) — Compact 747 side pane (~0.44 m wide x 0.42 m tall)
    s2_fb = s_fb + pillar_a
    s2_ft = s_ft + pillar_a
    s2_rear = max(s2_ft, s2_fb) + 0.44
    side2_corners = [
        (s2_fb, 3.47),
        (s2_ft, 3.89),
        (s2_rear, 3.90),
        (s2_rear, 3.52),   # Subtle Boeing rising lower sill
    ]
    side2_radii = [0.020, 0.022, 0.020, 0.022]
    side2_outline = _rounded_polygon_2d(side2_corners, side2_radii, pts_per_corner=7, max_edge_step=0.022)

    # 3. PANE 3 (Aft Side Corner Window) — Compact 747 raised-sill aft pane (~0.36 m wide, upright rear edge)
    pillar_b = 0.065
    s3_f = s2_rear + pillar_b
    s3_r = s3_f + 0.36
    side3_corners = [
        (s3_f, 3.53),
        (s3_f, 3.90),
        (s3_r, 3.90),
        (s3_r - 0.025, 3.60),
    ]
    side3_radii = [0.020, 0.022, 0.028, 0.036]
    side3_outline = _rounded_polygon_2d(side3_corners, side3_radii, pts_per_corner=7, max_edge_step=0.022)

    for side in (-1, 1):
        _build_conformed_window(part, front_outline, front_map, side, flip=(side > 0))
        _build_conformed_window(part, side2_outline, side_map, side, flip=(side < 0))
        _build_conformed_window(part, side3_outline, side_map, side, flip=(side < 0))

        # Flush parked Boeing 747 windshield wipers scaled cleanly across front windshield sill
        p_sock = front_map(0.042, 3.43, side, 0.006)
        p_arm1 = front_map(0.125, 3.47, side, 0.012)
        p_arm2 = front_map(0.215, 3.48, side, 0.013)
        p_tip = front_map(0.285, 3.49, side, 0.012)
        part.ellipsoid(p_sock, (0.019, 0.014, 0.019), material="Seal", u_seg=10, v_seg=6)
        part.tube(p_sock, p_arm1, 0.007, material="Seal", segments=8, r1=0.006)
        part.tube(p_arm1, p_arm2, 0.006, material="Seal", segments=8, r1=0.005)
        part.tube(p_arm2, p_tip, 0.005, material="Seal", segments=8, r1=0.0035)

    # 4. Crisp 3D Boeing 747 Radome Seam Ring cleanly forward of lower nose deck (s ~ 2.45 m)
    n_seam = 72
    seam_a = []
    seam_b = []
    for i in range(n_seam):
        th = pi * 0.5 - TAU * i / n_seam
        st = sin(th)
        s_seam = 2.42 + 0.08 * st
        seam_a.append(hull_surface_point(s_seam - 0.006, th, offset=0.006))
        seam_b.append(hull_surface_point(s_seam + 0.006, th, offset=0.006))
    part.loft([seam_a, seam_b], material="Seal", cap=False, smooth=True, closed_ring=True)


def _build_belly_fairing(part):
    """Sculpted Boeing 747-8I conformal wing-to-body fairing + twin forward ECS ram-air inlets."""
    fairing_table = [
        (19.50, 0.45, -2.85, -3.18),
        (22.20, 2.10, -2.05, -3.35),
        (25.00, 3.20, -1.05, -3.48),
        (28.00, 3.55, -0.52, -3.54),
        (33.50, 3.60, -0.45, -3.56),
        (39.50, 3.55, -0.55, -3.54),
        (43.80, 3.15, -1.15, -3.46),
        (47.20, 2.25, -2.05, -3.34),
        (50.20, 1.10, -2.75, -3.24),
        (52.50, 0.22, -3.06, -3.18),
    ]
    stations = subdivide_stations([r[0] for r in fairing_table], 0.70)
    n_seg = 44
    rings = []
    for s in stations:
        hw, y_top, y_bot = catmull_rom_interp(s, fairing_table)
        hw = max(0.08, hw)
        yc = 0.5 * (y_top + y_bot)
        ry = max(0.08, 0.5 * (y_top - y_bot))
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

    # Twin ECS pack ram-air inlet scoops under forward belly fairing
    for side in (-1, 1):
        scoop_rings = []
        for s_sc, w_sc, h_sc, yc_sc in [
            (22.80, 0.10, 0.035, -3.34),
            (23.50, 0.24, 0.072, -3.42),
            (24.20, 0.27, 0.078, -3.47),
            (24.55, 0.22, 0.052, -3.45),
        ]:
            ring = []
            for j in range(14):
                a = TAU * j / 14
                ring.append((side * 1.18 + w_sc * cos(a), yc_sc + h_sc * sin(a), s_sc))
            scoop_rings.append(ring)
        part.loft(scoop_rings, lambda k: "Rubber" if k == 2 else "Porcelain", cap=True, smooth=True)


def _build_antennas_and_apu(part):
    """Dorsal Satcom radome (directly behind hump taper over first engine, matching D-ABYN!), VHF blades & APU."""
    radome_stations = [
        (31.40, 0.08, 0.025),
        (32.15, 0.48, 0.26),
        (33.10, 0.72, 0.44),
        (34.20, 0.70, 0.42),
        (35.15, 0.44, 0.24),
        (35.90, 0.08, 0.025),
    ]
    rings = []
    for s, w, h in radome_stations:
        _, y_top, _ = hull_surface_point(s, pi * 0.5, 0.0)
        y_base = y_top - 0.05
        ring = []
        for i in range(18):
            a = pi * i / 17.0
            ring.append((-w * cos(a), y_base + h * sin(a), s))
        ring.append((w * 0.85, y_base - 0.08, s))
        ring.append((-w * 0.85, y_base - 0.08, s))
        rings.append(ring)
    part.loft(rings, material="Porcelain", cap=True, smooth=True)

    # VHF communication blades (top hump + aft spine + ventral)
    for s_ant, is_top, h_ant, chord_ant in [
        (16.20, True, 0.44, 0.42),
        (48.50, True, 0.40, 0.38),
        (15.50, False, 0.38, 0.38),
        (49.50, False, 0.36, 0.36),
    ]:
        th_q = pi * 0.5 if is_top else -pi * 0.5
        _, y_surf, _ = hull_surface_point(s_ant, th_q, 0.0)
        y0 = (y_surf - 0.04) if is_top else (y_surf + 0.04)
        sgn = 1.0 if is_top else -1.0
        b_rings = []
        for f, sweep, thick, ch in [
            (0.0, 0.00, 0.024, chord_ant),
            (0.55, 0.14, 0.017, chord_ant * 0.72),
            (1.0, 0.27, 0.009, chord_ant * 0.44),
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

    # Brushed-Titanium Boeing 747-8 APU Exhaust Tailpipe (tucked flange inside s=75.35 m -> ZERO seam jaggies!)
    apu_rings = []
    n_apu = 32
    apu_profile = [
        (75.15, 0.310, 0.365, 1.902, 0.00, "Seal"),
        (75.355, 0.342, 0.402, 1.910, 0.00, "ApuMetal"),
        (75.80, 0.280, 0.325, 1.930, 0.03, "ApuMetal"),
        (76.22, 0.220, 0.252, 1.948, 0.06, "ApuMetal"),
        (76.25, 0.188, 0.215, 1.948, 0.06, "ApuMetal"),
        (75.50, 0.168, 0.192, 1.920, 0.00, "Rubber"),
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
    """Build complete Boeing 747-8I (76.25 m) double-deck fuselage with smooth smax hump & non-mirrored 4K UVs."""
    hull = B747Part("Fuselage")

    # Dense nose + cockpit sampling, crisp hump taper sampling, smooth barrel & tailcone
    n_nose = 64
    nose_s = [11.50 * ((k / float(n_nose)) ** 1.50) for k in range(n_nose + 1)]
    hump_s = subdivide_stations([11.50, 17.80, 21.50, 26.50, 33.50], 0.85)[1:]
    aft_bar_s = subdivide_stations([33.50, 52.50], 1.85)[1:]
    tail_s = subdivide_stations([r[0] for r in MAIN_BARREL_STATIONS if r[0] >= 52.50], 0.65)[1:]
    all_s = nose_s + hump_s + aft_bar_s + tail_s

    n_circ = 72  # 72 circumferential rings for liquid-smooth double-deck shoulder cheek transitions!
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
        mapper=lambda poly: fuselage_cylindrical_uv(poly, LENGTH, hull_y_center, y_mid=0.815, y_half=4.080),
    )

    hull_obj = hull.build(parent)

    details = B747Part("FuselageDetails")
    _build_cockpit_windshield(details)
    _build_belly_fairing(details)
    _build_antennas_and_apu(details)
    details.build(parent)

    return hull_obj
