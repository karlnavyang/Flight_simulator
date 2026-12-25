"""Airbus A380-800 massive 79.75 m swept wing (with subtle gull-wing inboard dihedral), signature
Airbus UP+DOWN Arrowhead Wingtip Fences, authentic 8 spoilers/wing with watertight recessed bays,
4 prominent under-wing canoe flap-track fairings/wing, massive 30.37 m tailplane & towering 24.09 m fin."""

from math import cos, pi, sin
from _shared.airframe import (
    TAU,
    clamp,
    cosine_spacing,
    fin_planar_uv,
    interp,
    subdivide_stations,
    supercritical_thickness,
    wing_planform_uv,
)
from a380.materials import A380Part, HALF_SPAN

# Airbus A380-800 Main Wing Planform — CALIBRATED DIRECTLY TO DEAD-ON FRONT PHOTO (media_1798184560356_783c5e08.jpg)!
#   - Iconic A380-800 STATIC GULL-WING & MASSIVELY THICK ROOT:
#     * Outboard wing (x = 19.8..39.8 m) is DEAD HORIZONTAL right below cockpit level (y_upper ~ -0.95..-1.08 m)!
#     * Inboard wing thickens massively toward the belly (thick_ratio 0.125 -> 0.192 on 17.65 m root = 3.39 m thick!),
#       causing the LOWER SURFACE to curve boldly DOWNWARD in the signature A380 gull-wing belly droop (-4.38 m)!
# Columns: (span_x, s_LE, chord, y_height, thick_ratio, incidence_rad)
WING = [
    (2.85, 20.60, 17.65, -3.12, 0.128, 0.030),   # Drooped gull-wing root: upper curves smoothly down to -1.80 m, lower (-4.06 m) tucked INSIDE belly fairing!
    (5.20, 22.18, 16.08, -2.62, 0.132, 0.028),   # Smooth downward upper gull-wing shoulder (-1.38 m) + thick lower (-3.50 m)!
    (7.60, 23.80, 14.45, -2.18, 0.132, 0.026),   # Inflection where upper surface begins curving gracefully downward (-1.07 m upper, -2.97 m lower)!
    (10.50, 25.75, 12.50, -1.86, 0.130, 0.024),  # Nearly level upper (-0.91 m) + thickening lower (-2.53 m)!
    (14.80, 28.65, 10.10, -1.56, 0.122, 0.022),  # Yehudi kink at inboard Trent 900 engine (-0.82 m upper, -2.06 m lower)!
    (19.80, 32.02, 8.38, -1.36, 0.114, 0.017),   # Smooth transition into dead-horizontal outboard shelf!
    (24.80, 35.40, 6.72, -1.26, 0.105, 0.010),   # Outboard Trent 900 engine station!
    (29.80, 38.78, 5.20, -1.24, 0.098, 0.003),   # Dead-horizontal outer wing!
    (34.80, 42.15, 3.85, -1.22, 0.093, -0.002),
    (39.80, 45.52, 2.75, -1.20, 0.088, -0.006),  # Horizontal wingtip junction into UP+DOWN Wingtip Fence!
]

# Massive Airbus A380-800 Horizontal Stabilizer (span = 30.37 m, half-span = 15.185 m, ~7 deg dihedral!)
# Seated cleanly centered on the tailcone mid-cheek (y = 1.18 m at root) with strictly linear elevator hinge!
TAIL = [
    (0.45, 60.40, 7.60, 1.18, 0.114, -0.010),
    (1.45, 61.18, 7.05, 1.32, 0.111, -0.011),
    (7.80, 66.10, 4.35, 2.16, 0.101, -0.015),
    (14.15, 71.02, 1.65, 3.00, 0.090, -0.019),
    (15.185, 71.88, 1.18, 3.14, 0.084, -0.020),
]

