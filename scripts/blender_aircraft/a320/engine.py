"""Airbus A320neo twin CFM LEAP-1A26 high-bypass turbofans (matching StarFlyer JA31MC):
Large 100% circular high-bypass nacelle (1.98 m fan bore, 2.48 m max outer diameter — NO flat 737 bottom!),
wide satin aluminum anti-ice inlet lip, smooth circular translating thrust reverser cowl (NO chevrons!),
6-ring 3D cascade louver grid, dark titanium core exhaust + long pointed central plug, 18-blade 3D rotor & pylon."""

from math import cos, sin
from _shared.airframe import TAU, nacelle_cylindrical_uv
from a320.materials import A320Part
from a320.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 1.92 m):
# CFM LEAP-1A: fan diameter 1.98 m (bore r = 0.99 m), max outer nacelle radius = 1.24 m (2.48 m wide!)
# Wide satin aluminum anti-ice inlet lip (~0.50 m) transitioning cleanly into painted fan cowl!
LEAP1A_FWD_COWL_STATIONS = [
    (0.060, 0.990, "Seal"),
    (0.020, 1.028, "InletAlloy"),
    (-0.020, 1.088, "InletAlloy"),  # Frontmost rolled satin-aluminum lip apex
    (0.032, 1.148, "InletAlloy"),
    (0.125, 1.192, "InletAlloy"),
    (0.285, 1.222, "InletAlloy"),
    (0.505, 1.236, "InletAlloy"),   # Wide authentic LEAP-1A satin aluminum inlet band
    (0.518, 1.237, "Seal"),         # Crisp hairline inlet-to-fan-cowl joint
    (0.535, 1.238, "Nacelle"),      # Painted circular fan cowl begins
    (0.980, 1.244, "Nacelle"),      # Max nacelle diameter ~2.49 m
    (1.480, 1.236, "Nacelle"),
    (1.908, 1.214, "Nacelle"),
    (1.920, 1.212, "Seal"),         # Fixed fan-cowl aft edge (matches translating reverser split!)
    (1.920, 1.158, "Seal"),
    (1.920, 1.002, "Rubber"),       # Return into inner acoustic fan duct
    (1.360, 1.002, "Rubber"),
    (0.800, 0.998, "Rubber"),
    (0.400, 0.994, "Seal"),
    (0.160, 0.990, "Seal"),
    (0.060, 0.990, "InletAlloy"),
]

# Translating Thrust Reverser Cowl (z_rel in [1.932..3.460 m]) — smooth circular CFM LEAP-1A nozzle (NO chevrons!)
# Slides aft by 0.50 m on reverse thrust deployment to expose 3D forward-deflecting cascade louver grid!
LEAP1A_REVERSER_COWL_STATIONS = [
    (1.938, 1.158, "Seal"),
    (1.932, 1.208, "Seal"),         # Crisp 1.2 cm dark split bevel
    (1.954, 1.210, "Nacelle"),
    (2.380, 1.176, "Nacelle"),
    (2.820, 1.132, "Nacelle"),
    (3.180, 1.088, "Nacelle"),
    (3.452, 1.046, "Nacelle"),      # Smooth circular CFM LEAP-1A fan nozzle lip!
    (3.460, 1.022, "Alloy"),        # Clean metallic nozzle rim thickness
    (3.260, 1.016, "Seal"),
    (2.800, 1.012, "Seal"),
    (2.380, 1.028, "Rubber"),
    (1.968, 1.148, "Seal"),
    (1.938, 1.158, "Seal"),
]


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=144):
    """Strictly 100% circular Airbus A320neo CFM LEAP-1A ring (no 737 flattened chin!)."""
    pts = []
    for i in range(n):
        a = TAU * i / n
        ca, sa = cos(a), sin(a)
        pts.append(
            (
                cx + ca * rad,
                cy - 0.015 * z + sa * rad,
                s0 + z - tilt * sa * rad,
            )
        )
    return pts


