"""Airbus A320neo swept supercritical wing, single upward Airbus Sharklets (35.80 m span),
3 canoe flap-track fairings/wing, authentic 5 spoilers/wing with recessed bays, tailplane &
pixel-calibrated Airbus A320 vertical stabilizer (short curved fillet + arrow-straight LE + flat top)."""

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
from a320.materials import A320Part, HALF_SPAN

# Airbus A320neo Main Wing Planform (up to Sharklet bend root at x = 16.78 m; Sharklet reaches x = 17.90 m = 35.80 m span!)
# Columns: (span_x, s_LE, chord, y_height, thick_ratio, incidence_rad)
#   - 25 deg quarter-chord sweep, ~5.1 deg dihedral, Yehudi trailing-edge kink at x = 6.10 m!
WING = [
    (1.50, 12.60, 6.75, -1.26, 0.140, 0.040),
    (2.45, 13.10, 6.25, -1.17, 0.136, 0.037),
    (4.20, 14.02, 5.33, -1.01, 0.128, 0.031),
    (6.10, 15.02, 4.33, -0.83, 0.121, 0.024),  # Yehudi trailing-edge kink (straight inboard TE @ s = 19.35 m!)
    (8.40, 16.25, 3.68, -0.60, 0.114, 0.017),
    (10.80, 17.52, 3.00, -0.35, 0.108, 0.010),
    (13.10, 18.74, 2.36, -0.10, 0.102, 0.004),
    (15.20, 19.86, 1.78, +0.13, 0.097, -0.002),
    (16.78, 20.70, 1.34, +0.31, 0.093, -0.007),  # Base of sleek single upward Airbus Sharklet!
]

# Horizontal Stabilizer (Airbus A320 span = 12.45 m, half-span = 6.225 m, ~6 deg dihedral)
# Strictly linear hinge axis along elevator span (0.72..5.78 m) so elevator tucks 100% flush!
TAIL = [
    (0.22, 32.25, 3.38, 0.56, 0.114, -0.010),
    (0.72, 32.58, 3.16, 0.62, 0.112, -0.011),
    (3.25, 34.25, 2.04, 0.90, 0.103, -0.015),
    (5.78, 35.92, 0.92, 1.18, 0.094, -0.019),
    (6.225, 36.26, 0.66, 1.24, 0.088, -0.020),
]

# Pixel-Calibrated Airbus A320neo Vertical Stabilizer (exact StarFlyer JA31MC + Airbus APM 11.76 m datum!):
#   - Short sleek Airbus curved root fillet (y = 1.60..2.80 m, NO long Boeing 737 dorsal knee!)
#   - Arrow-straight leading edge (s_LE: 30.39 m @ y=2.80 -> 34.92 m @ y=7.74 m, ~42 deg sweep)
#   - Upright steep trailing edge (s_TE: 35.42 m @ y=2.40 -> 36.88 m @ y=7.83 m, ~15.5 deg!)
#   - Crisp tight ~10 cm front-top corner fillet + flat horizontal Airbus fin top at y = 7.83 m!
FIN = [
    (1.60, 28.45, 6.80, 0.0, 0.072, 0.0),   # Buried cleanly in upper tailcone spine (s_TE = 35.25)
    (2.15, 29.35, 6.02, 0.0, 0.084, 0.0),   # Smooth short Airbus curved root fillet (s_TE = 35.37)
    (2.50, 29.96, 5.50, 0.0, 0.090, 0.0),   # Blending cleanly into straight LE (s_TE = 35.46)
    (2.80, 30.39, 5.14, 0.0, 0.094, 0.0),   # Straight Airbus LE begins (s_TE = 35.53)
    (4.00, 31.51, 4.32, 0.0, 0.096, 0.0),   # (s_TE = 35.83)
    (5.00, 32.43, 3.69, 0.0, 0.095, 0.0),   # (s_TE = 36.12)
    (6.00, 33.32, 3.07, 0.0, 0.093, 0.0),   # (s_TE = 36.39)
    (7.00, 34.21, 2.44, 0.0, 0.091, 0.0),   # (s_TE = 36.65)
    (7.45, 34.61, 2.17, 0.0, 0.089, 0.0),   # Top of rudder (s_TE = 36.78)
    (7.65, 34.81, 2.03, 0.0, 0.087, 0.0),   # Straight LE right up to tight corner!
    (7.75, 34.92, 1.94, 0.0, 0.084, 0.0),   # Tight crisp ~10 cm Airbus top-front corner
    (7.80, 35.00, 1.87, 0.0, 0.080, 0.0),
    (7.83, 35.10, 1.78, 0.0, 0.076, 0.0),   # Crisp flat horizontal Airbus A320 fin top (s_TE = 36.88)!
]

