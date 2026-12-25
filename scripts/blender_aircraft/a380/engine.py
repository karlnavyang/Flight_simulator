"""Airbus A380-800 FOUR Rolls-Royce Trent 900 high-bypass turbofans (2 inboard + 2 outboard):
Massive 100% circular 2.95 m fan / 3.56 m outer nacelles, wide satin-aluminum rolled inlet lips,
AUTHENTIC Airbus A380 INBOARD-ONLY translating thrust reversers (`Reverser_L1/R1`) with 6-ring 3D
cascade louver grids (outboard engines #1/#4 have clean one-piece smooth nacelles just like real A380!),
dark burnt-titanium converging core exhaust + pointed plug, 24-blade swept `Rotor_L1/L2/R1/R2` & pylons."""

from math import cos, sin
from _shared.airframe import TAU, nacelle_cylindrical_uv
from a380.materials import A380Part
from a380.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 2.68 m):
# Rolls-Royce Trent 900: fan diameter 2.95 m (bore r = 1.475 m), max outer nacelle radius = 1.78 m (3.56 m wide!)
TRENT900_FWD_COWL_STATIONS = [
    (0.080, 1.475, "Seal"),
    (0.025, 1.530, "InletAlloy"),
    (-0.026, 1.608, "InletAlloy"),  # Frontmost rolled satin-aluminum lip apex
    (0.045, 1.682, "InletAlloy"),
    (0.170, 1.730, "InletAlloy"),
    (0.375, 1.764, "InletAlloy"),
    (0.605, 1.776, "InletAlloy"),   # Wide authentic Trent 900 satin aluminum anti-ice lip
    (0.622, 1.777, "Seal"),         # Crisp hairline inlet-to-fan-cowl joint
    (0.644, 1.779, "Nacelle"),      # Painted circular fan cowl begins
    (1.340, 1.785, "Nacelle"),      # Max outer nacelle diameter ~3.57 m
    (2.060, 1.772, "Nacelle"),
    (2.662, 1.740, "Nacelle"),
    (2.680, 1.736, "Seal"),         # Fixed fan-cowl aft edge (reverser split on inboard engines!)
    (2.680, 1.662, "Seal"),
    (2.680, 1.490, "Rubber"),
    (1.900, 1.490, "Rubber"),
    (1.120, 1.485, "Rubber"),
    (0.540, 1.480, "Seal"),
    (0.215, 1.475, "Seal"),
    (0.080, 1.475, "InletAlloy"),
]

# Translating Thrust Reverser Cowl (z_rel in [2.696..4.940 m]) — smooth circular Rolls-Royce Trent 900 nozzle!
TRENT900_REVERSER_COWL_STATIONS = [
    (2.704, 1.662, "Seal"),
    (2.696, 1.732, "Seal"),
    (2.728, 1.734, "Nacelle"),
    (3.340, 1.686, "Nacelle"),
    (3.960, 1.622, "Nacelle"),
    (4.500, 1.558, "Nacelle"),
    (4.928, 1.498, "Nacelle"),      # Smooth circular Trent 900 fan nozzle lip (NO chevrons!)
    (4.940, 1.464, "Alloy"),
    (4.640, 1.456, "Seal"),
    (3.960, 1.452, "Seal"),
    (3.340, 1.480, "Rubber"),
    (2.748, 1.650, "Seal"),
    (2.704, 1.662, "Seal"),
]

