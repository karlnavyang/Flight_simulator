"""Airbus A350-900 twin Rolls-Royce Trent XWB-84 high-bypass turbofans (matching Korean Air HL8598 & HL8746):
Massive 100% circular high-bypass nacelle (3.00 m fan bore, 3.62 m max outer diameter), wide satin
aluminum anti-ice inlet lip, smooth circular translating thrust reverser cowl (NO Boeing chevrons!),
6-ring 3D metallic cascade louver grid, dark titanium core exhaust + long sleek pointed central plug,
22-blade swept titanium-composite 3D rotor & forward-cantilevered under-wing pylon."""

from math import cos, sin
from _shared.airframe import TAU, nacelle_cylindrical_uv
from a350.materials import A350Part
from a350.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 2.75 m):
# Rolls-Royce Trent XWB-84: fan diameter 3.00 m (bore r = 1.50 m), max outer nacelle radius = 1.81 m (3.62 m wide!)
# Wide satin aluminum anti-ice inlet lip (~0.62 m) transitioning cleanly into painted circular fan cowl!
XWB_FWD_COWL_STATIONS = [
    (0.080, 1.500, "Seal"),
    (0.025, 1.555, "InletAlloy"),
    (-0.028, 1.635, "InletAlloy"),  # Frontmost rolled satin-aluminum lip apex
    (0.045, 1.710, "InletAlloy"),
    (0.175, 1.758, "InletAlloy"),
    (0.380, 1.792, "InletAlloy"),
    (0.620, 1.805, "InletAlloy"),   # Wide authentic Trent XWB satin aluminum anti-ice lip
    (0.638, 1.806, "Seal"),         # Crisp hairline inlet-to-fan-cowl joint
    (0.660, 1.808, "Nacelle"),      # Painted circular fan cowl begins
    (1.380, 1.814, "Nacelle"),      # Max outer nacelle diameter ~3.63 m
    (2.120, 1.802, "Nacelle"),
    (2.732, 1.770, "Nacelle"),
    (2.750, 1.766, "Seal"),         # Fixed fan-cowl aft edge (matches translating reverser split!)
    (2.750, 1.690, "Seal"),
    (2.750, 1.515, "Rubber"),       # Return into inner acoustic fan duct
    (1.950, 1.515, "Rubber"),
    (1.150, 1.510, "Rubber"),
    (0.550, 1.505, "Seal"),
    (0.220, 1.500, "Seal"),
    (0.080, 1.500, "InletAlloy"),
]