FIN_S_MIN = 28.20
FIN_S_MAX = 37.05
FIN_Y_MIN = 1.60
FIN_Y_MAX = 7.90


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


def _loft_airfoil_section(part, lo, hi, side, foil, t0, t1, mat, max_step=0.35, le_metal=True):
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


def _add_sharklet(part, side):
    """
    Build the authentic Airbus A320neo SINGLE UPWARD SHARKLET matching StarFlyer JA31MC:
      - Smooth aerodynamic blended knee starting seamlessly from x = 16.78 m (y = 0.31 m)
      - Tall (~2.42 m above wingtip -> y = +2.73 m), canted ~18 deg outward to exact x = 17.90 m (35.80 m span!)
      - Sleek Airbus swept-back leading edge tapering cleanly to a razor-refined Sharklet tip!
      - Strictly UPWARD ONLY — ZERO downward ventral fin!
    """
    n = 18
    path = cosine_spacing(0.0, 1.0, n)

    def sharklet_uv(poly):
        uvs = []
        for _x, y, s in poly:
            yf = clamp((y - 0.30) / 2.45, 0.0, 1.0)
            u = clamp((s - 20.68) / 2.85, 0.0, 1.0)
            uvs.append((u, clamp(yf, 0.01, 0.99)))
        return uvs

    # (span_x, y_center, s_LE, chord, thick, bank_rad_from_horizontal)
    # Airbus Sharklet is slightly more canted (~18 deg outward -> bank ~ 1.25 rad) and sweeps sharply aft!
    sharklet_stations = [
        (16.78, 0.310, 20.70, 1.34, 0.093, 0.00),
        (16.94, 0.340, 20.82, 1.28, 0.090, 0.28),
        (17.08, 0.425, 20.96, 1.21, 0.088, 0.62),
        (17.19, 0.560, 21.14, 1.13, 0.085, 0.94),
        (17.28, 0.745, 21.36, 1.04, 0.082, 1.15),
        (17.37, 1.020, 21.66, 0.94, 0.079, 1.24),
        (17.50, 1.420, 22.08, 0.80, 0.075, 1.26),
        (17.64, 1.850, 22.52, 0.65, 0.071, 1.26),
        (17.77, 2.260, 22.94, 0.49, 0.067, 1.26),
        (17.85, 2.540, 23.22, 0.35, 0.063, 1.25),
        (17.892, 2.685, 23.38, 0.23, 0.059, 1.24),
        (17.900, 2.735, 23.48, 0.14, 0.055, 1.22),
    ]
    rings = []
    for sp, yc, le, ch, thick, bank in sharklet_stations:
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
        mapper=sharklet_uv,
        sharp_edge_indices=[0],
    )


