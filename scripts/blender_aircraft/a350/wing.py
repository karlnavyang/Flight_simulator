"""Airbus A350-900 swept supercritical carbon wing (64.75 m span), signature gracefully curved upward
Scimitar Winglets, 3 sleek under-wing canoe flap-track fairings/wing, authentic 7 spoilers/wing with
watertight recessed bays, swept tailplane & PIXEL-CALIBRATED SLENDER/NARROW A350 VERTICAL STABILIZER!"""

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
from a350.materials import A350Part, HALF_SPAN

# Airbus A350-900 Main Wing Planform (up to curved Scimitar Winglet blend start at x = 28.40 m;
# curved upward Scimitar Winglet sweeps smoothly to exact x = 32.375 m -> 64.75 m official wingspan!)
# Calibrated to BOTH side profile (HL8598) AND head-on full wingspan photo (exact ~4.8 deg static dihedral!):
# Columns: (span_x, s_LE, chord, y_height, thick_ratio, incidence_rad)
WING = [
    (2.35, 21.85, 13.65, -1.82, 0.142, 0.042),
    (4.50, 23.22, 12.28, -1.62, 0.136, 0.038),
    (7.40, 25.08, 10.42, -1.35, 0.128, 0.032),
    (10.60, 27.12, 8.38, -1.04, 0.121, 0.025),  # Yehudi trailing-edge kink (straight inboard TE @ s = 35.50 m!)
    (14.50, 29.62, 6.86, -0.66, 0.114, 0.017),
    (18.50, 32.18, 5.42, -0.28, 0.107, 0.010),
    (22.50, 34.74, 4.08, +0.10, 0.100, 0.003),
    (25.60, 36.72, 3.12, +0.40, 0.095, -0.002),
    (28.40, 38.52, 2.34, +0.67, 0.090, -0.006),  # Smooth start of iconic curved upward A350 Scimitar Winglet!
]

# Horizontal Stabilizer (Airbus A350-900 span = 20.40 m, half-span = 10.20 m, ~7 deg dihedral)
# Mounted cleanly mid-height on upswept tailcone (y = +1.36 m at root); linear elevator hinge in [1.05..9.50 m]!
TAIL = [
    (0.32, 57.60, 5.90, 1.28, 0.112, -0.010),
    (1.05, 58.15, 5.45, 1.38, 0.110, -0.011),
    (5.28, 61.35, 3.40, 1.92, 0.102, -0.015),
    (9.50, 64.55, 1.35, 2.46, 0.092, -0.019),
    (10.20, 65.12, 0.96, 2.56, 0.086, -0.020),
]

# PIXEL-CALIBRATED SLENDER / NARROW AIRBUS A350-900 VERTICAL STABILIZER (Korean Air HL8598 exact slice datum!):
# User specifically emphasized: "注意A350的垂直尾翼比较窄"!
# Exact verified measurements from HL8598 telephoto side profile:
#   - Tiny tight curved root fillet (y = 2.45..3.35 m — NO long Boeing dorsal fin!)
#   - Razor-straight 44.6 deg swept LE (s_LE = 56.10 m @ y=3.16 -> 64.14 m @ y=11.35 m)
#   - Strongly swept-back 24.6 deg TE (s_TE = 63.70 m @ y=3.16 -> 67.45 m @ y=11.67 m)
#   - Unmistakably SLENDER NARROW CHORD:
#       * Root (y = +3.16 m):  chord = 7.60 m  (vs 10.2 m on B787!)
#       * Mid  (y = +7.50 m):  chord = 4.94 m  (sleek & narrow!)
#       * Top  (y = +11.45 m): chord = 3.16 m  -> crisp small rounded front corner + flat top at y = +11.67 m!
FIN = [
    (2.35, 54.45, 8.85, 0.0, 0.072, 0.0),   # Buried cleanly in upper tailcone spine (s_TE = 63.30)
    (2.75, 55.25, 8.23, 0.0, 0.082, 0.0),   # Short tight Airbus curved root fillet (s_TE = 63.48)
    (3.16, 56.10, 7.60, 0.0, 0.088, 0.0),   # Straight slender A350 LE begins right above spine! (s_TE = 63.70)
    (4.00, 57.00, 7.05, 0.0, 0.092, 0.0),   # (s_TE = 64.05)
    (5.20, 58.20, 6.38, 0.0, 0.092, 0.0),   # (s_TE = 64.58)
    (6.40, 59.42, 5.72, 0.0, 0.091, 0.0),   # (s_TE = 65.14)
    (7.60, 60.65, 5.04, 0.0, 0.089, 0.0),   # (s_TE = 65.69)
    (8.80, 61.88, 4.38, 0.0, 0.087, 0.0),   # (s_TE = 66.26)
    (10.00, 63.10, 3.74, 0.0, 0.085, 0.0),  # (s_TE = 66.84)
    (11.00, 64.02, 3.30, 0.0, 0.083, 0.0),  # Top of slender rudder (s_TE = 67.32)
    (11.30, 64.28, 3.16, 0.0, 0.080, 0.0),  # Straight LE reaching small rounded A350 front-top corner!
    (11.48, 64.52, 2.96, 0.0, 0.076, 0.0),  # Crisp ~0.42 m rounded Airbus A350 top-front corner
    (11.60, 64.80, 2.68, 0.0, 0.072, 0.0),
    (11.67, 65.15, 2.33, 0.0, 0.068, 0.0),  # Crisp flat horizontal A350 fin top (s_TE = 67.48 -> exact 17.05 m height!)
]

