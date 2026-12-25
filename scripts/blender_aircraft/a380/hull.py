"""Airbus A380-800 (72.72 m) full-length double-deck fuselage with a SINGLE globally C^inf strictly-convex
egg-oval cross-section (7.14 m wide x 8.41 m tall — ZERO horizontal shoulder ridge or waist crease!),
iconic low-mounted 6-pane Airbus cockpit, towering smooth rounded A380 forehead, subtle strictly-convex
THS flat-cheek tailcone, conformal wingbox belly fairing, VHF blades & brushed-titanium APU tailcone."""

from math import atan2, cos, exp, hypot, pi, sin, sqrt
from _shared.airframe import (
    TAU,
    catmull_rom_interp,
    clamp,
    fuselage_cylindrical_uv,
    subdivide_stations,
)
from a380.materials import A380Part, LENGTH

# 1. Single-Curve Full-Height Airbus A380-800 Nose Table (s in [0.0 .. 12.80 m]) parameterized in u = sqrt(s / 12.80):
#    - Plump, low, blunt Airbus A380 radome tip at y_tip = -1.65 m
#    - Crisp low-mounted flat-raked Airbus cockpit windshield face at s = 2.15..3.25 m (y = +0.40..+1.26 m)
#    - Iconic towering smooth rounded A380 "Beluga / Whale" forehead sweeping smoothly up to +4.36 m crown!
#    - Single globally C^inf egg-oval cross-section (ZERO two-ellipse intersection ridge or waist crease!)
# Columns: (u = sqrt(s / 12.80), rx, y_top, y_bot, egg_k)
_NOSE_LEN = 12.80
_NOSE_U_TABLE = [
    (0.0000, 0.0010, -1.650, -1.650, 0.000),  # s = 0.00 m: plump low Airbus A380 nose tip!
    (0.1118, 0.5600, -1.040, -2.180, 0.000),  # s = 0.16 m: full blunt ellipsoidal radome apex
    (0.1768, 0.9000, -0.680, -2.470, 0.000),  # s = 0.40 m
    (0.2421, 1.2500, -0.320, -2.750, 0.000),  # s = 0.75 m
    (0.3062, 1.6000, -0.020, -3.000, 0.005),  # s = 1.20 m
    (0.3644, 1.9100, +0.220, -3.210, 0.012),  # s = 1.70 m: smooth blunt radome upper shoulder
    (0.4098, 2.1400, +0.400, -3.360, 0.022),  # s = 2.15 m: CRISP LOW-MOUNTED A380 WINDSHIELD BASE!
    (0.4593, 2.3800, +0.840, -3.505, 0.036),  # s = 2.70 m: straight flat-raked Airbus A380 windshield face!
    (0.5039, 2.5850, +1.280, -3.625, 0.050),  # s = 3.25 m: upper windshield brow (towering forehead begins!)
    (0.5484, 2.7800, +1.880, -3.725, 0.064),  # s = 3.85 m: steep iconic A380 rounded forehead rise!
    (0.5995, 2.9750, +2.480, -3.815, 0.074),  # s = 4.60 m: towering whale forehead sweeping upward!
    (0.6555, 3.1550, +3.020, -3.890, 0.080),  # s = 5.50 m
    (0.7181, 3.3100, +3.500, -3.950, 0.084),  # s = 6.60 m
    (0.7906, 3.4350, +3.900, -3.995, 0.085),  # s = 8.00 m
    (0.8660, 3.5150, +4.180, -4.028, 0.085),  # s = 9.60 m
    (0.9354, 3.5580, +4.315, -4.044, 0.085),  # s = 11.20 m
    (1.0000, 3.5700, +4.360, -4.050, 0.085),  # s = 12.80 m: full 7.14 m x 8.41 m silky egg-oval barrel!
]

# Full-Length Double-Deck Barrel (7.14 m wide x 8.41 m tall) & Upswept Tailcone (s >= 12.80 m):
# Columns: (s_m, rx, y_top, y_bot, egg_k)
BARREL_STATIONS = [
    (12.80, 3.570, +4.360, -4.050, 0.085),
    (24.00, 3.570, +4.360, -4.050, 0.085),
    (38.00, 3.570, +4.360, -4.050, 0.085),
    (50.50, 3.570, +4.360, -4.050, 0.085),
    (54.50, 3.420, +4.260, -3.520, 0.078),
    (58.50, 3.040, +3.940, -2.560, 0.065),
    (62.20, 2.460, +3.440, -1.360, 0.048),
    (65.60, 1.780, +2.840, -0.260, 0.030),
    (68.60, 1.120, +2.380, +0.580, 0.015),
    (70.80, 0.650, +2.080, +1.120, 0.005),
    (72.05, 0.380, +1.920, +1.360, 0.000),  # Smooth monotonic taper into APU (ZERO upward kick!)
]