def _add_flap_track_fairing(part, span_x, side, scale_r=1.0):
    """
    Build one of the 3 prominent Airbus A320 under-wing canoe flap-track fairings directly inside
    its parent Flap mesh (starts strictly at f >= 0.00 -> ZERO upper-wing penetration when deployed!).
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = (0.105 + 0.036 * (1.0 - span_x / HALF_SPAN)) * scale_r
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    profile = [
        (0.00, -0.03, 0.12),
        (0.10, -0.06, 0.64),
        (0.24, -0.09, 0.95),
        (0.42, -0.10, 1.00),
        (0.62, -0.10, 0.94),
        (0.80, -0.09, 0.80),
        (0.98, -0.08, 0.58),
        (1.16, -0.07, 0.34),
        (1.32, -0.07, 0.15),
        (1.44, -0.07, 0.04),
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


def _loft_spoiler_bay(part, lo, hi, side, t0=0.540, t1=0.720, max_step=0.35):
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
            local_h = max(0.05, up[1] - lp[1])
            depth = min(0.085, local_h * 0.42)
            well_pts.append((up[0], up[1] - depth, up[2]))

        aft_lip = (u_pts[0][0], u_pts[0][1] - 0.014, u_pts[0][2])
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
    """Recessed metallic hydraulic actuator cylinders & hinge brackets inside each A320 spoiler bay."""
    for frac in (0.30, 0.70):
        sp = lo + (hi - lo) * frac
        p_le_u = skin_point(sp, 0.555, side, WING, upper=True)
        p_le_l = skin_point(sp, 0.555, side, WING, upper=False)
        p_aft_u = skin_point(sp, 0.675, side, WING, upper=True)
        p_aft_l = skin_point(sp, 0.675, side, WING, upper=False)
        d0 = min(0.085, max(0.05, p_le_u[1] - p_le_l[1]) * 0.42)
        d1 = min(0.085, max(0.05, p_aft_u[1] - p_aft_l[1]) * 0.42)
        p0 = (p_le_u[0], p_le_u[1] - d0 + 0.020, p_le_u[2])
        p1 = (p_aft_u[0], p_aft_u[1] - d1 + 0.025, p_aft_u[2])
        part.tube(p0, p1, 0.018, material="Alloy", segments=10, r1=0.014)
        p_h = skin_point(sp, 0.545, side, WING, upper=True)
        part.ellipsoid((p_h[0], p_h[1] - d0 * 0.55, p_h[2] + 0.015), (0.032, 0.016, 0.026), "Seal", u_seg=10, v_seg=6)


def _build_spoiler_panel(parent, name, lo, hi, side, label, sp_idx, is_roll):
    """Build one independent 3D Airbus A320neo spoiler panel with hairline ~1.8 cm stowage seams."""
    t_le = 0.5425
    t_te = 0.7180
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    p0 = (p0_u[0], p0_u[1] - 0.012, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.012, p1_u[2])

    sp_part = A320Part(name, origin=p0)
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, 0.40)

    t_top = [0.7168, 0.673, 0.630, 0.587, 0.5440]
    t_bot = [0.5450, 0.587, 0.630, 0.673, 0.7164]

    rings = []
    for sp in stations:
        u_te = skin_point(sp, t_te, side, WING, upper=True)
        u_le = skin_point(sp, t_le, side, WING, upper=True)
        top_pts = [(p[0], p[1] + 0.0010, p[2]) for p in (skin_point(sp, t, side, WING, upper=True) for t in t_top)]

        te_bevel = (u_te[0], u_te[1] - 0.0045, u_te[2])
        le_bevel = (u_le[0], u_le[1] - 0.0055, u_le[2])

        bot_pts = []
        for idx, t in enumerate(t_bot):
            pu = skin_point(sp, t, side, WING, upper=True)
            pl = skin_point(sp, t, side, WING, upper=False)
            frac_te = idx / float(len(t_bot) - 1)
            max_th = max(0.015, (pu[1] - pl[1]) * 0.24)
            panel_th = min(max_th, 0.028 - 0.012 * frac_te)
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
    """Build A320neo main wings, Sharklets, authentic 5 spoilers/wing, 3 canoe fairings/wing, tailplane & fin."""
    wing_box = A320Part("WingBox")
    fin_part = A320Part("VerticalFin")

    # Authentic Airbus A320neo per-wing 5-panel spoiler layout (Panel 1 inboard ground, Panels 2..5 roll/speedbrake)
    spoiler_specs = [
        (1, 2.580, 5.200, False),
        (2, 6.080, 7.820, True),
        (3, 7.840, 9.580, True),
        (4, 9.600, 11.340, True),
        (5, 11.360, 13.080, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE unbroken continuous forward wing box [0.0..0.5405] from root to Sharklet base (Anti-Pitfall Rule #10!)
        _loft_airfoil_section(
            wing_box, 1.50, 16.78, side, WING, 0.0, 0.5405, "Wing", max_step=0.30, le_metal=True
        )
        # Fixed mid-aft wing box segments outside spoiler bays [0.540..0.720]
        _loft_airfoil_section(
            wing_box, 1.50, 2.56, side, WING, 0.540, 0.720, "Wing", max_step=0.32, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 5.22, 6.06, side, WING, 0.540, 0.720, "Wing", max_step=0.22, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 13.10, 16.78, side, WING, 0.540, 0.720, "Wing", max_step=0.30, le_metal=False
        )
        # Recessed watertight spoiler bays
        _loft_spoiler_bay(wing_box, 2.56, 5.22, side, t0=0.540, t1=0.720, max_step=0.34)
        _loft_spoiler_bay(wing_box, 6.06, 13.10, side, t0=0.540, t1=0.720, max_step=0.34)

        # Fixed aft trailing-edge root & outer wingtip sections
        _loft_airfoil_section(
            wing_box, 1.50, 2.52, side, WING, 0.718, 1.000, "Wing", max_step=0.32, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 16.48, 16.78, side, WING, 0.718, 1.000, "Wing", max_step=0.18, le_metal=False
        )

        # 1a. Authentic Airbus A320neo Single Upward Sharklet
        _add_sharklet(wing_box, side)

        # 1b. 5 Authentic 3D Hinged Airbus A320 Spoiler Panels per wing + recessed actuator hardware
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native Hinged Trailing-Edge Control Surfaces + 3 Iconic Airbus Canoe Flap-Track Fairings/Wing!
        ctrl_segments = [
            (2.54, 6.08, 0.720, "FlapInner_", ((4.25, 1.04),)),
            (6.12, 13.15, 0.720, "FlapOuter_", ((8.40, 1.00), (11.75, 0.92))),
            (13.20, 16.46, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_specs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = A320Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.38, le_metal=False
            )
            for fx, sc in fairing_specs:
                _add_flap_track_fairing(ctrl, fx, side, scale_r=sc)
            ctrl_obj = ctrl.build(parent)
            ctrl_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer wing TE
        for sx in (13.8, 15.0, 16.2):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.22), 0.011, "Seal", segments=8, r1=0.005)

        # Flush Wingtip Navigation & Strobe Light Lenses tucked into Sharklet root shoulder (Anti-Pitfall Rule #20!)
        wing_box.ellipsoid(
            (side * 17.08, 0.42, 20.98),
            (0.058, 0.034, 0.082),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=16,
            v_seg=8,
        )
        wing_box.ellipsoid(
            (side * 17.16, 0.45, 21.48),
            (0.048, 0.030, 0.068),
            "Mat_NavWhite",
            u_seg=14,
            v_seg=8,
        )

        # Horizontal Stabilizer (unbroken forward box + fixed root + fixed tip cap + inset hinged Elevator)
        _loft_airfoil_section(wing_box, 0.22, 6.225, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.35, le_metal=True)
        _loft_airfoil_section(wing_box, 0.22, 0.70, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.25, le_metal=False)
        _loft_airfoil_section(wing_box, 5.80, 6.225, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.18, le_metal=False)

        e0_u = skin_point(0.72, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(0.72, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(5.78, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(5.78, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = A320Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 0.72, 5.78, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.36, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # Pixel-Calibrated Airbus A320neo Vertical Stabilizer (short curved root fillet + straight LE + flat top!)
    # 1. Forward root fillet + fin torsion box from spine root (1.60 m) up to rudder top (7.45 m)
    _loft_airfoil_section(fin_part, 1.60, 7.45, 1, FIN, 0.0, 0.720, "Fin", max_step=0.28, le_metal=False)
    # 2. Fixed lower aft root below rudder (1.60..2.56 m -> tall full-height Airbus rudder right above spine!)
    _loft_airfoil_section(fin_part, 1.60, 2.56, 1, FIN, 0.718, 1.0, "Fin", max_step=0.22, le_metal=False)
    # 3. Crisp flat-top Airbus fin tip cap (7.44..7.83 m)
    _loft_airfoil_section(fin_part, 7.44, 7.83, 1, FIN, 0.0, 1.0, "Fin", max_step=0.04, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Native Hinged Rudder cleanly inset between y = 2.58 m and y = 7.43 m (100% razor-straight Airbus hinge!)
    r0 = skin_point(2.58, 0.720, 1, FIN, upper=True)
    r1 = skin_point(7.43, 0.720, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = A320Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 2.58, 7.43, 1, FIN, 0.724, 1.0, "Fin", max_step=0.34, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