# TOWERING 24.09 m AIRBUS A380-800 VERTICAL STABILIZER (Airbus APM + Mt. Fuji & Malaysia Airlines photos!):
#   - Tallest commercial airliner tail in history: tip reaches y = +17.90 m above centerline!
#   - Short smooth Airbus curved root fillet (y = 3.55..5.10 m — NO Boeing dorsal fin!)
#   - Razor-straight ~40.5 deg swept LE (s_LE: 56.25 m @ y=4.70 -> 67.05 m @ y=17.45 m)
#   - Crisp small rounded top-front corner + flat horizontal top at y = +17.90 m (tip chord ~4.35 m)
#   - Straight ~17.5 deg swept TE (s_TE: 67.65 m @ y=4.70 -> 71.88 m @ y=17.90 m) + full-height rudder!
FIN = [
    (2.60, 53.60, 13.55, 0.0, 0.070, 0.0),  # Deeply buried watertight in pinched upper tailcone (ZERO gap!)
    (3.55, 54.15, 13.15, 0.0, 0.074, 0.0),  # (s_TE = 67.30)
    (4.15, 55.15, 12.32, 0.0, 0.082, 0.0),  # Short smooth Airbus curved root fillet (s_TE = 67.47)
    (4.70, 56.25, 11.40, 0.0, 0.088, 0.0),  # Straight Airbus A380 LE begins! (s_TE = 67.65)
    (6.20, 57.52, 10.60, 0.0, 0.092, 0.0),  # (s_TE = 68.12)
    (8.20, 59.22, 9.54, 0.0, 0.092, 0.0),   # (s_TE = 68.76)
    (10.20, 60.92, 8.48, 0.0, 0.091, 0.0),  # (s_TE = 69.40)
    (12.20, 62.62, 7.42, 0.0, 0.089, 0.0),  # (s_TE = 70.04)
    (14.20, 64.32, 6.36, 0.0, 0.087, 0.0),  # (s_TE = 70.68)
    (16.20, 66.02, 5.30, 0.0, 0.085, 0.0),  # (s_TE = 71.32)
    (17.20, 66.87, 4.78, 0.0, 0.083, 0.0),  # Top of massive rudder (s_TE = 71.65)
    (17.50, 67.15, 4.60, 0.0, 0.080, 0.0),  # Straight LE right up to tight Airbus front-top corner!
    (17.70, 67.42, 4.40, 0.0, 0.076, 0.0),  # Crisp ~0.35 m rounded top-front corner
    (17.83, 67.65, 4.21, 0.0, 0.072, 0.0),
    (17.90, 67.85, 4.03, 0.0, 0.068, 0.0),  # Crisp flat horizontal A380 fin top (s_TE = 71.88 -> 24.09 m height!)
]

FIN_S_MIN = 53.80
FIN_S_MAX = 72.10
FIN_Y_MIN = 3.55
FIN_Y_MAX = 18.00


def wing_le_chord(span):
    le, c, *_ = interp(span, WING)
    return le, c


def skin_point(span, t, side, foil, upper=True):
    """Evaluate exact 3D supercritical airfoil skin coordinate in aircraft (x, y, s) space."""
    le, c, h, thick, inc = interp(span, foil)
    camber = (0.0135 * sin(pi * t) - 0.0040 * sin(2.0 * pi * t)) if foil is WING else 0.0
    half_t = supercritical_thickness(t)
    local_y = c * ((0.25 - t) * inc + camber + thick * half_t * (1.0 if upper else -1.0))
    if foil is FIN:
        return (local_y, span, le + c * t)
    return (side * span, h + local_y, le + c * t)


