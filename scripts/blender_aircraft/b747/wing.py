"""Boeing 747-8 Intercontinental high-sweep supercritical wing (37.5 deg sweep, 68.40 m span),
sleek Raked Wingtips (NO vertical winglets!), 4 canoe flap-track fairings/wing, 6 spoilers/wing
with recessed bays, swept tailplane & pixel-calibrated Boeing 747-8I jumbo vertical stabilizer."""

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
from b747.materials import B747Part, HALF_SPAN

# Boeing 747-8I Main Wing Planform (37.5 deg sweep, ~7 deg dihedral, half-span = 34.20 m = 68.40 m wingspan!)
# Columns: (span_x, s_LE, chord, y_height, thick_ratio, incidence_rad)
#   - Iconic deeply swept Boeing 747 wing with Yehudi trailing-edge kink at x = 12.20 m
#   - Sleek Raked Wingtips from x = 29.80 m to 34.20 m (matching Lufthansa D-ABYN Photo 1 — NO 747-400 winglets!)
WING = [
    (2.65, 22.80, 16.40, -1.95, 0.142, 0.042),
    (4.50, 24.15, 15.05, -1.78, 0.138, 0.039),
    (8.00, 26.75, 12.45, -1.42, 0.130, 0.033),
    (12.20, 29.85, 9.35, -0.96, 0.122, 0.026),  # Yehudi trailing-edge kink (straight inboard TE @ s = 39.20 m!)
    (16.00, 32.68, 7.95, -0.48, 0.115, 0.020),
    (20.00, 35.65, 6.50, +0.05, 0.109, 0.013),
    (24.00, 38.62, 5.10, +0.62, 0.104, 0.006),
    (27.50, 41.22, 3.92, +1.15, 0.099, -0.001),
    (29.80, 42.94, 3.18, +1.52, 0.095, -0.006),  # Start of iconic Boeing 747-8 Raked Wingtip!
    (31.20, 44.20, 2.50, +1.76, 0.091, -0.010),
    (32.50, 45.65, 1.78, +2.00, 0.087, -0.014),
    (33.50, 47.00, 1.08, +2.19, 0.083, -0.017),
    (34.20, 48.10, 0.42, +2.33, 0.079, -0.019),  # Sleek aerodynamic raked wingtip!
]

# Horizontal Stabilizer (Boeing 747-8 span = 22.40 m, half-span = 11.20 m, ~7 deg dihedral)
# Strictly linear hinge axis along elevator span (1.15..10.45 m) so elevator tucks 100% flush!
TAIL = [
    (0.45, 65.20, 6.60, 1.85, 0.118, -0.010),
    (1.15, 65.72, 6.22, 1.94, 0.116, -0.011),
    (5.80, 69.22, 3.74, 2.52, 0.105, -0.015),
    (10.45, 72.72, 1.26, 3.10, 0.095, -0.019),
    (11.20, 73.36, 0.85, 3.20, 0.090, -0.020),
]