# Translating Thrust Reverser Cowl (z_rel in [2.768..5.080 m]) — smooth circular Rolls-Royce Trent XWB nozzle!
# Slides aft by 0.72 m on reverse thrust deployment to expose 3D forward-deflecting cascade louver grid!
XWB_REVERSER_COWL_STATIONS = [
    (2.775, 1.690, "Seal"),
    (2.768, 1.762, "Seal"),         # Crisp 1.8 cm dark split bevel
    (2.800, 1.764, "Nacelle"),
    (3.420, 1.716, "Nacelle"),
    (4.060, 1.652, "Nacelle"),
    (4.620, 1.588, "Nacelle"),
    (5.068, 1.525, "Nacelle"),      # Smooth circular Trent XWB-84 fan nozzle lip (NO chevrons!)
    (5.080, 1.490, "Alloy"),        # Clean metallic nozzle rim thickness
    (4.780, 1.482, "Seal"),
    (4.080, 1.478, "Seal"),
    (3.420, 1.505, "Rubber"),
    (2.820, 1.678, "Seal"),
    (2.775, 1.690, "Seal"),
]


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=144):
    """Strictly 100% circular Rolls-Royce Trent XWB-84 nacelle ring."""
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
    """3D metallic forward-deflecting thrust reverser cascade louver boxes concealed beneath translating sleeve."""
    drum_stations = [
        (2.70, 1.545, "Rubber"),
        (2.80, 1.555, "Rubber"),
        (3.58, 1.525, "Rubber"),
        (3.70, 1.485, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    # 6 Forward-angled metallic louver rings (z = 2.82..3.47 m, r = 1.55..1.70 m)
    for k_ring in range(6):
        z_v = 2.82 + k_ring * 0.130
        r_out = 1.695 - k_ring * 0.008
        r_in = 1.550
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.026, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.026, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.006, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.046, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.026, r_in, tilt=0.0, n=72),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    # 22 Axial divider ribs + Titanium guide rails
    n_ribs = 22
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        if sa > 0.92:
            continue
        is_rail = (abs(ca) < 0.20 and sa < -0.9) or (0.20 < abs(ca) < 0.44 and sa > 0.84)
        r_rib = 1.700 if is_rail else 1.680
        thick = 0.036 if is_rail else 0.018
        mat = "Titanium" if is_rail else "Seal"
        p0 = (cx + ca * r_rib, cy - 0.012 * 2.75 + sa * r_rib, s0 + 2.75)
        p1 = (cx + ca * (r_rib - 0.055), cy - 0.012 * 3.62 + sa * (r_rib - 0.055), s0 + 3.62)
        pod.tube(p0, p1, thick, material=mat, segments=8)


def build_engine(side, parent):
    """Build one complete Rolls-Royce Trent XWB-84 nacelle, sliding reverser, cascade grid, pylon & 22-blade rotor."""
    label = "R" if side > 0 else "L"
    span_x = 10.20
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic Airbus A350-900 Trent XWB-84 placement (calibrated directly to HL8598 photo!):
    #   - Wing LE at x=10.20 m is s ~ 26.86 m, y ~ -0.98 m
    #   - Inlet front lip at s0 = 21.85 m (~5.0 m forward of wing LE!), fan TE at 26.93 m, core/plug to 29.80 m!
    #   - Vertical center cy = -2.56 m -> bottom at y = -4.37 m -> realistic ~1.05 m ground clearance!
    cx = side * span_x
    cy = wing_h - 1.58   # ~ -2.56 m -> massive circular Trent XWB sits cleanly under wing matching HL8598!
    s0 = 21.85

    pod = A350Part(f"TrentXWB_{label}")

    # 1a. Fixed Forward 144-segment Rolled-Lip Inlet + Circular Fan Cowl
    n_cowl = 144
    fwd_cowl_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.060 * max(0.0, 1.0 - z / 4.2), n=n_cowl)
        for z, r, _ in XWB_FWD_COWL_STATIONS
    ]
    pod.loft(
        fwd_cowl_rings,
        lambda k: XWB_FWD_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 5.08),
        sharp_ring_indices=[12, 13],
    )

    # 1b. Internal 3D Thrust Reverser Cascade Vane Grid
    _add_reverser_cascade_grid(pod, cx, cy, s0)

    # 1c. Independent Translating Thrust Reverser Cowl (`Reverser_L/R`) — smooth circular Trent XWB-84!
    rev_origin = (cx, cy - 0.012 * 2.768, s0 + 2.768)
    rev = A350Part(f"Reverser_{label}", origin=rev_origin)
    rev_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.060 * max(0.0, 1.0 - z / 4.2), n=n_cowl)
        for z, r, _ in XWB_REVERSER_COWL_STATIONS
    ]
    rev.loft(
        rev_rings,
        lambda k: XWB_REVERSER_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 5.08),
        sharp_ring_indices=[1, 6, 7],
    )
    rev_obj = rev.build(parent)
    rev_obj["controlType"] = "reverser"
    rev_obj["controlSide"] = label
    rev_obj["slideAxis"] = [0.0, -0.012, 1.0]
    rev_obj["slideDist"] = 0.72

    # 2. Dark Burnt-Titanium Trent XWB Core Exhaust Nozzle (sleek smooth conical nozzle matching HL8598!)
    core_stations = [
        (2.00, 1.24, "Rubber"),
        (3.55, 1.15, "Alloy"),
        (4.80, 1.05, "Thermal"),
        (5.65, 0.90, "Thermal"),
        (6.48, 0.72, "Thermal"),
        (6.45, 0.68, "Thermal"),
        (5.55, 0.65, "Rubber"),
    ]
    core_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in core_stations]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[4, 5],
    )

    # 3. Sleek Pointed Central Exhaust Plug (iconic Rolls-Royce Trent XWB exhaust cone!)
    plug_stations = [
        (5.80, 0.56, "Thermal"),
        (6.50, 0.45, "Thermal"),
        (7.15, 0.26, "Thermal"),
        (7.65, 0.09, "Thermal"),
        (7.85, 0.025, "Vane"),
    ]
    plug_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=36) for z, r, _ in plug_stations]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Compressor Face Backplate + 40 Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=52) for z, r in ((1.70, 1.508), (2.10, 1.495))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(40):
        a = TAU * i / 40
        pod.tube(
            (cx + 0.42 * cos(a + 0.08), cy - 0.02 + 0.42 * sin(a + 0.08), s0 + 1.70),
            (cx + 1.50 * cos(a), cy - 0.02 + 1.50 * sin(a), s0 + 1.60),
            0.030,
            material="Vane",
            segments=7,
        )

    # 5. Inboard Nacelle Aerodynamic Vortex Strake (Chine)
    inboard_sgn = -side
    strake_rings = []
    for w in (1.72, 2.04):
        strake_rings.append(
            [
                (cx + inboard_sgn * w, cy + y_off, s0 + z_off)
                for z_off, y_off in ((1.25, 0.55), (2.05, 0.58), (2.38, 0.65), (2.22, 0.72))
            ]
        )
    pod.loft(strake_rings, material="Porcelain", flip=(inboard_sgn < 0), cap=True, smooth=False)

    # 6. Sleek Airbus A350 Forward-Cantilevered Under-Wing Engine Pylon (blends 100% flush under wing LE, stops ahead of t=0.72 flap hinge!)
    pylon_stations = [
        (1.65, 1.38, 0.04, 0.05),
        (2.40, 1.42, 0.14, 0.14),
        (3.45, 1.42, 0.21, 0.20),
        (4.60, 1.38, 0.25, 0.25),
        (5.70, 1.34, 0.27, 0.30),  # Bridges 100% flush into underside of wing LE at s ~ 26.86 m, y ~ -0.98 m!
        (6.85, 1.28, 0.25, 0.33),
        (8.00, 1.23, 0.21, 0.30),
        (9.10, 1.20, 0.15, 0.22),
        (10.05, 1.20, 0.085, 0.12),
        (10.85, 1.22, 0.032, 0.05),  # Ends cleanly at s = 32.70 m (0.38 m FORWARD of s = 33.08 m flap hinge!)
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

    # 7. Independent Rotating 3D Rolls-Royce Trent XWB-84 22-Blade Swept Fan Assembly (`Rotor_L/R`)
    rotor_origin = (cx, cy - 0.012, s0 + 1.22)
    fan = A350Part(f"Rotor_{label}", origin=rotor_origin)

    spinner_stations = [
        (0.46, 0.028),
        (0.52, 0.155),
        (0.68, 0.285),
        (0.92, 0.398),
        (1.24, 0.442),
        (1.56, 0.450),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.012, s0, z, r, n=48) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # White helical safety spiral on Trent XWB spinner nose
    for i in range(20):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.30
            r = 0.036 + j * 0.0096
            z_sp = 0.455 + 0.175 * ((r / 0.25) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.012 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.016, material="Porcelain", segments=6)

    # 22 Authentic Rolls-Royce Trent XWB-84 Swept Wide-Chord Fan Blades with Titanium Leading Edge!
    n_blades = 22
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(14):
            t = j / 13.0
            rad = 0.38 + t * 1.105
            theta = base_ang + 0.02 + 0.22 * t - 0.35 * (t ** 3)
            profile = []
            for k in range(12):
                b = k * TAU / 12
                sweep_th = cos(b) * (0.145 + 0.028 * t)
                ang = theta + sweep_th
                pitch_z = 0.225 * (1.0 - t * 0.56) * cos(b) + 0.024 * sin(b)
                camber_z = -0.078 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.012 + rad * sin(ang),
                        s0 + 1.18 + 0.12 * t + pitch_z + camber_z,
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
