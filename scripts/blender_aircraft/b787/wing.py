"""Boeing 787-9 Dreamliner swept supercritical flexible wing, iconic raked wingtips, tailplane & fin."""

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
from b787.materials import B787Part, HALF_SPAN

# Boeing 787-8 Swept Supercritical Wing Planform (half-span 30.06 m = 60.12 m wingspan, length 64.52 m)
# Shifted +2.30 m aft to sit balanced on the elongated 64.52 m fuselage!
WING = [
    (2.35, 23.45, 12.20, -1.58, 0.140, 0.045),
    (3.40, 24.08, 11.60, -1.48, 0.136, 0.042),
    (5.50, 25.35, 10.35, -1.25, 0.129, 0.036),
    (8.00, 26.85, 8.88, -0.94, 0.122, 0.030),
    (10.50, 28.35, 7.45, -0.60, 0.116, 0.024),  # Yehudi trailing-edge kink (s_TE ~ 35.8m)
    (13.50, 30.15, 6.45, -0.10, 0.111, 0.018),
    (16.50, 31.95, 5.55, 0.48, 0.106, 0.012),
    (19.50, 33.75, 4.65, 1.12, 0.102, 0.006),
    (22.50, 35.55, 3.80, 1.82, 0.098, -0.002),
    (25.20, 37.20, 3.05, 2.52, 0.094, -0.009),  # Start of iconic 787 Raked Wingtip!
    (26.50, 38.20, 2.50, 2.88, 0.091, -0.013),
    (27.70, 39.45, 1.90, 3.22, 0.087, -0.016),
    (28.75, 40.88, 1.28, 3.52, 0.083, -0.018),
    (29.55, 42.25, 0.74, 3.74, 0.080, -0.019),
    (30.06, 43.32, 0.34, 3.88, 0.078, -0.020),  # Razor-smooth curved raked tip!
]

# Horizontal Stabilizer (shifted +4.60 m aft for 64.52 m overall length)
# Strictly linear hinge axis along entire elevator span (1.15..10.05 m) so elevator sits 100% flush with zero step!
TAIL = [
    (0.45, 55.50, 5.45, 1.25, 0.120, -0.010),
    (2.20, 56.64, 4.71, 1.48, 0.114, -0.012),
    (6.20, 59.24, 3.04, 2.02, 0.105, -0.016),
    (10.05, 61.74, 1.44, 2.53, 0.097, -0.020),
    (10.65, 62.22, 1.10, 2.61, 0.092, -0.020),
]

# Vertical Stabilizer / Fin (shifted +4.60 m aft for 64.52 m overall length)
# Authentic Boeing 787 smooth rounded leading-edge fin tip curving into a gently upswept raked top edge!
FIN = [
    (1.90, 50.90, 11.20, 0.0, 0.094, 0.0),
    (3.10, 52.55, 9.85, 0.0, 0.096, 0.0),
    (4.20, 54.00, 8.65, 0.0, 0.098, 0.0),
    (7.60, 57.25, 6.35, 0.0, 0.098, 0.0),
    (11.25, 60.75, 3.95, 0.0, 0.096, 0.0),
    (11.45, 60.94, 3.82, 0.0, 0.095, 0.0),
    (11.70, 61.21, 3.62, 0.0, 0.093, 0.0),  # Smooth leading-edge tip fillet begins
    (11.92, 61.49, 3.41, 0.0, 0.091, 0.0),
    (12.10, 61.80, 3.15, 0.0, 0.088, 0.0),  # Generous rounded front-top corner matching real B787 photo
    (12.24, 62.14, 2.86, 0.0, 0.084, 0.0),
    (12.36, 62.58, 2.45, 0.0, 0.079, 0.0),  # Gently upswept top edge
    (12.46, 63.18, 1.88, 0.0, 0.073, 0.0),
    (12.54, 63.96, 1.13, 0.0, 0.066, 0.0),
    (12.60, 64.75, 0.36, 0.0, 0.058, 0.0),  # Sleek raked aft fin tip corner!
]

FIN_S_MIN = 50.60
FIN_S_MAX = 65.25
FIN_Y_MIN = 1.90
FIN_Y_MAX = 12.65


def wing_le_chord(span):
    le, c, *_ = interp(span, WING)
    return le, c