# Pixel-Calibrated Boeing 747-8I Jumbo Vertical Stabilizer (Lufthansa D-ABYN + Boeing APM 19.35 m height!):
#   - Graceful curved Boeing 747 dorsal fillet (y = 2.40..4.40 m)
#   - Swept ~49 deg arrow-straight leading edge (s_LE: 61.20 @ y=4.40 -> 72.18 @ y=14.32 m)
#   - Crisp ~21.6 deg straight trailing edge (s_TE: 72.10 @ y=4.40 -> 76.25 @ y=14.45 m)
#   - Crisp tight ~16 cm top-front corner + flat horizontal Boeing 747-8 fin top cap at y = 14.45 m!
FIN = [
    (2.40, 56.40, 14.95, 0.0, 0.074, 0.0),   # Buried cleanly in upper tailcone spine (s_TE = 71.35)
    (3.25, 58.30, 13.38, 0.0, 0.084, 0.0),   # Smooth curved 747 dorsal fillet (s_TE = 71.68)
    (4.00, 60.20, 11.76, 0.0, 0.092, 0.0),   # Approaching straight LE (s_TE = 71.96)
    (4.40, 61.18, 10.94, 0.0, 0.096, 0.0),   # Straight 49-deg LE begins / Rudder bottom (s_TE = 72.12)
    (6.80, 63.88, 9.20, 0.0, 0.098, 0.0),    # (s_TE = 73.08)
    (9.50, 66.90, 7.26, 0.0, 0.097, 0.0),    # (s_TE = 74.16)
    (11.80, 69.48, 5.60, 0.0, 0.095, 0.0),   # (s_TE = 75.08)
    (13.75, 71.66, 4.20, 0.0, 0.092, 0.0),   # Top of rudder (s_TE = 75.86)
    (14.12, 72.08, 3.93, 0.0, 0.089, 0.0),   # Straight LE right up to tight corner!
    (14.30, 72.30, 3.78, 0.0, 0.086, 0.0),   # Crisp tight ~16 cm top-front corner
    (14.40, 72.46, 3.66, 0.0, 0.082, 0.0),
    (14.45, 72.64, 3.51, 0.0, 0.078, 0.0),   # Crisp flat horizontal Boeing 747-8 fin top (s_TE = 76.15)!
]

FIN_S_MIN = 56.00
FIN_S_MAX = 76.45
FIN_Y_MIN = 2.40
FIN_Y_MAX = 14.55


def wing_le_chord(span):
    le, c, *_ = interp(span, WING)
    return le, c


def skin_point(span, t, side, foil, upper=True):
    """Evaluate exact 3D supercritical airfoil skin coordinate in aircraft (x, y, s) space."""
    le, c, h, thick, inc = interp(span, foil)
    camber = (0.0140 * sin(pi * t) - 0.0042 * sin(2.0 * pi * t)) if foil is WING else 0.0
    half_t = supercritical_thickness(t)
    local_y = c * ((0.25 - t) * inc + camber + thick * half_t * (1.0 if upper else -1.0))
    if foil is FIN:
        return (local_y, span, le + c * t)
    bank = 0.0
    if foil is WING and span > 30.0:
        u = clamp((span - 30.0) / (HALF_SPAN - 30.0), 0.0, 1.0)
        bank = 0.16 * (u * u)
    return (side * (span - sin(bank) * local_y), h + cos(bank) * local_y, le + c * t)


def _loft_airfoil_section(part, lo, hi, side, foil, t0, t1, mat, max_step=0.65, le_metal=True):
    """Loft a smooth cosine-spaced airfoil spanwise segment between [lo, hi] and chord [t0, t1]."""
    n = 22 if t0 == 0.0 else 10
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
            if le_metal and t0 == 0.0 and t_mid < 0.042:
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


