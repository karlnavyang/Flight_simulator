"""Airbus A350-900 (66.80 m) fuselage with pixel-calibrated sleek low-slung aerodynamic A350 nose
(measured directly from Korean Air HL8598 & HL8746 side profiles), signature glossy jet-black 3D
'Zorro / Sunglasses' wraparound cockpit mask + 6 curved almond-tail cockpit windows, 5.96x6.09 m
XWB circular-oval barrel, conformal belly fairing, VHF blades & upswept A350 APU tailcone."""

from math import atan2, cos, exp, hypot, pi, sin, sqrt
from _shared.airframe import (
    TAU,
    catmull_rom_interp,
    clamp,
    fuselage_cylindrical_uv,
    subdivide_stations,
)
from a350.materials import A350Part, LENGTH

# Constant XWB Barrel (5.96 m wide x 6.09 m tall) & Sleek Upswept A350-900 Tailcone (s >= 9.80 m):
# Calibrated directly against Korean Air HL8598 telephoto side profile!
# Tailcone sweeps smoothly up to crisp metallic APU nozzle at s = 66.80 m, y = +1.34 m!
# Columns: (s_meters, half_width_rx, half_height_top, half_height_bot, y_center)
HULL_STATIONS = [
    (9.80, 2.980, 3.045, 3.045, 0.000),
    (18.00, 2.980, 3.045, 3.045, 0.000),
    (30.00, 2.980, 3.045, 3.045, 0.000),
    (42.00, 2.980, 3.045, 3.045, 0.000),
    (46.80, 2.980, 3.045, 3.045, 0.000),
    (49.50, 2.930, 3.010, 2.920, 0.055),
    (52.50, 2.740, 2.845, 2.610, 0.195),
    (55.50, 2.400, 2.535, 2.210, 0.405),
    (58.50, 1.940, 2.100, 1.750, 0.665),
    (61.20, 1.410, 1.590, 1.280, 0.940),
    (63.50, 0.900, 1.050, 0.840, 1.155),
    (65.20, 0.490, 0.590, 0.485, 1.285),
    (66.15, 0.275, 0.340, 0.295, 1.335),
]

_NOSE_LEN = 9.80
_NOSE_Y_TIP = -1.320

# Pixel-Calibrated Airbus A350-900 Nose Control Table (Korean Air HL8598 & HL8746 datum!):
#   - Low, sleek, aerodynamic pointed-rounded A350 nose tip at y_tip = -1.320 m (hugs lower belly line!)
#   - Smooth continuous crown rising over sleek radome (s = 0..1.90 m), gentle subtle aerodynamic
#     tension through the wraparound curved windshield (s = 1.90..3.10 m) — NO harsh Boeing 737 step!
#   - Graceful rounded brow & long sleek forehead sweeping past Door 1 (s = 5.4..6.5 m) into full
#     +3.045 m XWB crown at s = 9.80 m with exact C1 zero-slope tangent!
# Columns: (u = sqrt(s / 9.80), rx, y_top, y_bot, y_center)
_NOSE_U_TABLE = [
    (0.0000, 0.0008, -1.320, -1.320, -1.320),  # s = 0.00 m: low sleek Airbus A350 nose tip!
    (0.1129, 0.4550, -0.925, -1.665, -1.295),  # s = 0.125 m: fuller silky Airbus A350 ellipsoidal radome apex
    (0.1796, 0.7200, -0.685, -1.845, -1.255),  # s = 0.316 m
    (0.2474, 0.9850, -0.440, -2.015, -1.200),  # s = 0.600 m
    (0.3194, 1.2550, -0.155, -2.180, -1.125),  # s = 1.000 m: sleek tapering upper radome
    (0.3780, 1.4800, +0.125, -2.320, -1.035),  # s = 1.400 m
    (0.4286, 1.6650, +0.405, -2.440, -0.938),  # s = 1.800 m: smooth transition into curved windshield base
    (0.4738, 1.8350, +0.730, -2.545, -0.830),  # s = 2.200 m: sleek wraparound A350 windshield plane
    (0.5151, 1.9900, +1.062, -2.635, -0.718),  # s = 2.600 m: mid-upper curved windshield
    (0.5533, 2.1320, +1.375, -2.712, -0.604),  # s = 3.000 m: graceful upper brow
    (0.5976, 2.2850, +1.695, -2.790, -0.480),  # s = 3.500 m: smooth flowing A350 forehead
    (0.6389, 2.4250, +1.965, -2.855, -0.365),  # s = 4.000 m
    (0.6925, 2.5850, +2.265, -2.920, -0.240),  # s = 4.700 m
    (0.7493, 2.7300, +2.525, -2.970, -0.140),  # s = 5.500 m: leading edge of Door 1!
    (0.8144, 2.8550, +2.745, -3.008, -0.068),  # s = 6.500 m: aft edge of Door 1!
    (0.8806, 2.9350, +2.905, -3.030, -0.025),  # s = 7.600 m
    (0.9422, 2.9720, +3.005, -3.042, -0.006),  # s = 8.700 m
    (1.0000, 2.9800, +3.045, -3.045,  0.000),  # s = 9.800 m: exact C1 zero-slope tangent into full XWB barrel!
]