def _add_reverser_cascade_grid(pod, cx, cy, s0):
    """3D metallic forward-deflecting thrust reverser cascade louver boxes concealed beneath translating sleeve."""
    drum_stations = [
        (1.88, 1.025, "Rubber"),
        (1.95, 1.032, "Rubber"),
        (2.48, 1.012, "Rubber"),
        (2.56, 0.985, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    # 6 Forward-angled metallic louver rings (z = 1.96..2.42 m, r = 1.03..1.14 m)
    for k_ring in range(6):
        z_v = 1.96 + k_ring * 0.088
        r_out = 1.140 - k_ring * 0.006
        r_in = 1.032
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.018, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.018, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.004, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.032, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.018, r_in, tilt=0.0, n=72),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    # 20 Axial divider ribs + Titanium guide rails
    n_ribs = 20
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        if sa > 0.92:
            continue
        is_rail = (abs(ca) < 0.20 and sa < -0.9) or (0.20 < abs(ca) < 0.44 and sa > 0.84)
        r_rib = 1.142 if is_rail else 1.128
        thick = 0.025 if is_rail else 0.013
        mat = "Titanium" if is_rail else "Seal"
        p0 = (cx + ca * r_rib, cy - 0.015 * 1.92 + sa * r_rib, s0 + 1.92)
        p1 = (cx + ca * (r_rib - 0.038), cy - 0.015 * 2.52 + sa * (r_rib - 0.038), s0 + 2.52)
        pod.tube(p0, p1, thick, material=mat, segments=8)


def build_engine(side, parent):
    """Build one complete CFM LEAP-1A26 turbofan nacelle, sliding reverser, cascade grid, pylon & 3D rotor."""
    label = "R" if side > 0 else "L"
    span_x = 5.75
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic Airbus A320neo CFM LEAP-1A placement (calibrated to StarFlyer JA31MC photo!):
    #   - Wing LE at x=5.75 m is s ~ 14.84 m, y ~ -0.86 m
    #   - Inlet front lip at s0 = 11.20 m (3.64 m forward of wing LE!), fan TE at 14.66 m, core/plug to 16.45 m!
    #   - Vertical center cy = -1.90 m -> bottom at y = -3.14 m -> 0.62 m ground clearance & 1.71 m belly clearance!
    cx = side * span_x
    cy = wing_h - 1.04   # ~ -1.90 m -> big circular LEAP-1A sits cleanly under wing with realistic A320neo stance!
    s0 = 11.20

    pod = A320Part(f"LEAP1A_{label}")

    # 1a. Fixed Forward 144-segment Rolled-Lip Inlet + Circular Fan Cowl
    n_cowl = 144
    fwd_cowl_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.065 * max(0.0, 1.0 - z / 2.8), n=n_cowl)
        for z, r, _ in LEAP1A_FWD_COWL_STATIONS
    ]
    pod.loft(
        fwd_cowl_rings,
        lambda k: LEAP1A_FWD_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 3.46),
        sharp_ring_indices=[12, 13],
    )

    # 1b. Internal 3D Thrust Reverser Cascade Vane Grid
    _add_reverser_cascade_grid(pod, cx, cy, s0)

    # 1c. Independent Translating Thrust Reverser Cowl (`Reverser_L/R`) — smooth circular CFM LEAP-1A!
    rev_origin = (cx, cy - 0.015 * 1.932, s0 + 1.932)
    rev = A320Part(f"Reverser_{label}", origin=rev_origin)
    rev_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.065 * max(0.0, 1.0 - z / 2.8), n=n_cowl)
        for z, r, _ in LEAP1A_REVERSER_COWL_STATIONS
    ]
    rev.loft(
        rev_rings,
        lambda k: LEAP1A_REVERSER_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 3.46),
        sharp_ring_indices=[1, 6, 7],
    )
    rev_obj = rev.build(parent)
    rev_obj["controlType"] = "reverser"
    rev_obj["controlSide"] = label
    rev_obj["slideAxis"] = [0.0, -0.015, 1.0]
    rev_obj["slideDist"] = 0.50

    # 2. Dark Burnt-Titanium Core Exhaust Nozzle (smooth conical LEAP-1A core exit visible in JA31MC!)
    core_stations = [
        (1.35, 0.84, "Rubber"),
        (2.40, 0.78, "Alloy"),
        (3.25, 0.72, "Thermal"),
        (3.75, 0.62, "Thermal"),
        (4.30, 0.50, "Thermal"),
        (4.28, 0.475, "Thermal"),
        (3.70, 0.455, "Rubber"),
    ]
    core_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in core_stations]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[4, 5],
    )

    # 3. Long Sleek Pointed Central Exhaust Plug (signature LEAP-1A exhaust cone!)
    plug_stations = [
        (3.85, 0.39, "Thermal"),
        (4.32, 0.32, "Thermal"),
        (4.78, 0.18, "Thermal"),
        (5.12, 0.06, "Thermal"),
        (5.26, 0.018, "Vane"),
    ]
    plug_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=36) for z, r, _ in plug_stations]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Compressor Face Backplate + 36 Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=52) for z, r in ((1.15, 0.995), (1.42, 0.985))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(36):
        a = TAU * i / 36
        pod.tube(
            (cx + 0.27 * cos(a + 0.08), cy - 0.02 + 0.27 * sin(a + 0.08), s0 + 1.15),
            (cx + 0.99 * cos(a), cy - 0.02 + 0.99 * sin(a), s0 + 1.08),
            0.022,
            material="Vane",
            segments=7,
        )

    # 5. Inboard Nacelle Aerodynamic Vortex Strake (Chine)
    inboard_sgn = -side
    strake_rings = []
    for w in (1.16, 1.38):
        strake_rings.append(
            [
                (cx + inboard_sgn * w, cy + y_off, s0 + z_off)
                for z_off, y_off in ((0.85, 0.38), (1.38, 0.40), (1.60, 0.45), (1.50, 0.49))
            ]
        )
    pod.loft(strake_rings, material="Porcelain", flip=(inboard_sgn < 0), cap=True, smooth=False)

    # 6. Sleek Airbus A320neo Forward-Cantilevered Under-Wing Engine Pylon (blends flush into wing LE & stops ahead of t=0.72 flap hinge!)
    pylon_stations = [
        (0.95, 1.02, 0.028, 0.03),
        (1.45, 1.05, 0.10, 0.11),
        (2.15, 1.06, 0.15, 0.17),
        (2.95, 1.04, 0.18, 0.22),
        (3.85, 0.98, 0.20, 0.28),  # Bridges flush into wing LE at s ~ 14.85 m, y ~ -0.86 m!
        (4.65, 0.90, 0.18, 0.29),
        (5.35, 0.85, 0.15, 0.24),
        (5.95, 0.84, 0.10, 0.16),
        (6.40, 0.85, 0.055, 0.09),
        (6.70, 0.87, 0.022, 0.04),  # Ends cleanly at s = 17.90 m (0.19 m FORWARD of s = 18.09 m flap hinge!)
    ]
    n_pyl = 24
    pylon_rings = [
        [
            (cx + hw * cos(i * TAU / n_pyl), cy + y_off + hh * sin(i * TAU / n_pyl), s0 + z)
            for i in range(n_pyl)
        ]
        for z, y_off, hw, hh in pylon_stations
    ]
    pod.loft(pylon_rings, lambda k: "Alloy" if k >= 5 else "Porcelain", cap=True, smooth=True)

    pod_obj = pod.build(parent)

    # 7. Independent Rotating 3D CFM LEAP-1A 18-Blade 3D-Woven Carbon Fan Assembly (`Rotor_L/R`)
    rotor_origin = (cx, cy - 0.015, s0 + 0.82)
    fan = A320Part(f"Rotor_{label}", origin=rotor_origin)

    spinner_stations = [
        (0.32, 0.020),
        (0.36, 0.102),
        (0.46, 0.188),
        (0.62, 0.262),
        (0.84, 0.292),
        (1.06, 0.298),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.015, s0, z, r, n=48) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # White helical safety spiral on spinner nose
    for i in range(20):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.30
            r = 0.024 + j * 0.0064
            z_sp = 0.315 + 0.118 * ((r / 0.165) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.015 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.011, material="Porcelain", segments=6)

    # 18 Authentic CFM LEAP-1A Wide-Chord 3D-Woven Carbon Fan Blades with Titanium Leading Edge!
    n_blades = 18
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(14):
            t = j / 13.0
            rad = 0.25 + t * 0.732
            theta = base_ang + 0.02 + 0.24 * t - 0.38 * (t ** 3)
            profile = []
            for k in range(12):
                b = k * TAU / 12
                sweep_th = cos(b) * (0.165 + 0.032 * t)
                ang = theta + sweep_th
                pitch_z = 0.155 * (1.0 - t * 0.56) * cos(b) + 0.016 * sin(b)
                camber_z = -0.056 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.015 + rad * sin(ang),
                        s0 + 0.80 + 0.08 * t + pitch_z + camber_z,
                    )
                )
            blade_rings.append(profile)
        fan.loft(
            blade_rings,
            lambda k: (lambda edge: "Alloy" if edge in (5, 6) else "Vane") if k >= 0 else "Seal",
            cap=True,
            smooth=True,
        )

    fan_obj = fan.build(parent)
    fan_obj["rotorAxis"] = [0.0, 0.0, 1.0]
    fan_obj["rotorSide"] = label
    return pod_obj, fan_obj