def _add_flap_track_fairing(part, span_x, side, scale_r=1.0):
    """
    Build one of the 4 iconic Boeing 747-8 under-wing canoe flap-track fairings directly inside
    its parent Flap mesh (starts strictly at f >= 0.00 -> ZERO upper-wing penetration when deployed!).
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = (0.155 + 0.065 * (1.0 - span_x / HALF_SPAN)) * scale_r
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    profile = [
        (0.00, -0.04, 0.12),
        (0.10, -0.09, 0.64),
        (0.24, -0.14, 0.95),
        (0.42, -0.16, 1.00),
        (0.62, -0.16, 0.94),
        (0.80, -0.14, 0.80),
        (0.98, -0.12, 0.58),
        (1.16, -0.11, 0.34),
        (1.32, -0.11, 0.15),
        (1.44, -0.11, 0.04),
    ]
    rings = []
    n_seg = 16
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


def _loft_spoiler_bay(part, lo, hi, side, t0=0.540, t1=0.720, max_step=0.65):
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
            depth = min(0.14, local_h * 0.40)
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
    """Recessed metallic hydraulic actuator cylinders & hinge brackets inside each 747-8 spoiler bay."""
    for frac in (0.30, 0.70):
        sp = lo + (hi - lo) * frac
        p_le_u = skin_point(sp, 0.555, side, WING, upper=True)
        p_le_l = skin_point(sp, 0.555, side, WING, upper=False)
        p_aft_u = skin_point(sp, 0.675, side, WING, upper=True)
        p_aft_l = skin_point(sp, 0.675, side, WING, upper=False)
        d0 = min(0.14, max(0.08, p_le_u[1] - p_le_l[1]) * 0.40)
        d1 = min(0.14, max(0.08, p_aft_u[1] - p_aft_l[1]) * 0.40)
        p0 = (p_le_u[0], p_le_u[1] - d0 + 0.032, p_le_u[2])
        p1 = (p_aft_u[0], p_aft_u[1] - d1 + 0.038, p_aft_u[2])
        part.tube(p0, p1, 0.028, material="Alloy", segments=8, r1=0.022)
        p_h = skin_point(sp, 0.545, side, WING, upper=True)
        part.ellipsoid((p_h[0], p_h[1] - d0 * 0.55, p_h[2] + 0.024), (0.048, 0.024, 0.038), "Seal", u_seg=8, v_seg=6)


def _build_spoiler_panel(parent, name, lo, hi, side, label, sp_idx, is_roll):
    """Build one independent 3D Boeing 747-8 spoiler panel with hairline ~2.2 cm stowage seams."""
    t_le = 0.5425
    t_te = 0.7180
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    p0 = (p0_u[0], p0_u[1] - 0.018, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.018, p1_u[2])

    sp_part = B747Part(name, origin=p0)
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, 0.70)

    t_top = [0.7168, 0.673, 0.630, 0.587, 0.5440]
    t_bot = [0.5450, 0.587, 0.630, 0.673, 0.7164]

    rings = []
    for sp in stations:
        u_te = skin_point(sp, t_te, side, WING, upper=True)
        u_le = skin_point(sp, t_le, side, WING, upper=True)
        top_pts = [(p[0], p[1] + 0.0015, p[2]) for p in (skin_point(sp, t, side, WING, upper=True) for t in t_top)]

        te_bevel = (u_te[0], u_te[1] - 0.006, u_te[2])
        le_bevel = (u_le[0], u_le[1] - 0.008, u_le[2])

        bot_pts = []
        for idx, t in enumerate(t_bot):
            pu = skin_point(sp, t, side, WING, upper=True)
            pl = skin_point(sp, t, side, WING, upper=False)
            frac_te = idx / float(len(t_bot) - 1)
            max_th = max(0.025, (pu[1] - pl[1]) * 0.22)
            panel_th = min(max_th, 0.044 - 0.018 * frac_te)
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
    """Build Boeing 747-8I swept raked wings, 12 3D spoilers, 4 canoe fairings/wing, tailplane & jumbo fin."""
    wing_box = B747Part("WingBox")
    fin_part = B747Part("VerticalFin")

    # 6 Spoilers per wing (2 inboard ground + 4 outboard flight/roll)
    spoiler_specs = [
        (1, 4.900, 8.200, False),
        (2, 8.230, 11.500, False),
        (3, 12.600, 15.600, True),
        (4, 15.630, 18.600, True),
        (5, 18.630, 21.600, True),
        (6, 21.630, 24.600, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE unbroken continuous forward wing box [0.0..0.5405] from root to raked wingtip!
        _loft_airfoil_section(
            wing_box, 2.65, HALF_SPAN, side, WING, 0.0, 0.5405, "Wing", max_step=0.60, le_metal=True
        )
        # Fixed mid-aft wing box segments outside spoiler bays [0.540..0.720]
        _loft_airfoil_section(
            wing_box, 2.65, 4.86, side, WING, 0.540, 0.720, "Wing", max_step=0.60, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 11.54, 12.56, side, WING, 0.540, 0.720, "Wing", max_step=0.40, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 24.64, HALF_SPAN, side, WING, 0.540, 0.720, "Wing", max_step=0.55, le_metal=False
        )
        # Recessed watertight spoiler bays
        _loft_spoiler_bay(wing_box, 4.86, 11.54, side, t0=0.540, t1=0.720, max_step=0.65)
        _loft_spoiler_bay(wing_box, 12.56, 24.64, side, t0=0.540, t1=0.720, max_step=0.65)

        # Fixed aft trailing-edge root & raked wingtip sections
        _loft_airfoil_section(
            wing_box, 2.65, 4.78, side, WING, 0.718, 1.000, "Wing", max_step=0.55, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 29.60, HALF_SPAN, side, WING, 0.718, 1.000, "Wing", max_step=0.45, le_metal=False
        )

        # 1b. 6 Authentic 3D Hinged Spoiler Panels per wing + recessed actuator hardware
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native Hinged Trailing-Edge Control Surfaces + 4 Iconic 747-8 Canoe Flap-Track Fairings/Wing!
        ctrl_segments = [
            (4.80, 12.20, 0.720, "FlapInner_", ((6.80, 1.08), (10.40, 1.04))),
            (12.26, 24.70, 0.720, "FlapOuter_", ((15.80, 1.00), (20.80, 0.94))),
            (24.76, 29.55, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_specs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = B747Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.70, le_metal=False
            )
            for fx, sc in fairing_specs:
                _add_flap_track_fairing(ctrl, fx, side, scale_r=sc)
            ctrl_obj = ctrl.build(parent)
            ctrl_obj["hinge"] = [(p1[0] - p0[0]) * side, (p1[1] - p0[1]) * side, (p1[2] - p0[2]) * side]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer raked wingtip TE
        for sx in (26.5, 29.2, 31.8):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.34), 0.015, "Seal", segments=8, r1=0.007)

        # Flush Wingtip Navigation & Strobe Light Lenses tucked into Raked Wingtip leading shoulder!
        p_nav = skin_point(33.40, 0.06, side, WING, upper=True)
        p_str = skin_point(33.85, 0.45, side, WING, upper=True)
        wing_box.ellipsoid(
            p_nav,
            (0.095, 0.055, 0.140),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=14,
            v_seg=8,
        )
        wing_box.ellipsoid(
            p_str,
            (0.080, 0.048, 0.115),
            "Mat_NavWhite",
            u_seg=12,
            v_seg=8,
        )

        # Horizontal Stabilizer (unbroken forward box + fixed root + fixed tip cap + inset hinged Elevator)
        _loft_airfoil_section(wing_box, 0.45, 11.20, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.60, le_metal=True)
        _loft_airfoil_section(wing_box, 0.45, 1.12, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.40, le_metal=False)
        _loft_airfoil_section(wing_box, 10.48, 11.20, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.30, le_metal=False)

        e0_u = skin_point(1.15, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(1.15, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(10.45, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(10.45, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = B747Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 1.15, 10.45, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.65, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # Pixel-Calibrated Boeing 747-8I Jumbo Vertical Stabilizer (y = 2.40..14.45 m!)
    _loft_airfoil_section(fin_part, 2.40, 13.75, 1, FIN, 0.0, 0.720, "Fin", max_step=0.55, le_metal=False)
    _loft_airfoil_section(fin_part, 2.40, 4.38, 1, FIN, 0.718, 1.0, "Fin", max_step=0.45, le_metal=False)
    _loft_airfoil_section(fin_part, 13.74, 14.45, 1, FIN, 0.0, 1.0, "Fin", max_step=0.07, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Full-height straight-hinge Boeing 747 Rudder cleanly inset between y = 4.42 m and y = 13.72 m!
    r0 = skin_point(4.42, 0.720, 1, FIN, upper=True)
    r1 = skin_point(13.72, 0.720, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = B747Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 4.42, 13.72, 1, FIN, 0.724, 1.0, "Fin", max_step=0.60, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