def skin_point(span, t, side, foil, upper=True):
    """Evaluate exact 3D supercritical airfoil skin coordinate in aircraft (x, y, s) space."""
    le, c, h, thick, inc = interp(span, foil)
    camber = (0.0145 * sin(pi * t) - 0.0045 * sin(2.0 * pi * t)) if foil is WING else 0.0
    half_t = supercritical_thickness(t)
    local_y = c * ((0.25 - t) * inc + camber + thick * half_t * (1.0 if upper else -1.0))
    if foil is FIN:
        return (local_y, span, le + c * t)
    # Gentle continuous upward bank along the outer raked wingtip (26m..30.06m) for realistic flex roll
    bank = 0.0
    if foil is WING and span > 25.5:
        u = clamp((span - 25.5) / (HALF_SPAN - 25.5), 0.0, 1.0)
        bank = 0.22 * (u * u)
    return (side * (span - sin(bank) * local_y), h + cos(bank) * local_y, le + c * t)


def _loft_airfoil_section(part, lo, hi, side, foil, t0, t1, mat, max_step=0.40, le_metal=True):
    """
    Loft a smooth cosine-spaced airfoil spanwise segment between [lo, hi] and chord [t0, t1].
    Leading-edge vertices are ultra-clustered via cosine spacing (`n = 24`) for liquid-smooth highlights!
    """
    n = 24 if t0 == 0.0 else 10
    path = cosine_spacing(t0, t1, n)  # goes from t1 (TE) -> t0 (LE)

    raw_keys = [lo] + [r[0] for r in foil if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, max_step)

    rings = []
    for sp in stations:
        # Upper surface from TE (t1) -> LE (t0), then lower surface from LE (t0) -> TE (t1)
        # Omit duplicate LE vertex (path[-1]) and TE vertex (path[0]) so ring is cleanly closed!
        upper_pts = [skin_point(sp, t, side, foil, upper=True) for t in path]
        lower_pts = [skin_point(sp, t, side, foil, upper=False) for t in path[-2:0:-1]]
        rings.append(upper_pts + lower_pts)

    m_ring = len(rings[0])  # = 2 * n
    # Index 0 is trailing edge (sharp crease!), index n is leading edge (ultra-smooth!)
    sharp_edges = [0]

    def mat_resolver(k):
        if k < 0:
            return "Alloy" if t0 == 0.0 else "Seal"

        def edge_mat(j):
            # Map ring edge index j in [0..2n-1] to chord distance from LE
            if j < n:
                t_mid = 0.5 * (path[j] + path[j + 1])
            else:
                idx = 2 * n - j
                t_mid = 0.5 * (path[idx] + path[idx - 1])
            # Leading edge polished Titanium anti-ice strip!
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

    # Ensure outward winding on both port & starboard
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


def _add_flap_track_fairing(part, span_x, side):
    """
    Build a streamlined Boeing 787 under-flap track fairing directly inside its parent Flap mesh
    so it pivots and translates downward 100% synchronously when flaps deploy (ZERO clipping!).
    Strictly positioned underneath the flap lower skin from hinge (t=0.72) aft to trailing canoe tip.
    """
    le, ch, h, thick, _ = interp(span_x, WING)
    radius = 0.125 + 0.055 * (1.0 - span_x / HALF_SPAN)
    # Exact lower skin Y along flap chord (t=0.72 -> t=1.0) so fairing hugs beneath the flap cleanly!
    p_hinge_bot = skin_point(span_x, 0.74, side, WING, upper=False)
    p_te_bot = skin_point(span_x, 0.99, side, WING, upper=False)
    s_hinge = le + ch * 0.72
    flap_chord = ch * 0.28

    # Profile: (frac_along_flap_chord, dy_below_lower_skin, radius_frac)
    # Starts right at flap hinge (f=0.0) and tapers aerodynamically past trailing edge (f=1.32)
    profile = [
        (0.00, -0.02, 0.12),
        (0.08, -0.06, 0.62),
        (0.22, -0.09, 0.95),
        (0.40, -0.10, 1.00),
        (0.60, -0.10, 0.94),
        (0.78, -0.09, 0.80),
        (0.95, -0.08, 0.58),
        (1.12, -0.07, 0.34),
        (1.24, -0.07, 0.14),
        (1.32, -0.07, 0.04),
    ]
    rings = []
    n_seg = 18
    for f, dy, rf in profile:
        t_skin = clamp(f, 0.0, 1.0)
        y_skin = p_hinge_bot[1] + (p_te_bot[1] - p_hinge_bot[1]) * t_skin
        # Keep top of fairing strictly flush with/below lower flap skin (never poking through top!)
        ry = radius * rf * 1.05
        y_center = y_skin - ry * 0.72 + dy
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