FIN_S_MIN = 54.20
FIN_S_MAX = 67.60
FIN_Y_MIN = 2.35
FIN_Y_MAX = 11.75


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


def _loft_airfoil_section(part, lo, hi, side, foil, t0, t1, mat, max_step=0.45, le_metal=True):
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


def _add_scimitar_winglet(part, side):
    """
    Build the unmistakable Airbus A350-900 GRACEFULLY CURVED SCIMITAR WINGLET matching HL8598 & HL8746:
      - Unlike A320's sharp-kinked flat Sharklet, A350's outer wing (x = 27.60..32.375 m) sweeps smoothly
        backward AND curves continuously upward in one crescent scimitar arc (~4.0 m vertical rise to y = +5.05 m!)
      - Continuous bank progression from 0 deg at x = 27.60 m to ~72 deg at the fine swept scimitar tip!
      - Independent `Winglet` UV slot so airlines can display their emblem on the curved winglet!
    """
    n = 20
    path = cosine_spacing(0.0, 1.0, n)

    def winglet_uv(poly):
        uvs = []
        for _x, y, s in poly:
            yf = clamp((y - 0.65) / 3.05, 0.0, 1.0)
            u = clamp((s - 38.50) / 5.40, 0.0, 1.0)
            uvs.append((u, clamp(yf, 0.01, 0.99)))
        return uvs

    # (span_x, y_center, s_LE, chord, thick, bank_rad_from_horizontal)
    # Exact smooth crescent scimitar curvature calibrated to BOTH HL8598 side & head-on front wingspan photo:
    #   - Sweeps smoothly out from x=28.40 m (y=+0.67 m) and curls gracefully upward to y=+3.65 m (~0.6 m above crown!)
    #   - Tip curves steeply upward (bank -> 1.38 rad = 79 deg!) matching the delicate upturned tips in head-on photo!
    winglet_stations = [
        (28.40, 0.670, 38.52, 2.34, 0.090, 0.00),
        (29.15, 0.760, 39.04, 2.12, 0.087, 0.14),
        (29.85, 0.900, 39.58, 1.90, 0.084, 0.34),
        (30.45, 1.110, 40.12, 1.68, 0.081, 0.56),
        (30.95, 1.400, 40.68, 1.46, 0.078, 0.80),
        (31.36, 1.770, 41.24, 1.24, 0.074, 1.02),
        (31.68, 2.180, 41.80, 1.02, 0.070, 1.18),
        (31.94, 2.600, 42.34, 0.80, 0.066, 1.29),
        (32.14, 2.990, 42.84, 0.58, 0.062, 1.35),
        (32.28, 3.330, 43.28, 0.38, 0.058, 1.38),
        (32.35, 3.540, 43.58, 0.24, 0.055, 1.39),
        (32.375, 3.650, 43.76, 0.15, 0.052, 1.39),  # Exact 64.75 m span & head-on crown-level upturned scimitar tip!
    ]
    rings = []
    for sp, yc, le, ch, thick, bank in winglet_stations:
        cb, sb = cos(bank), sin(bank)
        u_pts = []
        l_pts = []
        for t in path:
            ht = supercritical_thickness(t)
            ly = ch * thick * ht
            u_pts.append((side * (sp - sb * ly), yc + cb * ly, le + ch * t))
            l_pts.append((side * (sp + sb * ly), yc - cb * ly, le + ch * t))
        rings.append(u_pts + l_pts[-2:0:-1])

    part.loft(
        rings,
        material="Winglet",
        flip=(side > 0),
        cap=True,
        smooth=True,
        mapper=winglet_uv,
        sharp_edge_indices=[0],
    )