# Clean one-piece full cowl for OUTBOARD engines #1/#4 (authentic real-world A380 has no outboard reversers!)
TRENT900_OUTBOARD_FULL_STATIONS = [
    (0.080, 1.475, "Seal"),
    (0.025, 1.530, "InletAlloy"),
    (-0.026, 1.608, "InletAlloy"),
    (0.045, 1.682, "InletAlloy"),
    (0.170, 1.730, "InletAlloy"),
    (0.375, 1.764, "InletAlloy"),
    (0.605, 1.776, "InletAlloy"),
    (0.622, 1.777, "Seal"),
    (0.644, 1.779, "Nacelle"),
    (1.340, 1.785, "Nacelle"),
    (2.150, 1.768, "Nacelle"),
    (3.050, 1.712, "Nacelle"),
    (3.950, 1.624, "Nacelle"),
    (4.550, 1.552, "Nacelle"),
    (4.928, 1.498, "Nacelle"),
    (4.940, 1.464, "Alloy"),
    (4.620, 1.456, "Seal"),
    (3.600, 1.462, "Rubber"),
    (2.200, 1.490, "Rubber"),
    (1.120, 1.485, "Rubber"),
    (0.540, 1.480, "Seal"),
    (0.215, 1.475, "Seal"),
    (0.080, 1.475, "InletAlloy"),
]


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=108):
    """Strictly 100% circular Rolls-Royce Trent 900 nacelle ring."""
    pts = []
    for i in range(n):
        a = TAU * i / n
        ca, sa = cos(a), sin(a)
        pts.append(
            (
                cx + ca * rad,
                cy - 0.012 * z + sa * rad,
                s0 + z - tilt * sa * rad,
            )
        )
    return pts


def _add_reverser_cascade_grid(pod, cx, cy, s0):
    """3D metallic forward-deflecting thrust reverser cascade louver boxes inside inboard Trent 900 engines."""
    drum_stations = [
        (2.62, 1.520, "Rubber"),
        (2.72, 1.530, "Rubber"),
        (3.48, 1.500, "Rubber"),
        (3.60, 1.462, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=56) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    for k_ring in range(6):
        z_v = 2.74 + k_ring * 0.125
        r_out = 1.668 - k_ring * 0.008
        r_in = 1.525
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.025, r_in, tilt=0.0, n=56),
            _cowl_ring(cx, cy, s0, z_v - 0.025, r_out, tilt=0.0, n=56),
            _cowl_ring(cx, cy, s0, z_v - 0.006, r_out, tilt=0.0, n=56),
            _cowl_ring(cx, cy, s0, z_v + 0.044, r_in, tilt=0.0, n=56),
            _cowl_ring(cx, cy, s0, z_v + 0.025, r_in, tilt=0.0, n=56),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    n_ribs = 20
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        if sa > 0.92:
            continue
        is_rail = (abs(ca) < 0.20 and sa < -0.9) or (0.20 < abs(ca) < 0.44 and sa > 0.84)
        r_rib = 1.674 if is_rail else 1.654
        thick = 0.035 if is_rail else 0.017
        mat = "Titanium" if is_rail else "Seal"
        p0 = (cx + ca * r_rib, cy - 0.012 * 2.68 + sa * r_rib, s0 + 2.68)
        p1 = (cx + ca * (r_rib - 0.052), cy - 0.012 * 3.52 + sa * (r_rib - 0.052), s0 + 3.52)
        pod.tube(p0, p1, thick, material=mat, segments=7)