def _loft_spoiler_bay(part, lo, hi, side, t0=0.540, t1=0.720, max_step=0.38):
    """
    Loft a watertight recessed spoiler bay along the wing upper skin [t0..t1] while keeping the
    lower wing skin 100% continuous and flush. Provides a realistic dark mechanical well beneath
    the 3D spoiler panels (zero Z-fighting when closed, authentic open cavity when deployed!).
    """
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, max_step)
    t_steps = [t1 - (t1 - t0) * (k / 5.0) for k in range(6)]  # TE (t1) -> LE (t0)

    rings = []
    for sp in stations:
        u_pts = [skin_point(sp, t, side, WING, upper=True) for t in t_steps]
        l_pts = [skin_point(sp, t, side, WING, upper=False) for t in t_steps]

        # Well floor drops cleanly inside the airfoil without ever piercing the lower skin
        well_pts = []
        for up, lp in zip(u_pts, l_pts):
            local_h = max(0.06, up[1] - lp[1])
            depth = min(0.115, local_h * 0.44)
            well_pts.append((up[0], up[1] - depth, up[2]))

        # Closed ring (14 verts) strictly following TE->LE (top/well) then LE->TE (lower skin):
        # 0: aft lip just below flap cove; 1..6: dark well floor TE->LE; 7: front upper skin join; 8..13: lower skin LE->TE
        aft_lip = (u_pts[0][0], u_pts[0][1] - 0.018, u_pts[0][2])
        front_lip = u_pts[-1]
        ring = [aft_lip] + well_pts + [front_lip] + list(reversed(l_pts))
        rings.append(ring)

    def mat_resolver(k):
        if k < 0:
            return "Seal"

        def edge_mat(j):
            if 1 <= j <= 5:
                return "Rubber"   # Deep shadowed spoiler bay floor
            if 8 <= j <= 12:
                return "Wing"     # Seamless continuous lower wing skin
            return "Seal"         # Crisp dark front/aft/cove vertical bay walls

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
    """Add recessed metallic hydraulic actuator cylinders & hinge brackets inside a spoiler bay."""
    for frac in (0.28, 0.72):
        sp = lo + (hi - lo) * frac
        p_le_u = skin_point(sp, 0.555, side, WING, upper=True)
        p_le_l = skin_point(sp, 0.555, side, WING, upper=False)
        p_aft_u = skin_point(sp, 0.675, side, WING, upper=True)
        p_aft_l = skin_point(sp, 0.675, side, WING, upper=False)
        d0 = min(0.115, max(0.06, p_le_u[1] - p_le_l[1]) * 0.44)
        d1 = min(0.115, max(0.06, p_aft_u[1] - p_aft_l[1]) * 0.44)
        # Hydraulic actuator housing sitting cleanly on bay floor below closed spoiler underside
        p0 = (p_le_u[0], p_le_u[1] - d0 + 0.026, p_le_u[2])
        p1 = (p_aft_u[0], p_aft_u[1] - d1 + 0.032, p_aft_u[2])
        part.tube(p0, p1, 0.024, material="Alloy", segments=10, r1=0.018)
        # Forward hinge clevis block
        p_h = skin_point(sp, 0.545, side, WING, upper=True)
        part.ellipsoid((p_h[0], p_h[1] - d0 * 0.55, p_h[2] + 0.02), (0.045, 0.022, 0.035), "Seal", u_seg=10, v_seg=6)