def _loft_airfoil_section(part, lo, hi, side, foil, t0, t1, mat, max_step=0.55, le_metal=True):
    """Loft a smooth cosine-spaced airfoil spanwise segment between [lo, hi] and chord [t0, t1]."""
    n = 24 if t0 == 0.0 else 10
    path = cosine_spacing(t0, t1, n)

    raw_keys = [lo] + [r[0] for r in foil if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, max_step)

    rings = []
    for sp in stations:
        upper_pts = [skin_point(sp, t, side, foil, upper=True) for t in path]
        lower_pts = [skin_point(sp, t, side, foil, upper=False) for t in path[-2:0:-1]]
        rings.append(upper_pts + lower_pts)

    sharp_edges = [0]

    def mat_resolver(k):
        if k < 0:
            return "Alloy" if t0 == 0.0 else "Seal"

        def edge_mat(j):
            if j < n:
                t_mid = 0.5 * (path[j] + path[j + 1])
            else:
                idx = 2 * n - j
                t_mid = 0.5 * (path[idx] + path[idx - 1])
            if le_metal and t0 == 0.0 and t_mid < 0.048:
                return "Titanium"
            if t0 > 0.02 and (j == n - 1 or j == n):
                return "Seal"
            return mat

        return edge_mat

    if foil is FIN:
        mapper = lambda poly: fin_planar_uv(poly, FIN_S_MIN, FIN_S_MAX, FIN_Y_MIN, FIN_Y_MAX)
    elif foil is WING:
        mapper = lambda poly: wing_planform_uv(poly, HALF_SPAN, wing_le_chord)
    else:
        mapper = None

    flip = (side > 0) if foil is not FIN else False
    part.loft(
        rings,
        material=mat_resolver,
        flip=flip,
        cap=True,
        smooth=True,
        mapper=mapper,
        sharp_edge_indices=sharp_edges,
    )


def _add_wingtip_fence(part, side):
    """
    Build the iconic Airbus A380-800 UP + DOWN ARROWHEAD WINGTIP FENCE matching Malaysia Airlines 9M-MNC!
      - Mounted vertically right on the outer wingtip (x = ±39.80 m, y = +1.12 m, chord = 2.75 m)
      - Upper swept blade rises +1.50 m above wingtip (y = +1.12 -> +2.62 m)
      - Lower swept ventral blade drops -0.95 m below wingtip (y = +1.12 -> +0.17 m)
      - Both sweep sharply backward to crisp arrowhead points (s = 45.52..48.42 m), total height 2.45 m!
    """
    n = 16
    path = cosine_spacing(0.0, 1.0, n)

    def fence_uv(poly):
        uvs = []
        for _x, y, s in poly:
            yf = clamp((y + 2.00) / 2.05, 0.0, 1.0)
            u = clamp((s - 45.50) / 3.00, 0.0, 1.0)
            uvs.append((u, clamp(yf, 0.01, 0.99)))
        return uvs

    # Continuous vertical airfoil blade spanning from lower ventral tip (y = -1.98 m) through wingtip (-1.20 m)
    # up to sleek upper arrowhead tip (y = +0.00 m) — matches dead-on front photo wingtip fence level!
    # Columns: (y_height, x_pos, s_LE, chord, thick)
    fence_stations = [
        (-1.98, 39.835, 47.40, 0.42, 0.068),  # Sleek lower swept arrowhead point!
        (-1.74, 39.824, 46.78, 1.15, 0.076),
        (-1.46, 39.810, 46.05, 2.02, 0.084),
        (-1.20, 39.800, 45.52, 2.75, 0.088),  # Exact horizontal wingtip junction!
        (-0.90, 39.818, 46.08, 2.18, 0.084),
        (-0.56, 39.840, 46.78, 1.48, 0.078),
        (-0.24, 39.860, 47.42, 0.85, 0.072),
        (+0.00, 39.875, 47.90, 0.36, 0.064),  # Sleek upper swept arrowhead tip (exact 79.75 m wingspan!)
    ]
    rings = []
    for y_h, x_p, le, ch, thick in fence_stations:
        u_pts = []
        l_pts = []
        for t in path:
            ht = supercritical_thickness(t)
            lx = ch * thick * ht
            u_pts.append((side * (x_p + lx), y_h, le + ch * t))
            l_pts.append((side * (x_p - lx), y_h, le + ch * t))
        rings.append(u_pts + l_pts[-2:0:-1])

    part.loft(
        rings,
        material="Winglet",
        flip=(side < 0),
        cap=True,
        smooth=True,
        mapper=fence_uv,
        sharp_edge_indices=[0],
    )


