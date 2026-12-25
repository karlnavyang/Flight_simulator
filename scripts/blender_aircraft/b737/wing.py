"""Boeing 737-800 (737-8) swept wing, tall single upward Blended Winglets (NO lower ventral fin!),
3 canoe flap-track fairings/wing, 6 spoilers/wing with recessed bays, tailplane & dorsal-kink vertical fin."""

from math import atan2, cos, pi, sin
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
from b737.materials import B737Part, HALF_SPAN

# Boeing 737-800 Main Wing Planform (up to blended winglet bend root at x = 16.95 m; upward winglet reaches x = 17.895 m = 35.79 m span!)
# Columns: (span_x, s_LE, chord, y_height, thick_ratio, incidence_rad)
#   - 25 deg quarter-chord sweep, ~6 deg dihedral, classic Yehudi trailing-edge kink at x = 5.65 m!
WING = [
    (1.45, 14.30, 6.55, -1.25, 0.138, 0.042),
    (2.35, 14.78, 6.07, -1.16, 0.134, 0.039),
    (4.00, 15.66, 5.19, -0.99, 0.126, 0.033),
    (5.65, 16.55, 4.30, -0.81, 0.120, 0.026),  # Yehudi trailing-edge kink (straight inboard TE @ s=20.85 m!)
    (8.00, 17.82, 3.68, -0.54, 0.114, 0.018),
    (10.50, 19.18, 3.02, -0.25, 0.108, 0.011),
    (13.00, 20.54, 2.38, +0.05, 0.103, 0.004),
    (15.20, 21.74, 1.82, +0.31, 0.098, -0.003),
    (16.95, 22.69, 1.36, +0.52, 0.094, -0.008),  # Base of tall single upward Blended Winglet!
]

# Horizontal Stabilizer (Boeing 737-8 span = 14.36 m, half-span = 7.18 m, ~7 deg dihedral)
# Strictly linear hinge axis along elevator span (0.82..6.66 m) so elevator tucks 100% flush!
TAIL = [
    (0.25, 33.88, 3.55, 0.72, 0.116, -0.010),
    (0.82, 34.26, 3.31, 0.79, 0.114, -0.011),
    (3.75, 36.22, 2.09, 1.15, 0.104, -0.015),
    (6.66, 38.17, 0.88, 1.51, 0.095, -0.019),
    (7.18, 38.56, 0.62, 1.58, 0.090, -0.020),
]

# Vertical Stabilizer / Fin matching ANA JA83AN + User Red-Line Markup:
#   - Broad, bold Boeing 737-800 vertical tail area with steeper, more upright trailing edge!
#   - Trailing edge runs straight from s_TE = 36.70 m at root (y=1.60) to s_TE = 38.45 m at tip (y=8.90) (~13.5 deg!)
#   - Arrow-straight leading edge all the way to crisp tight top-front corner + flat horizontal top cap!
FIN = [
    (1.60, 26.80, 9.90, 0.0, 0.068, 0.0),   # Forward dorsal fin strake buried cleanly in spine (s_TE = 36.70)
    (2.15, 28.15, 8.68, 0.0, 0.078, 0.0),   # Sweeping dorsal fillet along upper fuselage (s_TE = 36.83)
    (2.75, 29.85, 7.13, 0.0, 0.086, 0.0),   # Approaching dorsal-to-fin knee (s_TE = 36.98)
    (3.05, 30.85, 6.20, 0.0, 0.094, 0.0),   # Iconic Boeing 737 dorsal fin kink! (s_TE = 37.05)
    (4.60, 32.18, 5.24, 0.0, 0.096, 0.0),   # Broad bold fin chord (s_TE = 37.42)
    (6.50, 33.82, 4.05, 0.0, 0.095, 0.0),   # (s_TE = 37.87)
    (8.15, 35.24, 3.03, 0.0, 0.093, 0.0),   # Top of rudder (s_TE = 38.27)
    (8.62, 35.65, 2.73, 0.0, 0.091, 0.0),   # Straight leading edge continues all the way up!
    (8.78, 35.79, 2.63, 0.0, 0.089, 0.0),   # Tight crisp ~12 cm corner fillet (NO 787 giant round bevel!)
    (8.86, 35.89, 2.55, 0.0, 0.085, 0.0),
    (8.90, 36.02, 2.43, 0.0, 0.080, 0.0),   # Crisp flat horizontal Boeing 737-800 fin top (s_TE = 38.45)!
]