def _build_spoiler_panel(parent, name, lo, hi, side, label, sp_idx, is_roll):
    """
    Build one independent 3D Boeing 787 spoiler/speedbrake panel conforming seamlessly to the wing
    upper contour when stowed (showing crisp, hairline ~1.8-2.2 cm perimeter seams & bevels) and
    pivoting upward around its swept leading hinge when deployed!
    """
    t_le = 0.5422
    t_te = 0.7185
    p0_u = skin_point(lo, t_le + 0.001, side, WING, upper=True)
    p1_u = skin_point(hi, t_le + 0.001, side, WING, upper=True)
    # Place hinge axis 1.5 cm below upper skin so the panel leading bevel rotates cleanly inside the bay
    p0 = (p0_u[0], p0_u[1] - 0.015, p0_u[2])
    p1 = (p1_u[0], p1_u[1] - 0.015, p1_u[2])

    sp_part = B787Part(name, origin=p0)
    raw_keys = [lo] + [r[0] for r in WING if lo < r[0] < hi] + [hi]
    stations = subdivide_stations(raw_keys, 0.45)

    t_top = [0.7172, 0.674, 0.630, 0.587, 0.5435]  # TE -> LE flush upper wing skin (hairline ~1.8cm gap!)
    t_bot = [0.5445, 0.587, 0.630, 0.674, 0.7168]  # LE -> TE structural dark underside

    rings = []
    for sp in stations:
        u_te = skin_point(sp, t_te, side, WING, upper=True)
        u_le = skin_point(sp, t_le, side, WING, upper=True)
        top_pts = [skin_point(sp, t, side, WING, upper=True) for t in t_top]
        # Elevate top surface by +0.0012 m for exact flush continuity with forward wing box
        top_pts = [(p[0], p[1] + 0.0012, p[2]) for p in top_pts]

        # Fine dark chamfered perimeter lip at TE & LE makes hairline panel edges visible when stowed!
        te_bevel = (u_te[0], u_te[1] - 0.0055, u_te[2])
        le_bevel = (u_le[0], u_le[1] - 0.0065, u_le[2])

        bot_pts = []
        for idx, t in enumerate(t_bot):
            pu = skin_point(sp, t, side, WING, upper=True)
            pl = skin_point(sp, t, side, WING, upper=False)
            frac_te = idx / float(len(t_bot) - 1)
            max_th = max(0.018, (pu[1] - pl[1]) * 0.24)
            panel_th = min(max_th, 0.036 - 0.016 * frac_te)
            bot_pts.append((pu[0], pu[1] - panel_th, pu[2]))

        # Closed 12-vertex ring: 0: te_bevel, 1..5: smooth Wing top, 6: le_bevel, 7..11: dark Seal underside
        rings.append([te_bevel] + top_pts + [le_bevel] + bot_pts)

    def mat_resolver(k):
        if k < 0:
            return "Seal"

        def edge_mat(j):
            if 1 <= j <= 4:
                return "Wing"   # Exact flush wing skin matching adjacent upper surface
            return "Seal"       # Crisp dark perimeter bevels & structural panel underside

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
    """Build main wings, raked wingtips, recessed spoiler bays, 14 3D spoilers, flap track fairings, tailplane & fin."""
    wing_box = B787Part("WingBox")
    fin_part = B787Part("VerticalFin")

    # Authentic Boeing 787-8 per-wing 7-panel spoiler layout (2 inboard ground/speedbrake + 5 outboard roll/speedbrake)
    # Fine ~2.2 cm aerospace hairline gaps between adjacent spoilers keep subtle panel seams crisp & realistic when stowed!
    spoiler_specs = [
        (1, 4.170, 7.139, False),
        (2, 7.161, 10.130, False),
        (3, 10.550, 12.352, True),
        (4, 12.374, 14.176, True),
        (5, 14.198, 16.000, True),
        (6, 16.022, 17.824, True),
        (7, 17.846, 19.650, True),
    ]

    for side, label in ((1, "R"), (-1, "L")):
        # 1. ONE UNBROKEN continuous forward wing box from root (2.35m) to raked wingtip (30.06m), chord [0.0..0.5405]!
        #    Guarantees ZERO spanwise seam lines across the liquid-smooth Titanium leading edge!
        _loft_airfoil_section(
            wing_box, 2.35, 30.06, side, WING, 0.0, 0.5405, "Wing", max_step=0.34, le_metal=True
        )
        # Fixed mid-aft wing box segments outside the spoiler bays (chord [0.540..0.720])
        _loft_airfoil_section(
            wing_box, 2.35, 4.15, side, WING, 0.540, 0.720, "Wing", max_step=0.38, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 10.15, 10.53, side, WING, 0.540, 0.720, "Wing", max_step=0.25, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 19.67, 30.06, side, WING, 0.540, 0.720, "Wing", max_step=0.34, le_metal=False
        )
        # Recessed watertight spoiler bays beneath inboard (1..2) & outboard (3..7) spoilers!
        _loft_spoiler_bay(wing_box, 4.15, 10.15, side, t0=0.540, t1=0.720, max_step=0.38)
        _loft_spoiler_bay(wing_box, 10.53, 19.67, side, t0=0.540, t1=0.720, max_step=0.38)

        # Fixed aft trailing-edge sections (wing root Yehudi inboard of flaps + raked wingtip aft box)
        _loft_airfoil_section(
            wing_box, 2.35, 4.10, side, WING, 0.718, 1.000, "Wing", max_step=0.38, le_metal=False
        )
        _loft_airfoil_section(
            wing_box, 25.16, 30.06, side, WING, 0.718, 1.000, "Wing", max_step=0.20, le_metal=False
        )

        # 1b. 7 Authentic 3D Hinged Spoiler / Speedbrake Panels per wing + recessed actuator hardware!
        for sp_idx, sp_lo, sp_hi, is_roll in spoiler_specs:
            _add_spoiler_bay_hardware(wing_box, sp_lo, sp_hi, side)
            _build_spoiler_panel(parent, f"Spoiler{sp_idx}_{label}", sp_lo, sp_hi, side, label, sp_idx, is_roll)

        # 2. Native hinged trailing-edge control surfaces (inboard flap, outboard flap, aileron)
        #    Flap track fairings are built DIRECTLY inside FlapInner / FlapOuter so they droop WITH the flaps!
        ctrl_segments = [
            (4.11, 10.45, 0.720, "FlapInner_", (6.15, 9.85)),
            (10.47, 19.80, 0.720, "FlapOuter_", (14.40, 18.75)),
            (19.83, 25.15, 0.720, "Aileron_", ()),
        ]
        for lo, hi, split_t, ctrl_prefix, fairing_xs in ctrl_segments:
            axis_start = skin_point(lo, split_t, side, WING, upper=True)
            axis_end = skin_point(hi, split_t, side, WING, upper=True)
            axis_start_b = skin_point(lo, split_t, side, WING, upper=False)
            axis_end_b = skin_point(hi, split_t, side, WING, upper=False)
            p0 = tuple(0.5 * (a + b) for a, b in zip(axis_start, axis_start_b))
            p1 = tuple(0.5 * (a + b) for a, b in zip(axis_end, axis_end_b))

            ctrl = B787Part(f"{ctrl_prefix}{label}", origin=p0)
            _loft_airfoil_section(
                ctrl, lo, hi, side, WING, split_t + 0.004, 1.0, "Wing", max_step=0.42, le_metal=False
            )
            for fx in fairing_xs:
                _add_flap_track_fairing(ctrl, fx, side)
            ctrl_obj = ctrl.build(parent)
            hx = (p1[0] - p0[0]) * side
            hy = (p1[1] - p0[1]) * side
            hs = (p1[2] - p0[2]) * side
            ctrl_obj["hinge"] = [hx, hy, hs]
            ctrl_obj["controlType"] = "flap" if "Flap" in ctrl_prefix else "aileron"
            ctrl_obj["controlSide"] = label

        # Static discharger wicks along outer wing & raked tip
        for sx in (24.5, 26.2, 27.6, 28.8, 29.6):
            p_te = skin_point(sx, 0.995, side, WING, upper=True)
            wing_box.tube(p_te, (p_te[0], p_te[1], p_te[2] + 0.28), 0.015, "Seal", segments=8, r1=0.007)

        # Flush Wingtip Navigation & Strobe Light Lenses at raked tip leading corner
        nav_pt = skin_point(29.35, 0.08, side, WING, upper=True)
        wing_box.ellipsoid(
            (nav_pt[0], nav_pt[1], nav_pt[2]),
            (0.14, 0.065, 0.16),
            "Mat_NavGreen" if side > 0 else "Mat_NavRed",
            u_seg=18,
            v_seg=10,
        )
        strobe_pt = skin_point(29.85, 0.42, side, WING, upper=True)
        wing_box.ellipsoid(
            (strobe_pt[0], strobe_pt[1], strobe_pt[2]),
            (0.10, 0.055, 0.12),
            "Mat_NavWhite",
            u_seg=16,
            v_seg=8,
        )

        # Horizontal Stabilizer: unbroken forward box (0.45..10.65m) + fixed root fillet (0.45..1.14m)
        # + complete fixed outer stabilizer tip cap (10.06..10.65m) so the inset Elevator aligns 100% flush!
        _loft_airfoil_section(wing_box, 0.45, 10.65, side, TAIL, 0.0, 0.720, "Porcelain", max_step=0.42, le_metal=True)
        _loft_airfoil_section(wing_box, 0.45, 1.14, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.35, le_metal=False)
        _loft_airfoil_section(wing_box, 10.06, 10.65, side, TAIL, 0.718, 1.000, "Porcelain", max_step=0.20, le_metal=False)

        # Native Hinged Elevator cleanly inset between fixed root (1.16m) and fixed outer tip (10.04m)
        e0_u = skin_point(1.16, 0.720, side, TAIL, upper=True)
        e0_l = skin_point(1.16, 0.720, side, TAIL, upper=False)
        e1_u = skin_point(10.04, 0.720, side, TAIL, upper=True)
        e1_l = skin_point(10.04, 0.720, side, TAIL, upper=False)
        ep0 = tuple(0.5 * (a + b) for a, b in zip(e0_u, e0_l))
        ep1 = tuple(0.5 * (a + b) for a, b in zip(e1_u, e1_l))

        elev = B787Part(f"Elevator_{label}", origin=ep0)
        _loft_airfoil_section(elev, 1.16, 10.04, side, TAIL, 0.724, 1.0, "Porcelain", max_step=0.45, le_metal=False)
        elev_obj = elev.build(parent)
        elev_obj["hinge"] = [(ep1[0] - ep0[0]) * side, (ep1[1] - ep0[1]) * side, (ep1[2] - ep0[2]) * side]
        elev_obj["controlType"] = "elevator"
        elev_obj["controlSide"] = label

    # Vertical Stabilizer (Boeing 787-8: y=1.90..12.60m):
    # 1. Unbroken forward fin torsion box from root (1.90m) up to rudder top (11.45m), chord [0..0.738]
    _loft_airfoil_section(fin_part, 1.90, 11.45, 1, FIN, 0.0, 0.738, "Fin", max_step=0.36, le_metal=True)
    # 2. Fixed dorsal root fillet below rudder (y=1.90..3.05m, aft chord [0.736..1.0])
    _loft_airfoil_section(fin_part, 1.90, 3.05, 1, FIN, 0.736, 1.0, "Fin", max_step=0.36, le_metal=False)
    # 3. Seamless full-chord rounded upper fin tip cap (y=11.44..12.60m) with smooth leading-edge fillet!
    #    Keep silver Titanium anti-ice strip up to the rounded front corner (y <= 12.16m), then painted Fin on upswept top!
    _loft_airfoil_section(fin_part, 11.44, 12.16, 1, FIN, 0.0, 1.0, "Fin", max_step=0.06, le_metal=True)
    _loft_airfoil_section(fin_part, 12.15, 12.60, 1, FIN, 0.0, 1.0, "Fin", max_step=0.05, le_metal=False)
    fin_obj = fin_part.build(parent)

    # Native Hinged Rudder: authentic B787-8 26% chord (t=0.742..1.0), cleanly inset between y=3.08m and y=11.42m!
    r0 = skin_point(3.08, 0.740, 1, FIN, upper=True)
    r1 = skin_point(11.42, 0.740, 1, FIN, upper=True)
    rp0 = (0.0, r0[1], r0[2])
    rp1 = (0.0, r1[1], r1[2])
    rudder = B787Part("Rudder", origin=rp0)
    _loft_airfoil_section(rudder, 3.08, 11.42, 1, FIN, 0.742, 1.0, "Fin", max_step=0.42, le_metal=False)
    rudder_obj = rudder.build(parent)
    rudder_obj["hinge"] = [0.0, rp1[1] - rp0[1], rp1[2] - rp0[2]]
    rudder_obj["controlType"] = "rudder"
    rudder_obj["controlSide"] = "C"

    wing_obj = wing_box.build(parent)
    return wing_obj, fin_obj