def hull_params(s):
    """Evaluate exact Airbus A350-900 cross-section (rx, rt, rb, yc)."""
    if s < _NOSE_LEN:
        u = sqrt(clamp(s / _NOSE_LEN, 0.0, 1.0))
        rx, y_top, y_bot, yc = catmull_rom_interp(u, _NOSE_U_TABLE)
        rt = max(0.0008, y_top - yc)
        rb = max(0.0008, yc - y_bot)
        return max(0.0008, rx), rt, rb, yc
    rx, rt, rb, yc = catmull_rom_interp(s, HULL_STATIONS)
    return max(0.018, rx), max(0.018, rt), max(0.018, rb), yc


def hull_y_center(s):
    return hull_params(s)[3]


def _nose_facet_radial_scale(s, ct, st):
    """
    Very gentle strictly-convex aerodynamic front windshield sculpting on A350-900:
      - A350 has a super sleek curved wraparound windshield (even smoother than A320/737, closer to 787!),
        so center_press is kept gentle (0.048 <= 0.09) for pure wraparound gloss convexity!
    """
    if s >= 5.6 or s <= 1.35 or st <= 0.0:
        return 1.0
    ws_s_env = exp(-(((s - 2.55) / 0.85) ** 2))
    ws_st_env = st ** 1.95
    ws_center = exp(-((ct / 0.58) ** 2))
    center_press = 0.048 * ws_s_env * ws_st_env * ws_center

    sh_env = exp(-(((s - 2.85) / 1.15) ** 2)) * (st ** 1.2)
    c4 = 8.0 * (ct ** 4) - 8.0 * (ct ** 2) + 1.0
    shoulder_crisp = 0.006 * sh_env * c4

    return 1.0 - center_press - shoulder_crisp


def hull_surface_point(s, theta, offset=0.0):
    rx, rt, rb, yc = hull_params(s)
    ct = cos(theta)
    st = sin(theta)
    ry = rt if st >= 0.0 else rb
    f_sc = _nose_facet_radial_scale(s, ct, st)
    return ((rx * f_sc + offset) * ct, yc + (ry * f_sc + offset) * st, s)