def build_engine(side, slot_idx, parent):
    """Build one complete Rolls-Royce Trent 900 turbofan (`slot_idx`: 1=inboard w/ reverser, 2=outboard clean)."""
    label = ("R" if side > 0 else "L") + str(slot_idx)
    is_inboard = slot_idx == 1
    span_x = 14.80 if is_inboard else 24.80
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic Airbus A380-800 4-engine placement (calibrated to head-on photo media_1798184560356_783c5e08.jpg!):
    #   - Inboard (#2/#3 @ x=±14.80 m): wing LE s = 28.65 m, y = -1.60 m -> s0 = 23.60 m, cy = -3.38 m
    #   - Outboard (#1/#4 @ x=±24.80 m): wing LE s = 35.40 m, y = -1.28 m -> s0 = 30.85 m, cy = -3.02 m
    #   Notice outboard engines sit only 0.36 m higher than inboard engines, matching the iconic head-on row!
    cx = side * span_x
    cy = wing_h - (1.78 if is_inboard else 1.74)
    s0 = le - (5.05 if is_inboard else 4.55)

    pod = A380Part(f"Trent900_{label}")
    n_cowl = 108

    if is_inboard:
        # 1a. Inboard Fixed Forward Cowl
        fwd_rings = [
            _cowl_ring(cx, cy, s0, z, r, tilt=0.058 * max(0.0, 1.0 - z / 4.2), n=n_cowl)
            for z, r, _ in TRENT900_FWD_COWL_STATIONS
        ]
        pod.loft(
            fwd_rings,
            lambda k: TRENT900_FWD_COWL_STATIONS[k + 1][2],
            cap=False,
            smooth=True,
            mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.94),
            sharp_ring_indices=[12, 13],
        )
        # 1b. Internal 3D Thrust Reverser Cascade Vane Grid
        _add_reverser_cascade_grid(pod, cx, cy, s0)

        # 1c. Independent Translating Thrust Reverser Cowl (`Reverser_L1/R1`)
        rev_origin = (cx, cy - 0.012 * 2.696, s0 + 2.696)
        rev = A380Part(f"Reverser_{label}", origin=rev_origin)
        rev_rings = [
            _cowl_ring(cx, cy, s0, z, r, tilt=0.058 * max(0.0, 1.0 - z / 4.2), n=n_cowl)
            for z, r, _ in TRENT900_REVERSER_COWL_STATIONS
        ]
        rev.loft(
            rev_rings,
            lambda k: TRENT900_REVERSER_COWL_STATIONS[k + 1][2],
            cap=False,
            smooth=True,
            mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.94),
            sharp_ring_indices=[1, 6, 7],
        )
        rev_obj = rev.build(parent)
        rev_obj["controlType"] = "reverser"
        rev_obj["controlSide"] = "R" if side > 0 else "L"
        rev_obj["slideAxis"] = [0.0, -0.012, 1.0]
        rev_obj["slideDist"] = 0.70
    else:
        # Authentic A380 Outboard One-Piece Smooth Circular Nacelle (NO reverser split!)
        out_rings = [
            _cowl_ring(cx, cy, s0, z, r, tilt=0.058 * max(0.0, 1.0 - z / 4.2), n=n_cowl)
            for z, r, _ in TRENT900_OUTBOARD_FULL_STATIONS
        ]
        pod.loft(
            out_rings,
            lambda k: TRENT900_OUTBOARD_FULL_STATIONS[k + 1][2],
            cap=False,
            smooth=True,
            mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.94),
            sharp_ring_indices=[14, 15],
        )

    # 2. Dark Burnt-Titanium Trent 900 Core Exhaust Nozzle
    core_stations = [
        (1.95, 1.22, "Rubber"),
        (3.45, 1.13, "Alloy"),
        (4.68, 1.02, "Thermal"),
        (5.52, 0.87, "Thermal"),
        (6.32, 0.70, "Thermal"),
        (6.29, 0.66, "Thermal"),
        (5.42, 0.63, "Rubber"),
    ]
    core_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=56) for z, r, _ in core_stations]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[4, 5],
    )

    # 3. Sleek Pointed Central Exhaust Plug
    plug_stations = [
        (5.65, 0.54, "Thermal"),
        (6.34, 0.43, "Thermal"),
        (6.98, 0.25, "Thermal"),
        (7.45, 0.085, "Thermal"),
        (7.65, 0.022, "Vane"),
    ]
    plug_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=32) for z, r, _ in plug_stations]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Compressor Face Backplate + 36 Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=44) for z, r in ((1.65, 1.482), (2.05, 1.470))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(36):
        a = TAU * i / 36
        pod.tube(
            (cx + 0.40 * cos(a + 0.08), cy - 0.02 + 0.40 * sin(a + 0.08), s0 + 1.65),
            (cx + 1.475 * cos(a), cy - 0.02 + 1.475 * sin(a), s0 + 1.56),
            0.028,
            material="Vane",
            segments=6,
        )

    # 5. Inboard Nacelle Aerodynamic Vortex Strake (Chine)
    inboard_sgn = -side
    strake_rings = []
    for w in (1.70, 2.00):
        strake_rings.append(
            [
                (cx + inboard_sgn * w, cy + y_off, s0 + z_off)
                for z_off, y_off in ((1.22, 0.54), (2.00, 0.56), (2.32, 0.63), (2.18, 0.70))
            ]
        )
    pod.loft(strake_rings, material="Porcelain", flip=(inboard_sgn < 0), cap=True, smooth=False)

    # 6. Sleek Flush Under-Wing Forward-Cantilevered Engine Pylon (blends 100% flush under wing LE!)
    pyl_len = 11.40 if is_inboard else 9.60
    y_bridge = 1.48 if is_inboard else 1.54
    pylon_stations = [
        (1.65, y_bridge - 0.02, 0.04, 0.05),
        (2.40, y_bridge + 0.04, 0.14, 0.14),
        (3.40, y_bridge + 0.06, 0.21, 0.20),
        (4.50, y_bridge + 0.04, 0.25, 0.26),
        (5.60, y_bridge + 0.00, 0.26, 0.30),
        (pyl_len * 0.62, y_bridge - 0.06, 0.24, 0.32),
        (pyl_len * 0.74, y_bridge - 0.12, 0.20, 0.28),
        (pyl_len * 0.85, y_bridge - 0.14, 0.14, 0.20),
        (pyl_len * 0.94, y_bridge - 0.12, 0.08, 0.12),
        (pyl_len, y_bridge - 0.08, 0.032, 0.05),
    ]
    n_pyl = 20
    pylon_rings = [
        [
            (cx + hw * cos(i * TAU / n_pyl), cy + y_off + hh * sin(i * TAU / n_pyl), s0 + z)
            for i in range(n_pyl)
        ]
        for z, y_off, hw, hh in pylon_stations
    ]
    pod.loft(pylon_rings, lambda k: "Alloy" if k >= 5 else "Porcelain", cap=True, smooth=True)

    pod_obj = pod.build(parent)

    # 7. Independent Rotating 3D Rolls-Royce Trent 900 24-Blade Swept Fan Assembly (`Rotor_L1/L2/R1/R2`)
    rotor_origin = (cx, cy - 0.012, s0 + 1.18)
    fan = A380Part(f"Rotor_{label}", origin=rotor_origin)

    spinner_stations = [
        (0.45, 0.028),
        (0.51, 0.152),
        (0.66, 0.280),
        (0.90, 0.390),
        (1.20, 0.434),
        (1.52, 0.442),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.012, s0, z, r, n=36) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # White helical safety spiral on Trent 900 spinner nose
    for i in range(18):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.32
            r = 0.036 + j * 0.010
            z_sp = 0.445 + 0.172 * ((r / 0.245) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.012 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.016, material="Porcelain", segments=5)

    # 24 Authentic Rolls-Royce Trent 900 Swept Wide-Chord Fan Blades with Titanium Leading Edge!
    n_blades = 24
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(10):
            t = j / 9.0
            rad = 0.37 + t * 1.09
            theta = base_ang + 0.02 + 0.22 * t - 0.35 * (t ** 3)
            profile = []
            for k in range(10):
                b = k * TAU / 10
                sweep_th = cos(b) * (0.135 + 0.026 * t)
                ang = theta + sweep_th
                pitch_z = 0.215 * (1.0 - t * 0.56) * cos(b) + 0.022 * sin(b)
                camber_z = -0.072 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.012 + rad * sin(ang),
                        s0 + 1.15 + 0.12 * t + pitch_z + camber_z,
                    )
                )
            blade_rings.append(profile)
        fan.loft(
            blade_rings,
            lambda k: (lambda edge: "Alloy" if edge in (4, 5) else "Vane") if k >= 0 else "Seal",
            cap=True,
            smooth=True,
        )

    fan_obj = fan.build(parent)
    fan_obj["rotorAxis"] = [0.0, 0.0, 1.0]
    fan_obj["rotorSide"] = "R" if side > 0 else "L"
    return pod_obj, fan_obj