FIN_S_MIN = 26.60
FIN_S_MAX = 38.65
FIN_Y_MIN = 1.60
FIN_Y_MAX = 8.95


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


def _add_blended_winglet(part, side):
    """
    Build the authentic Boeing 737-800 (737-8) SINGLE UPWARD BLENDED WINGLET matching ANA JA64AN Photo 2:
      - Graceful wide-radius upward circular transition knee starting seamlessly from x = 16.95 m (y = 0.52 m)
      - Sweeps tall and cleanly upward to y = +2.95 m (~2.43 m tall above wingtip, canted ~14 deg outward)
      - Strictly UPWARD ONLY — NO lower downward ventral feather!
    """
    n = 18
    path = cosine_spacing(0.0, 1.0, n)

    def winglet_uv(poly):
        uvs = []
        for _x, y, s in poly:
            yf = clamp((y - 0.50) / 2.48, 0.0, 1.0)
            u = clamp((s - 22.65) / 2.55, 0.0, 1.0)
            uvs.append((u, clamp(yf, 0.01, 0.99)))
        return uvs

    # (span_x, y_center, s_LE, chord, thick, bank_rad_from_horizontal)
    # Smooth blended transition knee (0.0 -> 1.34 rad = ~77 deg upright, ~13 deg outward cant)
    blended_stations = [
        (16.95, 0.520, 22.69, 1.36, 0.094, 0.00),
        (17.12, 0.545, 22.78, 1.32, 0.092, 0.24),
        (17.27, 0.610, 22.88, 1.27, 0.090, 0.56),
        (17.39, 0.725, 23.00, 1.21, 0.088, 0.92),
        (17.48, 0.895, 23.16, 1.14, 0.086, 1.18),
        (17.55, 1.140, 23.35, 1.06, 0.084, 1.31),
        (17.64, 1.540, 23.66, 0.92, 0.080, 1.34),
        (17.73, 1.980, 24.00, 0.76, 0.076, 1.34),
        (17.81, 2.400, 24.34, 0.58, 0.072, 1.34),
        (17.87, 2.740, 24.62, 0.42, 0.068, 1.33),
        (17.895, 2.910, 24.80, 0.28, 0.064, 1.32),
        (17.900, 2.960, 24.92, 0.16, 0.060, 1.30),
    ]
    rings = []
    for sp, yc, le, ch, thick, bank in blended_stations:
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
    Build one of the 3 prominent Boeing 737 under-wing canoe flap-track fairings directly inside
    its parent Flap mesh so it droops 100% synchronously with flaps (Anti-Pitfall Rule #7!).
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = (0.105 + 0.038 * (1.0 - span_x / HALF_SPAN)) * scale_r
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    # Starts cleanly AT/AFT of the flap hinge (f=0.00) so it NEVER pokes through the top of the flap when deployed!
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
    """Recessed metallic hydraulic actuator cylinders & hinge brackets inside each 737 spoiler bay."""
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
    """Build one independent 3D Boeing 737-8 spoiler panel with hairline ~1.8 cm stowage seams."""
    t_le = 0.5425
    t_te = 0.7180
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    p0 = (p0_u[0], p0_u[1] - 0.012, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.012, p1_u[2])

    sp_part = B737Part(name, origin=p0)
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
    """Build B737-8 main wings, AT split-scimitar winglets, 12 3D spoilers, 3 canoe fairings/wing, tailplane & fin."""
    wing_box = B737Part("WingBox")
    fin_part = B737Part("VerticalFin")

    # Authentic Boeing 737 MAX 8 per-wing 6-panel spoiler layout (2 inboard ground + 4 outboard flight/roll)
    spoiler_specs = [
        (1, 2.460, 3.920, False),
        (2, 3.940, 5.400, False),
        (3, 5.750, 7.500, True),
        (4, 7.520, 9.270, True),
        (5, 9.290, 11.040, True),
        (6, 11.060, 12.820, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE unbroken continuous forward wing box [0.0..0.5405] from root to winglet base (Anti-Pitfall Rule #6!)
        _loft_airfoil_section(
            wing_box, 1.45, 16.95, side, WING, 0.0, 0.5405, "Wing", max_step=0.30, le_metal=True
        )
        # Fixed mid-aft wing box segments outside spoiler bays [0.540..0.720]
        _loft_airfoil_section(
            wing_box, 1.45, 2.44, side, WING, 0.540, 0.720, "Wing", max_step=0.32, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 5.42, 5.73, side, WING, 0.540, 0.720, "Wing", max_step=0.20, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 12.84, 16.95, side, WING, 0.540, 0.720, "Wing", max_step=0.30, le_metal=False
        )
        # Recessed watertight spoiler bays
        _loft_spoiler_bay(wing_box, 2.44, 5.42, side, t0=0.540, t1=0.720, max_step=0.34)
        _loft_spoiler_bay(wing_box, 5.73, 12.84, side, t0=0.540, t1=0.720, max_step=0.34)

        # Fixed aft trailing-edge root & outer wingtip sections
        _loft_airfoil_section(
            wing_box, 1.45, 2.40, side, WING, 0.718, 1.000, "Wing", max_step=0.32, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 16.66, 16.95, side, WING, 0.718, 1.000, "Wing", max_step=0.18, le_metal=False
        )

        # 1a. Authentic Boeing 737-800 Single Upward Blended Winglet (NO lower downward feather!)
        _add_blended_winglet(wing_box, side)

        # 1b. 6 Authentic 3D Hinged Spoiler Panels per wing + recessed actuator hardware
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native Hinged Trailing-Edge Control Surfaces + 3 Iconic Canoe Flap Track Fairings/Wing!
        ctrl_segments = [
            (2.41, 5.65, 0.720, "FlapInner_", ((3.80, 1.05),)),
            (5.68, 12.90, 0.720, "FlapOuter_", ((7.65, 1.02), (11.45, 0.94))),
            (12.94, 16.65, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_specs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = B737Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.38, le_metal=False
            )
            for fx, sc in fairing_specs:
                _add_flap_track_fairing(ctrl, fx, side, scale_r=sc)
            ctrl_obj = ctrl.build(parent)
            ctrl_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer wing & upper winglet TE
        for sx in (13.8, 15.1, 16.4):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.22), 0.011, "Seal", segments=8, r1=0.005)

        # Flush Wingtip Navigation & Strobe Light Lenses sleekly tucked into AT winglet bend leading shoulder
        wing_box.ellipsoid(
            (side * 17.27, 0.60, 22.90),
            (0.062, 0.035, 0.088),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=16,
            v_seg=8,
        )
        wing_box.ellipsoid(
            (side * 17.34, 0.62, 23.38),
            (0.052, 0.032, 0.072),
            "Mat_NavWhite",
            u_seg=14,
            v_seg=8,
        )

        # Horizontal Stabilizer (unbroken forward box + fixed root + fixed tip cap + inset hinged Elevator)
        _loft_airfoil_section(wing_box, 0.25, 7.18, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.35, le_metal=True)
        _loft_airfoil_section(wing_box, 0.25, 0.80, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.28, le_metal=False)
        _loft_airfoil_section(wing_box, 6.68, 7.18, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.18, le_metal=False)

        e0_u = skin_point(0.82, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(0.82, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(6.66, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(6.66, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = B737Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 0.82, 6.66, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.38, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # Vertical Stabilizer with broad Boeing 737-800 chord, upright trailing edge & razor-straight rudder hinge!
    # 1. Forward dorsal fillet + fin torsion box from spine root (1.60 m) up to rudder top (8.15 m)
    _loft_airfoil_section(fin_part, 1.60, 8.15, 1, FIN, 0.0, 0.720, "Fin", max_step=0.30, le_metal=False)
    # 2. Fixed lower aft root below rudder (1.60..3.05 m -> keeps rudder hinge 100% straight above dorsal kink!)
    _loft_airfoil_section(fin_part, 1.60, 3.05, 1, FIN, 0.718, 1.0, "Fin", max_step=0.28, le_metal=False)
    # 3. Smooth dense flat-top fin tip cap (8.14..8.90 m)
    _loft_airfoil_section(fin_part, 8.14, 8.90, 1, FIN, 0.0, 1.0, "Fin", max_step=0.05, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Native Hinged Rudder cleanly inset between y = 3.07 m and y = 8.12 m (100% straight hinge line!)
    r0 = skin_point(3.07, 0.720, 1, FIN, upper=True)
    r1 = skin_point(8.12, 0.720, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = B737Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 3.07, 8.12, 1, FIN, 0.724, 1.0, "Fin", max_step=0.36, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