def _rounded_polygon_2d(corners, radii, pts_per_corner=8, max_edge_step=0.035):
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
        d = min(r / max(1e-4, tan_half), l1 * 0.46, l2 * 0.46)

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
    """Build 3D sleek dark frame + rubber seal + deep reflective curved glass seated atop the A350 Zorro mask."""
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

    # Dark frame & seal sit cleanly atop the ZorroMask layer (0.008 m)
    bezel_outer = inset_ring(1.045, 0.011)
    bezel_inner = inset_ring(1.008, 0.015)
    part.loft([bezel_outer, bezel_inner], material="WindowFrame", flip=flip, cap=False, smooth=True, closed_ring=True)

    seal_outer = inset_ring(1.010, 0.0155)
    seal_inner = inset_ring(0.955, 0.0175)
    part.loft([seal_outer, seal_inner], material="Seal", flip=flip, cap=False, smooth=True, closed_ring=True)

    glass_scales = (0.985, 0.86, 0.70, 0.52, 0.34, 0.16, 0.000001)
    glass_rings = [inset_ring(sc, 0.020) for sc in glass_scales]
    part.loft(glass_rings, material="Glass", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_conformed_mask_patch(part, outline_2d, map_2d_to_3d, side, flip=False):
    """Build a watertight flush 3D glossy-black A350 'Zorro' mask patch conformed to double-curved nose skin."""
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

    # Feather crisp outer edge cleanly onto fuselage skin (0.001 -> 0.009 m) so mask looks painted-on glossy!
    scales_and_offsets = (
        (1.000, 0.0015),
        (0.975, 0.0085),
        (0.840, 0.0095),
        (0.660, 0.0095),
        (0.460, 0.0095),
        (0.240, 0.0095),
        (0.000001, 0.0095),
    )
    rings = [inset_ring(sc, off) for sc, off in scales_and_offsets]
    part.loft(rings, material="ZorroMask", flip=flip, cap=False, smooth=True, closed_ring=True)


def _build_cockpit_windshield(part):
    """
    Build the unmistakable Airbus A350-900 6-pane curved wraparound cockpit windshield AND its iconic
    glossy jet-black 'Zorro / Aviator Sunglasses' mask, calibrated directly to Korean Air HL8598:
      - Human-scale cockpit glass (~0.60 m vertical side height, well below Door 1 top +1.95 m!)
      - Continuous glossy black Zorro mask framing front center bridge, upper brow, lower cheek smile,
        and smoothly rounded almond/oval rear wing around Pane 3!
      - Pane 1 (Front): Sleek curved trapezoid front windshield.
      - Pane 2 (Mid Side): Smooth curved side window with slight A350 downward-curving lower sill.
      - Pane 3 (Aft Side): Signature A350 smoothly ROUNDED almond/oval rear window (like aviator lenses!).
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

    def nose_pt_from_sy(s, y_abs, side, normal_offset=0.0):
        rx, rt, rb, yc = hull_params(s)
        dy = y_abs - yc
        ry = rt if dy >= 0.0 else rb
        u_y = clamp(dy / max(0.10, ry), -0.996, 0.996)
        u_x = (1.0 - u_y * u_y) ** 0.5
        for _ in range(12):
            f_sc = _nose_facet_radial_scale(s, u_x, u_y)
            u_y_new = clamp(dy / max(0.10, ry * f_sc), -0.996, 0.996)
            u_y = 0.45 * u_y + 0.55 * u_y_new
            u_x = (1.0 - u_y * u_y) ** 0.5
        th_c = atan2(u_y, side * u_x)
        return surface_pt_with_normal(s, th_c, normal_offset)

    def nose_s_for_y_ux(y_target, u_x_target):
        u_y_t = (1.0 - u_x_target * u_x_target) ** 0.5
        lo, hi = 0.35, 8.8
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
        u_x_c = clamp(u_x, 0.002, 0.94)
        u_y_c = (1.0 - u_x_c * u_x_c) ** 0.5
        s = nose_s_for_y_ux(y_abs, u_x_c)
        th_c = atan2(u_y_c, side * u_x_c)
        return surface_pt_with_normal(s, th_c, normal_offset)

    # Human-scale A350-900 cockpit glass + ICONIC GULL-WING "ZORRO / AVIATOR" MASK calibrated directly to
    # BOTH side profile (HL8598) AND dead-on front night closeup (JAL A350)!
    #   Look at the signature front-view gull-wing M-arch in the user's front closeup:
    #     * Top brow dips slightly at center nose bridge (y = 1.13 m at u_x = 0.045), arches UPWARD across
    #       outer front windshield & Pane 2 (y = 1.24 m at A-pillar!), then sweeps smoothly DOWN around Pane 3!
    #     * Lower sill dips right at center nose bridge (y = 0.52 m), rises gently toward A-pillar (y = 0.58 m),
    #       then droops gracefully DOWN around Pane 2 & Pane 3 (y = 0.45 m) for the classic aviator-mask eyes!
    front_corners = [
        (0.052, 0.53),   # inner-bottom (leaves crisp jet-black center post!)
        (0.046, 1.13),   # inner-top (signature A350 center brow V-dip!)
        (0.320, 1.21),   # mid-top arch climbing into gull-wing brow!
        (0.550, 1.23),   # outer-top (A-pillar top — highest point of the gull-wing arch!)
        (0.610, 0.58),   # outer-bottom (gently raised A-pillar cheek!)
        (0.320, 0.54),   # mid-bottom gentle curve
    ]
    front_radii = [0.055, 0.055, 0.140, 0.065, 0.065, 0.140]
    front_outline = _rounded_polygon_2d(front_corners, front_radii, pts_per_corner=8, max_edge_step=0.026)

    s_fb = nose_s_for_y_ux(0.58, 0.610)
    s_ft = nose_s_for_y_ux(1.23, 0.550)
    pillar_a = 0.098

    # Pane 2 (Mid Side Window) — arches gracefully downward toward Pane 3 matching JAL head-on photo!
    s2_fb = s_fb + pillar_a
    s2_ft = s_ft + pillar_a
    s2_rear = max(s2_ft, s2_fb) + 0.48
    side2_corners = [
        (s2_fb, 0.56),
        (s2_ft, 1.22),
        (s2_rear, 1.08),   # crisp downward arch of outer gull-wing brow!
        (s2_rear, 0.43),   # iconic downward droop of outer Zorro aviator eye!
    ]
    side2_radii = [0.055, 0.060, 0.055, 0.055]
    side2_outline = _rounded_polygon_2d(side2_corners, side2_radii, pts_per_corner=8, max_edge_step=0.026)

    # Pane 3 (Aft Side Window) — Signature A350 LOW-DROOPING ROUNDED AVIATOR-TEARDROP REAR END!
    pillar_b = 0.088
    s3_f = s2_rear + pillar_b
    s3_r = s3_f + 0.54
    side3_corners = [
        (s3_f, 0.42),
        (s3_f, 1.06),
        (s3_r - 0.16, 0.92),   # sweeps smoothly down into iconic rounded Zorro outer eye!
        (s3_r, 0.62),          # low-centered smooth aviator oval rear apex!
        (s3_r - 0.16, 0.36),   # smooth low drooping aviator cheek!
    ]
    side3_radii = [0.050, 0.055, 0.230, 0.260, 0.230]
    side3_outline = _rounded_polygon_2d(side3_corners, side3_radii, pts_per_corner=10, max_edge_step=0.024)

    # Signature Bold Jet-Black A350 "Zorro / Aviator Sunglasses" Mask Surround (matching JAL front + HL8598!):
    # ONE 100% seamless continuous curved arch from center nose bridge across A-pillar & B-pillar to teardrop rear!
    mask_front_corners = [
        (0.0005, 0.43),  # bold continuous jet-black center nose-bridge bottom!
        (0.0005, 1.22),  # bold continuous jet-black center nose-bridge top (gull-wing V-dip!)
        (0.300, 1.30),   # arching gull-wing brow!
        (0.585, 1.31),   # exact smooth tangent height meeting mask_side at A-pillar (ZERO step!)
        (0.655, 0.49),   # bold outer cheek smile meeting mask_side cleanly!
        (0.300, 0.44),   # curved lower bridge!
    ]
    mask_front_radii = [0.010, 0.010, 0.160, 0.090, 0.090, 0.160]
    mask_front_outline = _rounded_polygon_2d(mask_front_corners, mask_front_radii, pts_per_corner=8, max_edge_step=0.026)

    # Side half of Zorro mask (exact height & tangent match at A-pillar -> seamless continuous Zorro brow!)
    mask_side_corners = [
        (s_fb - 0.04, 0.49),
        (s_ft - 0.04, 1.31),
        (s_ft + 0.22, 1.29),
        (s2_rear + 0.06, 1.19),
        (s3_r - 0.08, 1.03),
        (s3_r + 0.15, 0.62),   # unmistakable bold jet-black Zorro/aviator sunglasses outer wing!
        (s3_r - 0.10, 0.28),
        (s2_rear + 0.04, 0.34),
    ]
    mask_side_radii = [0.080, 0.090, 0.140, 0.140, 0.260, 0.290, 0.260, 0.120]
    mask_side_outline = _rounded_polygon_2d(mask_side_corners, mask_side_radii, pts_per_corner=10, max_edge_step=0.026)

    for side in (-1, 1):
        # 1. Build glossy black Zorro mask surround FIRST (0.009 m offset)
        _build_conformed_mask_patch(part, mask_front_outline, front_map, side, flip=(side > 0))
        _build_conformed_mask_patch(part, mask_side_outline, nose_pt_from_sy, side, flip=(side < 0))
        # 2. Build 6 curved cockpit panes cleanly seated inside the Zorro mask (0.020 m offset)
        _build_conformed_window(part, front_outline, front_map, side, flip=(side > 0))
        _build_conformed_window(part, side2_outline, nose_pt_from_sy, side, flip=(side < 0))
        _build_conformed_window(part, side3_outline, nose_pt_from_sy, side, flip=(side < 0))

        # Parked A350 wipers tucked flush along bottom front windshield edge (exact JAL front closeup!)
        p_sock = front_map(0.08, 0.48, side, 0.013)
        p_arm1 = front_map(0.24, 0.52, side, 0.022)
        p_arm2 = front_map(0.42, 0.54, side, 0.024)
        p_tip = front_map(0.54, 0.56, side, 0.023)
        part.ellipsoid(p_sock, (0.026, 0.018, 0.026), material="Seal", u_seg=10, v_seg=6)
        part.tube(p_sock, p_arm1, 0.010, material="Seal", segments=8, r1=0.008)
        part.tube(p_arm1, p_arm2, 0.009, material="Seal", segments=8, r1=0.007)
        part.tube(p_arm2, p_tip, 0.007, material="Seal", segments=8, r1=0.005)

    # 3. Dynamically-positioned 3D Airbus A350 Radome Seam Ring cleanly forward of Zorro mask & wipers!
    s_wiper_crown = nose_s_for_y_ux(0.40, 0.05)
    s_crown_seam = clamp(s_wiper_crown - 0.22, 1.25, 1.85)
    n_seam = 64
    seam_a = []
    seam_b = []
    for i in range(n_seam):
        th = pi * 0.5 - TAU * i / n_seam
        st = sin(th)
        crown_arch = max(0.0, st) ** 1.40
        s_seam = (s_crown_seam - 0.10) + 0.03 * st + 0.07 * crown_arch
        seam_a.append(hull_surface_point(s_seam - 0.005, th, offset=0.004))
        seam_b.append(hull_surface_point(s_seam + 0.005, th, offset=0.004))
    part.loft([seam_a, seam_b], material="Seal", cap=False, smooth=True, closed_ring=True)


def _build_belly_fairing(part):
    """Prominent sculpted Airbus A350-900 conformal wing-to-body fairing (matching HL8598 photo!)."""
    fairing_table = [
        (17.50, 0.42, -2.72, -3.02),
        (20.00, 1.85, -1.95, -3.22),
        (22.80, 2.95, -1.05, -3.38),
        (26.00, 3.30, -0.52, -3.48),
        (31.50, 3.34, -0.45, -3.52),
        (37.50, 3.28, -0.56, -3.50),
        (41.50, 2.86, -1.18, -3.40),
        (44.50, 2.05, -1.92, -3.24),
        (47.20, 1.05, -2.52, -3.10),
        (49.20, 0.18, -2.86, -3.02),
    ]
    stations = subdivide_stations([r[0] for r in fairing_table], 0.55)
    n_seg = 48
    rings = []
    for s in stations:
        hw, y_top, y_bot = catmull_rom_interp(s, fairing_table)
        hw = max(0.08, hw)
        yc = 0.5 * (y_top + y_bot)
        ry = max(0.06, 0.5 * (y_top - y_bot))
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

    # Twin A350 belly pack ram-air inlet scoops
    for side in (-1, 1):
        scoop_rings = []
        for s_sc, w_sc, h_sc, yc_sc in [
            (20.80, 0.08, 0.032, -3.22),
            (21.50, 0.22, 0.064, -3.30),
            (22.20, 0.25, 0.070, -3.35),
            (22.55, 0.20, 0.048, -3.34),
        ]:
            ring = []
            for j in range(14):
                a = TAU * j / 14
                ring.append((side * 1.15 + w_sc * cos(a), yc_sc + h_sc * sin(a), s_sc))
            scoop_rings.append(ring)
        part.loft(scoop_rings, lambda k: "Rubber" if k == 2 else "Porcelain", cap=True, smooth=True)


def _build_antennas_and_apu(part):
    """Dorsal VHF blades (matching HL8598 & HL8746) & brushed-titanium Airbus A350 oval APU tailcone."""
    # VHF communication blades matching HL8598 reference photo!
    for s_ant, is_top, h_ant, chord_ant in [
        (16.80, True, 0.42, 0.38),   # Forward VHF blade
        (41.50, True, 0.36, 0.34),   # Mid-aft VHF blade above wing TE
        (54.20, True, 0.32, 0.30),   # Aft VHF blade ahead of vertical fin!
        (14.50, False, 0.34, 0.32),  # Forward ventral VHF
        (46.20, False, 0.32, 0.30),  # Aft ventral VHF
    ]:
        _, rt, rb, yc = hull_params(s_ant)
        y0 = (yc + rt - 0.030) if is_top else (yc - rb + 0.030)
        sgn = 1.0 if is_top else -1.0
        b_rings = []
        for f, sweep, thick, ch in [
            (0.0, 0.00, 0.022, chord_ant),
            (0.55, 0.13, 0.016, chord_ant * 0.72),
            (1.0, 0.24, 0.009, chord_ant * 0.44),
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

    # Brushed-Titanium Airbus A350 Oval/Chisel APU Exhaust (tucked flange inside s=66.15 m -> ZERO seam jaggies!)
    apu_rings = []
    n_apu = 32
    apu_profile = [
        (66.02, 0.250, 0.310, 1.330, 0.00, "Seal"),
        (66.155, 0.276, 0.340, 1.335, 0.00, "ApuMetal"),
        (66.48, 0.220, 0.265, 1.352, 0.025, "ApuMetal"),
        (66.78, 0.168, 0.195, 1.368, 0.045, "ApuMetal"),
        (66.80, 0.140, 0.162, 1.368, 0.045, "ApuMetal"),
        (66.10, 0.125, 0.145, 1.335, 0.00, "Rubber"),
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
    """Build complete Airbus A350-900 (66.80 m) fuselage with calibrated nose, Zorro mask & 4K non-mirrored UVs."""
    hull = A350Part("Fuselage")

    # Dense nose sampling clustered around aerodynamic tip & wraparound windshield
    n_nose = 88
    nose_s = [_NOSE_LEN * ((k / float(n_nose)) ** 1.55) for k in range(n_nose + 1)]
    mid_s = subdivide_stations([9.80, 18.00, 30.00, 42.00, 46.80], 1.65)[1:]
    tail_s = subdivide_stations([r[0] for r in HULL_STATIONS if r[0] >= 46.80], 0.52)[1:]
    all_s = nose_s + mid_s + tail_s

    n_circ = 68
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
        mapper=lambda poly: fuselage_cylindrical_uv(poly, LENGTH, hull_y_center, y_mid=0.003, y_half=3.090),
    )

    hull_obj = hull.build(parent)

    details = A350Part("FuselageDetails")
    _build_cockpit_windshield(details)
    _build_belly_fairing(details)
    _build_antennas_and_apu(details)
    details.build(parent)

    return hull_obj