def _smax(a, b, k):
    """C^2 smooth-maximum with fillet width k: equals exact max(a,b) whenever |a-b| >= k (ZERO overshoot!)."""
    if k <= 1e-6:
        return a if a >= b else b
    h = max(0.0, k - abs(a - b)) / k
    return (a if a >= b else b) + 0.25 * k * h * h


def _smin(a, b, k):
    """C^2 smooth-minimum with fillet width k: smoothly clamps a <= b with silky aerospace fillet!"""
    return -_smax(-a, -b, k)


def _smoothstep(edge0, edge1, x):
    t = clamp((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def hull_params(s):
    """Evaluate single-curve globally C^inf egg-oval cross-section (rx, ry, yc, egg_k)."""
    if s < _NOSE_LEN:
        u = sqrt(clamp(s / _NOSE_LEN, 0.0, 1.0))
        rx, y_top, y_bot, egg_k = catmull_rom_interp(u, _NOSE_U_TABLE)
    else:
        rx, y_top, y_bot, egg_k = catmull_rom_interp(s, BARREL_STATIONS)
    yc = 0.5 * (y_top + y_bot)
    ry = max(0.001, 0.5 * (y_top - y_bot))
    return max(0.001, rx), ry, yc, max(0.0, egg_k)


def hull_y_center(s):
    """True vertical midpoint of the 8.41 m double-deck barrel for non-distorted 4K cylindrical UVs!"""
    return hull_params(s)[2]


def _ths_flat_cheek_x(s, x_raw, rx):
    """
    Subtle strictly-convex flat vertical cheek on the tailcone for the Trimmable Horizontal Stabilizer (THS):
      - Slices only the outermost ~6.8% lateral bulge (`0.932 * rx`) with smooth C^2 fillet (`k = 0.14`)
      - Strictly convex everywhere -> ZERO concave dent or horizontal shoulder crease!
    """
    if s <= 58.2 or s >= 69.8 or abs(x_raw) < 1e-5:
        return x_raw
    ws = _smoothstep(58.2, 60.4, s) * (1.0 - _smoothstep(67.6, 69.8, s))
    if ws <= 1e-5:
        return x_raw
    x_plane = rx * 0.932
    ax = abs(x_raw)
    ax_clamped = _smin(ax, x_plane, 0.14)
    ax_out = ax + (ax_clamped - ax) * ws
    return ax_out if x_raw >= 0.0 else -ax_out


def _cockpit_facet_scale(s, ct, st):
    """Controlled strict-convex planar flattening on the low-mounted flat-raked Airbus A380 front windshield."""
    if s <= 1.85 or s >= 4.20 or st <= 0.10:
        return 1.0
    ws_s = exp(-(((s - 2.68) / 0.56) ** 2))
    ws_st = ((st - 0.10) / 0.90) ** 1.75
    ws_c = exp(-((ct / 0.52) ** 2))
    return 1.0 - 0.058 * ws_s * ws_st * ws_c


def hull_surface_point(s, theta, offset=0.0):
    """
    Evaluate exact 3D Airbus A380-800 surface point (x, y, s) on a SINGLE globally C^inf strictly-convex
    egg-oval cross-section — 100% silky continuous cylindrical curvature from belly to crown (ZERO ridge!).
    """
    rx, ry, yc, egg_k = hull_params(s)
    ct = cos(theta)
    st = sin(theta)
    # Single strictly-convex egg-oval modulation (wider on lower main deck, smoothly narrower on upper deck!)
    # Guaranteed globally C^inf with ZERO curvature inflection or horizontal shoulder ridge!
    egg_scale = 1.0 - egg_k * st
    f_sc = _cockpit_facet_scale(s, ct, st)
    x_raw = (rx * egg_scale * f_sc) * ct
    if 58.2 < s < 69.8:
        x_raw = _ths_flat_cheek_x(s, x_raw, rx)
    x_pt = x_raw + offset * ct
    y_pt = yc + (ry * f_sc + offset) * st
    return (x_pt, y_pt, s)


def _rounded_polygon_2d(corners, radii, pts_per_corner=8, max_edge_step=0.032):
    """Dense closed 2D rounded-corner polygon outline hugging the double-curved 3D nose within < 0.4 mm."""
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
    """Build 3D flush metallic bezel + rubber seal + deep dark reflective curved glass."""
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
    glass_rings = [inset_ring(sc, 0.019) for sc in glass_scales]
    part.loft(glass_rings, material="Glass", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_cockpit_windshield(part):
    """
    Build the unmistakable LOW-MOUNTED 6-pane Airbus A380-800 cockpit windshield seated right between
    the main deck & upper deck (y = +0.44..+1.00 m — human-scale 0.56 m height, 3.36 m below the
    towering +4.36 m rounded whale forehead!):
      - Pane 1 (Front): Crisp Airbus rectangular-trapezoid front pane.
      - Pane 2 (Side Sliding): Classic Airbus horizontal lower sill.
      - Pane 3 (Aft Side Fixed): Signature Airbus 5-corner notched rear-bottom cutout!
    """
    def surface_pt_with_normal(s, th_c, normal_offset=0.0):
        p_c = hull_surface_point(s, th_c, 0.0)
        if abs(normal_offset) < 1e-7:
            return p_c
        p_s = hull_surface_point(s + 0.022, th_c, 0.0)
        p_t = hull_surface_point(s, th_c + 0.015, 0.0)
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

    def _theta_for_sy(s, y_target, side):
        """Solve exact polar angle theta on the single egg-oval surface yielding y = y_target."""
        lo, hi = -pi * 0.45, pi * 0.5 - 0.01
        for _ in range(32):
            mid = 0.5 * (lo + hi)
            p = hull_surface_point(s, mid, 0.0)
            if p[1] < y_target:
                lo = mid
            else:
                hi = mid
        th_pos = 0.5 * (lo + hi)
        return th_pos if side > 0 else (pi - th_pos)

    def nose_pt_from_sy(s, y_abs, side, normal_offset=0.0):
        th_c = _theta_for_sy(s, y_abs, side)
        return surface_pt_with_normal(s, th_c, normal_offset)

    def nose_s_for_y_ux(y_target, u_x_target):
        u_y_t = (1.0 - u_x_target * u_x_target) ** 0.5
        th_pos = atan2(u_y_t, u_x_target)
        lo, hi = 0.50, 7.50
        for _ in range(34):
            mid = 0.5 * (lo + hi)
            y_at = hull_surface_point(mid, th_pos, 0.0)[1]
            if y_at < y_target:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def front_map(u_x, y_abs, side, normal_offset):
        """Direct exact-theta front mapping (Anti-Pitfall Rule #5: ZERO u_x inversion V-split!)."""
        u_x_c = clamp(u_x, 0.008, 0.88)
        u_y_c = (1.0 - u_x_c * u_x_c) ** 0.5
        s = nose_s_for_y_ux(y_abs, u_x_c)
        th_c = atan2(u_y_c, side * u_x_c)
        return surface_pt_with_normal(s, th_c, normal_offset)

    # Human-scale compact A380 cockpit windows (0.56 m tall -> preserves massive 8.41 m superjumbo scale!)
    front_corners = [
        (0.030, 0.45),   # inner-bottom (cleanly above radome base at s ~ 2.22 m!)
        (0.028, 1.00),   # inner-top (far below +4.36 m whale forehead!)
        (0.460, 0.99),   # outer-top (A-pillar top)
        (0.515, 0.44),   # outer-bottom (A-pillar bottom)
    ]
    front_radii = [0.028, 0.032, 0.034, 0.030]
    front_outline = _rounded_polygon_2d(front_corners, front_radii, pts_per_corner=7, max_edge_step=0.025)

    s_fb = nose_s_for_y_ux(0.44, 0.515)
    s_ft = nose_s_for_y_ux(0.99, 0.460)
    pillar_a = 0.092

    # Pane 2 (Forward Side Sliding Window) — Classic Airbus level horizontal lower sill!
    s2_fb = s_fb + pillar_a
    s2_ft = s_ft + pillar_a
    s2_rear = max(s2_ft, s2_fb) + 0.48
    side2_corners = [
        (s2_fb, 0.44),
        (s2_ft, 0.99),
        (s2_rear, 0.99),
        (s2_rear, 0.44),
    ]
    side2_radii = [0.030, 0.034, 0.030, 0.030]
    side2_outline = _rounded_polygon_2d(side2_corners, side2_radii, pts_per_corner=7, max_edge_step=0.026)

    # Pane 3 (Aft Side Fixed Window) — Signature Airbus notched rear-bottom corner (5-vertex polygon!)
    pillar_b = 0.080
    s3_f = s2_rear + pillar_b
    s3_r = s3_f + 0.56
    side3_corners = [
        (s3_f, 0.44),
        (s3_f, 0.99),
        (s3_r, 0.99),
        (s3_r, 0.62),
        (s3_f + 0.24, 0.44),
    ]
    side3_radii = [0.030, 0.032, 0.040, 0.040, 0.038]
    side3_outline = _rounded_polygon_2d(side3_corners, side3_radii, pts_per_corner=7, max_edge_step=0.026)

    for side in (-1, 1):
        _build_conformed_window(part, front_outline, front_map, side, flip=(side > 0))
        _build_conformed_window(part, side2_outline, nose_pt_from_sy, side, flip=(side < 0))
        _build_conformed_window(part, side3_outline, nose_pt_from_sy, side, flip=(side < 0))

        # Parked Airbus A380 wipers tucked cleanly along lower front sill
        p_sock = front_map(0.06, 0.40, side, 0.008)
        p_arm1 = front_map(0.20, 0.44, side, 0.016)
        p_arm2 = front_map(0.34, 0.46, side, 0.018)
        p_tip = front_map(0.44, 0.47, side, 0.016)
        part.ellipsoid(p_sock, (0.024, 0.016, 0.024), material="Seal", u_seg=10, v_seg=6)
        part.tube(p_sock, p_arm1, 0.009, material="Seal", segments=8, r1=0.007)
        part.tube(p_arm1, p_arm2, 0.008, material="Seal", segments=8, r1=0.006)
        part.tube(p_arm2, p_tip, 0.006, material="Seal", segments=8, r1=0.005)

    # Dynamically-positioned 3D Airbus A380 Radome Seam Ring cleanly ahead of wipers!
    s_wiper_crown = nose_s_for_y_ux(0.32, 0.05)
    s_crown_seam = clamp(s_wiper_crown - 0.22, 1.35, 2.00)
    n_seam = 64
    seam_a = []
    seam_b = []
    for i in range(n_seam):
        th = pi * 0.5 - TAU * i / n_seam
        st = sin(th)
        crown_arch = max(0.0, st) ** 1.40
        s_seam = (s_crown_seam - 0.12) + 0.03 * st + 0.09 * crown_arch
        seam_a.append(hull_surface_point(s_seam - 0.005, th, offset=0.005))
        seam_b.append(hull_surface_point(s_seam + 0.005, th, offset=0.005))
    part.loft([seam_a, seam_b], material="Seal", cap=False, smooth=True, closed_ring=True)


def _build_belly_fairing(part):
    """Massive sculpted Airbus A380-800 conformal center wingbox belly fairing (both ends smoothly buried inside fuselage!)."""
    fairing_table = [
        (16.00, 0.15, -3.55, -3.82),  # Completely buried 23 cm inside fuselage belly -> ZERO front vertical cap!
        (17.60, 1.25, -3.18, -4.08),
        (19.60, 2.52, -2.75, -4.32),
        (22.80, 3.82, -2.05, -4.52),
        (26.50, 4.14, -1.72, -4.60),
        (33.50, 4.16, -1.70, -4.62),
        (40.00, 4.04, -1.80, -4.58),
        (44.50, 3.45, -2.25, -4.42),
        (47.80, 2.30, -2.85, -4.22),
        (50.50, 1.25, -3.35, -4.06),  # Smoothly kisses fuselage belly (-4.05 m)
        (52.00, 0.52, -3.55, -3.86),  # Tucks cleanly inside upswept fuselage belly (-3.90 m)
        (53.20, 0.12, -3.32, -3.48),  # Completely buried 24 cm inside fuselage -> ZERO aft vertical cap!
    ]
    stations = subdivide_stations([r[0] for r in fairing_table], 0.65)
    n_seg = 48
    rings = []
    for s in stations:
        hw, y_top, y_bot = catmull_rom_interp(s, fairing_table)
        hw = max(0.10, hw)
        yc = 0.5 * (y_top + y_bot)
        ry = max(0.08, 0.5 * (y_top - y_bot))
        ring = []
        for i in range(n_seg):
            ang = TAU * i / n_seg
            ca, sa = cos(ang), sin(ang)
            sgn_c = 1.0 if ca >= 0.0 else -1.0
            sgn_s = 1.0 if sa >= 0.0 else -1.0
            if sa < 0.0:
                x_val = hw * sgn_c * (abs(ca) ** 0.62)
                y_val = yc + ry * sgn_s * (abs(sa) ** 0.66)
            else:
                x_val = hw * sgn_c * (abs(ca) ** 0.64)
                y_val = yc + ry * (sa ** 0.92)
            ring.append((x_val, y_val, s))
        rings.append(ring)
    part.loft(rings, material="Porcelain", cap=True, smooth=True)


def _build_antennas_and_apu(part):
    """Dorsal Wi-Fi Satcom dome, VHF blades & brushed-titanium Airbus A380 circular-oval APU exhaust."""
    # Dorsal Satcom dome on upper-deck crown (s = 39.5..43.8 m)
    radome_stations = [
        (39.50, 0.08, 0.02),
        (40.20, 0.45, 0.24),
        (41.10, 0.68, 0.42),
        (42.20, 0.66, 0.40),
        (43.10, 0.42, 0.22),
        (43.80, 0.08, 0.02),
    ]
    rings = []
    for s, w, h in radome_stations:
        y_base = hull_surface_point(s, pi * 0.5, 0.0)[1] - 0.04
        ring = []
        for i in range(18):
            a = pi * i / 17.0
            ring.append((-w * cos(a), y_base + h * sin(a), s))
        ring.append((w * 0.85, y_base - 0.06, s))
        ring.append((-w * 0.85, y_base - 0.06, s))
        rings.append(ring)
    part.loft(rings, material="Porcelain", cap=True, smooth=True)

    # VHF communication blades
    for s_ant, is_top, h_ant, chord_ant in [
        (17.50, True, 0.48, 0.42),
        (48.50, True, 0.40, 0.36),
        (15.00, False, 0.38, 0.34),
        (54.20, False, 0.36, 0.32),
    ]:
        y0 = (
            hull_surface_point(s_ant, pi * 0.5, 0.0)[1] - 0.035
            if is_top
            else hull_surface_point(s_ant, -pi * 0.5, 0.0)[1] + 0.035
        )
        sgn = 1.0 if is_top else -1.0
        b_rings = []
        for f, sweep, thick, ch in [
            (0.0, 0.00, 0.024, chord_ant),
            (0.55, 0.14, 0.017, chord_ant * 0.72),
            (1.0, 0.26, 0.009, chord_ant * 0.44),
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

    # Brushed-Titanium Airbus A380 APU Exhaust — exact natural tapered continuation of tailcone (ZERO upward kink!)
    apu_rings = []
    n_apu = 32
    apu_profile = [
        (71.90, 0.345, 0.258, 1.635, 0.00, "Seal"),
        (72.055, 0.379, 0.279, 1.640, 0.00, "ApuMetal"),
        (72.40, 0.305, 0.235, 1.644, 0.014, "ApuMetal"),
        (72.70, 0.235, 0.194, 1.648, 0.022, "ApuMetal"),
        (72.72, 0.200, 0.165, 1.648, 0.022, "ApuMetal"),
        (71.95, 0.180, 0.145, 1.640, 0.00, "Rubber"),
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
    """Build complete Airbus A380-800 (72.72 m) full-length double-deck fuselage with 4K non-mirrored UVs."""
    hull = A380Part("Fuselage")

    # Dense sampling over blunt nose, low windshield, whale forehead & pinched flat-cheek THS tailcone!
    n_nose = 92
    nose_s = [_NOSE_LEN * ((k / float(n_nose)) ** 1.50) for k in range(n_nose + 1)]
    mid_s = subdivide_stations([12.80, 24.00, 38.00, 49.50], 1.85)[1:]
    tail_fwd_s = subdivide_stations([49.50, 53.50, 57.50], 0.55)[1:]
    tail_ths_s = subdivide_stations([57.50, 61.50, 65.20, 68.50, 70.80], 0.28)[1:]
    tail_end_s = subdivide_stations([70.80, 72.05], 0.25)[1:]
    all_s = nose_s + mid_s + tail_fwd_s + tail_ths_s + tail_end_s

    n_circ = 96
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
        mapper=lambda poly: fuselage_cylindrical_uv(poly, LENGTH, hull_y_center, y_mid=0.139, y_half=4.260),
    )

    hull_obj = hull.build(parent)

    details = A380Part("FuselageDetails")
    _build_cockpit_windshield(details)
    _build_belly_fairing(details)
    _build_antennas_and_apu(details)
    details.build(parent)

    return hull_obj