def _add_flap_track_fairing(part, span_x, side, scale_r=1.0):
    """
    Build one of the 4 prominent Airbus A380-800 under-wing canoe flap-track fairings directly inside
    its parent Flap mesh (starts strictly at f >= 0.00 -> ZERO upper-wing penetration when deployed!).
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = (0.195 + 0.065 * (1.0 - span_x / HALF_SPAN)) * scale_r
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    profile = [
        (0.00, -0.05, 0.12),
        (0.10, -0.10, 0.65),
        (0.24, -0.15, 0.96),
        (0.42, -0.17, 1.00),
        (0.62, -0.16, 0.94),
        (0.80, -0.15, 0.80),
        (0.98, -0.14, 0.58),
        (1.16, -0.12, 0.34),
        (1.34, -0.11, 0.15),
        (1.48, -0.11, 0.04),
    ]
    rings = []
    n_seg = 18
    for f, dy, rf in profile:
        t_skin = clamp(f, 0.0, 1.0)
        y_skin = p_hinge_bot[1] + (p_te_bot[1] - p_hinge_bot[1]) * t_skin
        ry = radius * rf * 1.08
        y_center = y_skin - ry * 0.88 + dy
        s_pos = s_hinge + f * flap_chord
        rings.append(
            [
                (
                    side * span_x + radius * rf * cos(i * TAU / n_seg),
                    y_center + ry * sin(i * TAU / n_seg),
                    s_pos,
                )
                for i in range(n_seg)
            ]
        )
    part.loft(rings, lambda k: "Alloy" if k == 4 else "Porcelain", cap=True, smooth=True)


def _loft_spoiler_bay(part, lo, hi, side, t0=0.540, t1=0.720, max_step=0.55):
    """Watertight recessed spoiler bay under upper wing skin [t0..t1] with seamless continuous lower skin."""
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, max_step)
    t_steps = [t1 - (t1 - t0) * (k / 5.0) for k in range(6)]

    rings = []
    for sp in stations:
        u_pts = [skin_point(sp, t, side, WING, upper=True) for t in t_steps]
        l_pts = [skin_point(sp, t, side, WING, upper=False) for t in t_steps]

        well_pts = []
        for up, lp in zip(u_pts, l_pts):
            local_h = max(0.08, up[1] - lp[1])
            depth = min(0.16, local_h * 0.42)
            well_pts.append((up[0], up[1] - depth, up[2]))

        aft_lip = (u_pts[0][0], u_pts[0][1] - 0.020, u_pts[0][2])
        front_lip = u_pts[-1]
        rings.append([aft_lip] + well_pts + [front_lip] + list(reversed(l_pts)))

    def mat_resolver(k):
        if k < 0:
            return "Seal"

        def edge_mat(j):
            if 1 <= j <= 5:
                return "Rubber"
            if 8 <= j <= 12:
                return "Wing"
            return "Seal"

        return edge_mat

    mapper = lambda poly: wing_planform_uv(poly, HALF_SPAN, wing_le_chord)
    part.loft(
        rings,
        material=mat_resolver,
        flip=(side > 0),
        cap=True,
        smooth=True,
        mapper=mapper,
        sharp_edge_indices=[0, 1, 6, 7, 8, 13],
    )


def _add_spoiler_bay_hardware(part, lo, hi, side):
    """Recessed metallic hydraulic actuator cylinders & hinge brackets inside each A380 spoiler bay."""
    for frac in (0.30, 0.70):
        sp = lo + (hi - lo) * frac
        p_le_u = skin_point(sp, 0.555, side, WING, upper=True)
        p_le_l = skin_point(sp, 0.555, side, WING, upper=False)
        p_aft_u = skin_point(sp, 0.675, side, WING, upper=True)
        p_aft_l = skin_point(sp, 0.675, side, WING, upper=False)
        d0 = min(0.16, max(0.08, p_le_u[1] - p_le_l[1]) * 0.42)
        d1 = min(0.16, max(0.08, p_aft_u[1] - p_aft_l[1]) * 0.42)
        p0 = (p_le_u[0], p_le_u[1] - d0 + 0.032, p_le_u[2])
        p1 = (p_aft_u[0], p_aft_u[1] - d1 + 0.036, p_aft_u[2])
        part.tube(p0, p1, 0.028, material="Alloy", segments=8, r1=0.022)
        p_h = skin_point(sp, 0.545, side, WING, upper=True)
        part.ellipsoid((p_h[0], p_h[1] - d0 * 0.55, p_h[2] + 0.025), (0.052, 0.024, 0.042), "Seal", u_seg=10, v_seg=6)


def _build_spoiler_panel(parent, name, lo, hi, side, label, sp_idx, is_roll):
    """Build one independent 3D Airbus A380-800 spoiler panel with hairline ~2.2 cm stowage seams."""
    t_le = 0.5425
    t_te = 0.7180
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    p0 = (p0_u[0], p0_u[1] - 0.018, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.018, p1_u[2])

    sp_part = A380Part(name, origin=p0)
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, 0.60)

    t_top = [0.7168, 0.673, 0.630, 0.587, 0.5440]
    t_bot = [0.5450, 0.587, 0.630, 0.673, 0.7164]

    rings = []
    for sp in stations:
        u_te = skin_point(sp, t_te, side, WING, upper=True)
        u_le = skin_point(sp, t_le, side, WING, upper=True)
        top_pts = [(p[0], p[1] + 0.0014, p[2]) for p in (skin_point(sp, t, side, WING, upper=True) for t in t_top)]

        te_bevel = (u_te[0], u_te[1] - 0.007, u_te[2])
        le_bevel = (u_le[0], u_le[1] - 0.008, u_le[2])

        bot_pts = []
        for idx, t in enumerate(t_bot):
            pu = skin_point(sp, t, side, WING, upper=True)
            pl = skin_point(sp, t, side, WING, upper=False)
            frac_te = idx / float(len(t_bot) - 1)
            max_th = max(0.026, (pu[1] - pl[1]) * 0.24)
            panel_th = min(max_th, 0.048 - 0.020 * frac_te)
            bot_pts.append((pu[0], pu[1] - panel_th, pu[2]))

        rings.append([te_bevel] + top_pts + [le_bevel] + bot_pts)

    def mat_resolver(k):
        if k < 0:
            return "Seal"

        def edge_mat(j):
            if 1 <= j <= 4:
                return "Wing"
            return "Seal"

        return edge_mat

    mapper = lambda poly: wing_planform_uv(poly, HALF_SPAN, wing_le_chord)
    sp_part.loft(
        rings,
        material=mat_resolver,
        flip=(side > 0),
        cap=True,
        smooth=True,
        mapper=mapper,
        sharp_edge_indices=[0, 1, 5, 6, 7, 11],
    )

    sp_obj = sp_part.build(parent)
    sp_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
    sp_obj["controlType"] = "spoiler"
    sp_obj["controlSide"] = label
    sp_obj["spoilerIndex"] = sp_idx
    sp_obj["rollSpoiler"] = is_roll
    return sp_obj


def build_wings_and_tail(parent):
    """Build A380-800 79.75 m wings, UP+DOWN Arrowhead Wingtip Fences, 8 spoilers/wing, 4 canoe fairings/wing, tailplane & 24.09 m fin."""
    wing_box = A380Part("WingBox")
    fin_part = A380Part("VerticalFin")

    # Official Airbus A380-800 8-panel per-wing spoiler layout (Panels 1..2 inboard, Panels 3..8 outboard)
    spoiler_specs = [
        (1, 5.200, 9.400, False),
        (2, 9.430, 13.600, False),
        (3, 15.100, 17.950, True),
        (4, 17.980, 20.820, True),
        (5, 20.850, 23.700, True),
        (6, 23.730, 26.580, True),
        (7, 26.610, 29.450, True),
        (8, 29.480, 32.300, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE unbroken continuous forward wing box [0.0..0.5405] from root to wingtip fence (Anti-Pitfall Rule #10!)
        _loft_airfoil_section(
            wing_box, 2.85, 39.80, side, WING, 0.0, 0.5405, "Wing", max_step=0.60, le_metal=True
        )
        # Fixed mid-aft wing box segments outside spoiler bays [0.540..0.720]
        _loft_airfoil_section(
            wing_box, 2.85, 5.18, side, WING, 0.540, 0.720, "Wing", max_step=0.50, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 13.62, 15.08, side, WING, 0.540, 0.720, "Wing", max_step=0.45, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 32.32, 39.80, side, WING, 0.540, 0.720, "Wing", max_step=0.55, le_metal=False
        )
        # Recessed watertight spoiler bays
        _loft_spoiler_bay(wing_box, 5.18, 13.62, side, t0=0.540, t1=0.720, max_step=0.60)
        _loft_spoiler_bay(wing_box, 15.08, 32.32, side, t0=0.540, t1=0.720, max_step=0.60)

        # Fixed aft trailing-edge root & outer wingtip sections
        _loft_airfoil_section(
            wing_box, 2.85, 5.14, side, WING, 0.718, 1.000, "Wing", max_step=0.50, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 39.20, 39.80, side, WING, 0.718, 1.000, "Wing", max_step=0.25, le_metal=False
        )

        # 1a. Signature Airbus A380-800 UP+DOWN Arrowhead Wingtip Fence!
        _add_wingtip_fence(wing_box, side)

        # 1b. 8 Authentic 3D Hinged A380 Spoiler Panels per wing + recessed hydraulic actuators
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native Hinged Trailing-Edge Control Surfaces + 4 Iconic A380 Canoe Flap-Track Fairings/Wing!
        ctrl_segments = [
            (5.16, 14.78, 0.720, "FlapInner_", ((11.20, 1.08),)),
            (14.84, 32.35, 0.720, "FlapOuter_", ((19.80, 1.02), (26.40, 0.94), (31.20, 0.84))),
            (32.42, 39.18, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_specs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = A380Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.65, le_metal=False
            )
            for fx, sc in fairing_specs:
                _add_flap_track_fairing(ctrl, fx, side, scale_r=sc)
            ctrl_obj = ctrl.build(parent)
            ctrl_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer wing TE
        for sx in (34.5, 36.5, 38.5):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.34), 0.015, "Seal", segments=8, r1=0.006)

        # Flush Wingtip Navigation & Strobe Light Lenses tucked into wingtip fence LE shoulder!
        wing_box.ellipsoid(
            (side * 39.72, -1.17, 45.60),
            (0.095, 0.055, 0.135),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=16,
            v_seg=8,
        )
        wing_box.ellipsoid(
            (side * 39.78, -1.17, 46.25),
            (0.075, 0.045, 0.110),
            "Mat_NavWhite",
            u_seg=14,
            v_seg=8,
        )

        # Massive 30.37 m Horizontal Stabilizer (unbroken forward box + inset hinged Elevator)
        _loft_airfoil_section(wing_box, 0.45, 15.185, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.62, le_metal=True)
        _loft_airfoil_section(wing_box, 0.45, 1.43, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.35, le_metal=False)
        _loft_airfoil_section(wing_box, 14.17, 15.185, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.28, le_metal=False)

        e0_u = skin_point(1.45, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(1.45, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(14.15, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(14.15, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = A380Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 1.45, 14.15, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.65, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # TOWERING 24.09 m AIRBUS A380-800 VERTICAL STABILIZER (ZERO lower rudder dogleg & ZERO spine daylight!):
    # 1. Solid continuous lower fin root + short curved fillet below rudder (2.60..4.98 m)
    _loft_airfoil_section(fin_part, 2.60, 4.98, 1, FIN, 0.0, 1.0, "Fin", max_step=0.30, le_metal=False)
    # 2. Towering fin torsion box forward of rudder (4.97..17.20 m -> 100% razor-straight rudder hinge!)
    _loft_airfoil_section(fin_part, 4.97, 17.20, 1, FIN, 0.0, 0.700, "Fin", max_step=0.52, le_metal=False)
    # 3. Crisp small-corner flat-top Airbus A380 fin tip cap (17.19..17.90 m)
    _loft_airfoil_section(fin_part, 17.19, 17.90, 1, FIN, 0.0, 1.0, "Fin", max_step=0.08, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Native Hinged Towering Rudder cleanly inset between y = 5.00 m and y = 17.18 m!
    r0 = skin_point(5.00, 0.700, 1, FIN, upper=True)
    r1 = skin_point(17.18, 0.700, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = A380Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 5.00, 17.18, 1, FIN, 0.704, 1.0, "Fin", max_step=0.58, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