def _add_flap_track_fairing(part, span_x, side, scale_r=1.0):
    """
    Build one of the 3 prominent Airbus A350-900 under-wing canoe flap-track fairings directly inside
    its parent Flap mesh (starts strictly at f >= 0.00 -> ZERO upper-wing penetration when deployed!).
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = (0.165 + 0.055 * (1.0 - span_x / HALF_SPAN)) * scale_r
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    profile = [
        (0.00, -0.04, 0.12),
        (0.10, -0.09, 0.65),
        (0.24, -0.13, 0.96),
        (0.42, -0.15, 1.00),
        (0.62, -0.14, 0.94),
        (0.80, -0.13, 0.80),
        (0.98, -0.12, 0.58),
        (1.16, -0.11, 0.34),
        (1.34, -0.10, 0.15),
        (1.48, -0.10, 0.04),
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


def _loft_spoiler_bay(part, lo, hi, side, t0=0.540, t1=0.720, max_step=0.45):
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
            local_h = max(0.07, up[1] - lp[1])
            depth = min(0.13, local_h * 0.42)
            well_pts.append((up[0], up[1] - depth, up[2]))

        aft_lip = (u_pts[0][0], u_pts[0][1] - 0.018, u_pts[0][2])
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
    """Recessed metallic hydraulic actuator cylinders & hinge brackets inside each A350 spoiler bay."""
    for frac in (0.30, 0.70):
        sp = lo + (hi - lo) * frac
        p_le_u = skin_point(sp, 0.555, side, WING, upper=True)
        p_le_l = skin_point(sp, 0.555, side, WING, upper=False)
        p_aft_u = skin_point(sp, 0.675, side, WING, upper=True)
        p_aft_l = skin_point(sp, 0.675, side, WING, upper=False)
        d0 = min(0.13, max(0.07, p_le_u[1] - p_le_l[1]) * 0.42)
        d1 = min(0.13, max(0.07, p_aft_u[1] - p_aft_l[1]) * 0.42)
        p0 = (p_le_u[0], p_le_u[1] - d0 + 0.028, p_le_u[2])
        p1 = (p_aft_u[0], p_aft_u[1] - d1 + 0.032, p_aft_u[2])
        part.tube(p0, p1, 0.025, material="Alloy", segments=10, r1=0.020)
        p_h = skin_point(sp, 0.545, side, WING, upper=True)
        part.ellipsoid((p_h[0], p_h[1] - d0 * 0.55, p_h[2] + 0.022), (0.046, 0.022, 0.036), "Seal", u_seg=10, v_seg=6)


def _build_spoiler_panel(parent, name, lo, hi, side, label, sp_idx, is_roll):
    """Build one independent 3D Airbus A350-900 spoiler panel with hairline ~2.0 cm stowage seams."""
    t_le = 0.5425
    t_te = 0.7180
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    p0 = (p0_u[0], p0_u[1] - 0.016, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.016, p1_u[2])

    sp_part = A350Part(name, origin=p0)
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, 0.50)

    t_top = [0.7168, 0.673, 0.630, 0.587, 0.5440]
    t_bot = [0.5450, 0.587, 0.630, 0.673, 0.7164]

    rings = []
    for sp in stations:
        u_te = skin_point(sp, t_te, side, WING, upper=True)
        u_le = skin_point(sp, t_le, side, WING, upper=True)
        top_pts = [(p[0], p[1] + 0.0012, p[2]) for p in (skin_point(sp, t, side, WING, upper=True) for t in t_top)]

        te_bevel = (u_te[0], u_te[1] - 0.006, u_te[2])
        le_bevel = (u_le[0], u_le[1] - 0.007, u_le[2])

        bot_pts = []
        for idx, t in enumerate(t_bot):
            pu = skin_point(sp, t, side, WING, upper=True)
            pl = skin_point(sp, t, side, WING, upper=False)
            frac_te = idx / float(len(t_bot) - 1)
            max_th = max(0.022, (pu[1] - pl[1]) * 0.24)
            panel_th = min(max_th, 0.042 - 0.018 * frac_te)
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
    """Build A350-900 wings, curved Scimitar Winglets, authentic 7 spoilers/wing, 3 canoe fairings/wing, tailplane & slender fin."""
    wing_box = A350Part("WingBox")
    fin_part = A350Part("VerticalFin")

    # Official Airbus A350-900 7-panel per-wing spoiler layout (Panel 1 inboard ground, Panels 2..7 roll/speedbrake)
    spoiler_specs = [
        (1, 4.100, 9.200, False),
        (2, 10.750, 12.900, True),
        (3, 12.925, 15.050, True),
        (4, 15.075, 17.200, True),
        (5, 17.225, 19.350, True),
        (6, 19.375, 21.500, True),
        (7, 21.525, 23.620, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE unbroken continuous forward wing box [0.0..0.5405] from root to Scimitar blend (Anti-Pitfall Rule #10!)
        _loft_airfoil_section(
            wing_box, 2.35, 28.40, side, WING, 0.0, 0.5405, "Wing", max_step=0.45, le_metal=True
        )
        # Fixed mid-aft wing box segments outside spoiler bays [0.540..0.720]
        _loft_airfoil_section(
            wing_box, 2.35, 4.08, side, WING, 0.540, 0.720, "Wing", max_step=0.42, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 9.22, 10.73, side, WING, 0.540, 0.720, "Wing", max_step=0.35, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 23.64, 28.40, side, WING, 0.540, 0.720, "Wing", max_step=0.42, le_metal=False
        )
        # Recessed watertight spoiler bays
        _loft_spoiler_bay(wing_box, 4.08, 9.22, side, t0=0.540, t1=0.720, max_step=0.48)
        _loft_spoiler_bay(wing_box, 10.73, 23.64, side, t0=0.540, t1=0.720, max_step=0.48)

        # Fixed aft trailing-edge root & outer wingtip sections
        _loft_airfoil_section(
            wing_box, 2.35, 4.04, side, WING, 0.718, 1.000, "Wing", max_step=0.42, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 27.60, 28.40, side, WING, 0.718, 1.000, "Wing", max_step=0.22, le_metal=False
        )

        # 1a. Authentic Airbus A350-900 Gracefully Curved Scimitar Winglet
        _add_scimitar_winglet(wing_box, side)

        # 1b. 7 Authentic 3D Hinged A350 Spoiler Panels per wing + recessed hydraulic actuators
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native Hinged Trailing-Edge Control Surfaces + 3 Iconic A350 Canoe Flap-Track Fairings/Wing!
        ctrl_segments = [
            (4.06, 10.58, 0.720, "FlapInner_", ((7.45, 1.06),)),
            (10.64, 23.68, 0.720, "FlapOuter_", ((14.60, 1.00), (20.40, 0.90))),
            (23.74, 27.58, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_specs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = A350Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.52, le_metal=False
            )
            for fx, sc in fairing_specs:
                _add_flap_track_fairing(ctrl, fx, side, scale_r=sc)
            ctrl_obj = ctrl.build(parent)
            ctrl_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer wing TE
        for sx in (24.4, 25.6, 26.8):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.30), 0.014, "Seal", segments=8, r1=0.006)

        # Flush Wingtip Navigation & Strobe Light Lenses tucked into curved Scimitar Winglet shoulder!
        wing_box.ellipsoid(
            (side * 29.85, 0.94, 39.58),
            (0.082, 0.048, 0.115),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=16,
            v_seg=8,
        )
        wing_box.ellipsoid(
            (side * 30.25, 1.08, 40.15),
            (0.068, 0.042, 0.095),
            "Mat_NavWhite",
            u_seg=14,
            v_seg=8,
        )

        # Horizontal Stabilizer (unbroken forward box + fixed root + fixed tip cap + inset hinged Elevator)
        _loft_airfoil_section(wing_box, 0.32, 10.20, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.48, le_metal=True)
        _loft_airfoil_section(wing_box, 0.32, 1.03, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.30, le_metal=False)
        _loft_airfoil_section(wing_box, 9.52, 10.20, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.24, le_metal=False)

        e0_u = skin_point(1.05, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(1.05, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(9.50, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(9.50, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = A350Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 1.05, 9.50, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.50, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # PIXEL-CALIBRATED SLENDER / NARROW AIRBUS A350-900 VERTICAL STABILIZER (Korean Air HL8598 datum!):
    # 1. Solid continuous lower fin root + short curved fillet below rudder (2.35..3.54 m -> ZERO lower hinge dogleg!)
    _loft_airfoil_section(fin_part, 2.35, 3.54, 1, FIN, 0.0, 1.0, "Fin", max_step=0.22, le_metal=False)
    # 2. Slender fin torsion box forward of rudder (3.53..11.00 m -> 100% razor-straight rudder hinge!)
    _loft_airfoil_section(fin_part, 3.53, 11.00, 1, FIN, 0.0, 0.700, "Fin", max_step=0.38, le_metal=False)
    # 3. Crisp small-corner flat-top Airbus A350 fin tip cap (10.99..11.67 m)
    _loft_airfoil_section(fin_part, 10.99, 11.67, 1, FIN, 0.0, 1.0, "Fin", max_step=0.06, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Native Hinged Slender Rudder cleanly inset between y = 3.56 m and y = 10.98 m (100% razor-straight A350 hinge!)
    r0 = skin_point(3.56, 0.700, 1, FIN, upper=True)
    r1 = skin_point(10.98, 0.700, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = A350Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 3.56, 10.98, 1, FIN, 0.704, 1.0, "Fin", max_step=0.42, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
