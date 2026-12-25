"""Boeing 787-9 twin GEnx-1B turbofans: 80-seg rolled inlet, 18-chevron serrated nozzle, 20-blade 3D rotor & pylon."""

from math import cos, pi, sin
from _shared.airframe import TAU, clamp, nacelle_cylindrical_uv
from b787.materials import B787Part
from b787.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 2.748 m):
# Authentic Boeing 787 natural-laminar-flow WIDE satin/matte aluminum inlet barrel (z = -0.022..0.88 m, ~19% of nacelle!)
# transitioning smoothly via a fine hairline seam into the glossy painted fan cowl (z = 0.895..2.748 m)!
GENX_FWD_COWL_STATIONS = [
    (0.080, 1.385, "Seal", 0.0),        # Inner lip blend
    (0.025, 1.430, "InletAlloy", 0.0),  # Inner lip throat (satin aluminum)
    (-0.022, 1.510, "InletAlloy", 0.0), # Frontmost rolled lip apex (authentic Boeing 787 satin matte aluminum!)
    (0.035, 1.595, "InletAlloy", 0.0),  # Outer lip roll
    (0.160, 1.664, "InletAlloy", 0.0),  # Wide laminar-flow matte aluminum inlet band
    (0.360, 1.714, "InletAlloy", 0.0),
    (0.620, 1.750, "InletAlloy", 0.0),
    (0.875, 1.772, "InletAlloy", 0.0),  # Full ~0.90 m wide matte aluminum inlet barrel matching ANA JA833A photo!
    (0.890, 1.772, "Seal", 0.0),        # Crisp fine hairline inlet-to-fan-cowl joint
    (0.910, 1.774, "Nacelle", 0.0),     # Painted fan cowl begins cleanly behind the wide aluminum band
    (1.380, 1.786, "Nacelle", 0.0),     # Max nacelle diameter ~3.57 m (smooth, NO fake black mid-cowl ring!)
    (2.050, 1.774, "Nacelle", 0.0),
    (2.735, 1.740, "Nacelle", 0.0),
    (2.750, 1.738, "Seal", 0.0),        # Crisp fixed fan-cowl aft edge (matches translating reverser split!)
    (2.750, 1.660, "Seal", 0.0),        # Bulkhead turn-in behind cascade ring
    (2.750, 1.405, "Rubber", 0.0),      # Return into inner acoustic fan duct
    (1.950, 1.405, "Rubber", 0.0),
    (1.150, 1.398, "Rubber", 0.0),
    (0.580, 1.390, "Seal", 0.0),
    (0.240, 1.385, "Seal", 0.0),
    (0.080, 1.385, "InletAlloy", 0.0),
]

# Translating Thrust Reverser Cowl stations (z_rel in [2.762 .. 4.780 m], includes iconic 18-chevron nozzle!):
# Slides aft by ~0.68 m on reverse thrust deployment to expose the 3D cascade vane grid beneath!
GENX_REVERSER_COWL_STATIONS = [
    (2.768, 1.662, "Seal", 0.0),       # Inner leading edge lip of translating sleeve
    (2.762, 1.732, "Seal", 0.0),       # Crisp 1.2 cm dark split bevel matching forward fan cowl!
    (2.785, 1.735, "Nacelle", 0.0),
    (3.400, 1.676, "Nacelle", 0.0),
    (4.000, 1.602, "Nacelle", 0.0),
    (4.320, 1.552, "Nacelle", 0.0),    # Start of iconic 787 serrated chevrons
    (4.520, 1.515, "Chevron", 0.08),
    (4.780, 1.468, "Chevron", 0.24),   # Sharp 18-tooth serrated chevron tips!
    (4.760, 1.442, "Alloy", 0.24),     # Chevron wall thickness turn-in
    (4.480, 1.448, "Seal", 0.08),      # Inner bypass duct return
    (3.850, 1.445, "Seal", 0.0),
    (3.350, 1.465, "Rubber", 0.0),
    (2.800, 1.650, "Seal", 0.0),       # Inner sleeve lining clears cascade vanes cleanly (r_cascade_max <= 1.622)
    (2.768, 1.662, "Seal", 0.0),
]

N_CHEVRONS_FAN = 18
N_CHEVRONS_CORE = 12


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=144, chevron_amp=0.0, n_chevrons=N_CHEVRONS_FAN):
    pts = []
    for i in range(n):
        a = TAU * i / n
        ca, sa = cos(a), sin(a)
        # Authentic Boeing 787 GEnx sharp-yet-aerodynamic triangular chevron scallops (8 verts/tooth at n=144!)
        chev = 0.0
        if chevron_amp > 0.0:
            phase = (n_chevrons * a / TAU) % 1.0
            tri = 1.0 - abs(phase * 2.0 - 1.0)  # 0 at valley, 1 at peak
            # Smoothly rounded peak & crisp valley matching real GEnx chevron contour
            wave = tri * tri * (3.0 - 2.0 * tri)
            chev = chevron_amp * (0.45 * tri + 0.55 * wave)
        r_eff = rad - chev * 0.075  # Chevrons curve gently inward to mix exhaust shear layer
        pts.append(
            (
                cx + ca * r_eff,
                cy - 0.022 * z + sa * r_eff,
                s0 + z + chev - tilt * sa * rad,
            )
        )
    return pts


def _add_reverser_cascade_grid(pod, cx, cy, s0):
    """
    Build the authentic 3D Boeing 787 GEnx-1B thrust reverser cascade vane grid inside the fixed
    nacelle core (z in [2.64 .. 3.42 m], r <= 1.625 m) so it sits 100% concealed when stowed and
    dramatically reveals metallic forward-deflecting louver boxes + actuator tracks when deployed!
    """
    # 1. Deep shadowed inner cascade drum backing (high visual contrast behind bright alloy louvers)
    drum_stations = [
        (2.70, 1.44, "Rubber"),
        (2.78, 1.45, "Rubber"),
        (3.46, 1.42, "Rubber"),
        (3.56, 1.38, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    # 2. 7 Forward-angled metallic cascade louver vane rings spanning z = 2.79..3.39 m (r = 1.46..1.62 m)
    #    Each vane leans forward at its outer rim to redirect bypass air forward for braking!
    for k_ring in range(7):
        z_v = 2.79 + k_ring * 0.100
        # Slight aft taper to stay comfortably inside the translating sleeve inner wall
        r_out = 1.620 - k_ring * 0.008
        r_in = 1.455
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.022, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.024, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v - 0.006, r_out, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.040, r_in, tilt=0.0, n=72),
            _cowl_ring(cx, cy, s0, z_v + 0.022, r_in, tilt=0.0, n=72),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    # 3. 24 Axial cascade box divider ribs + 3 heavy Titanium translating-cowl guide rails (top/bottom)
    n_ribs = 24
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        # Skip narrow top pylon slot (around +90 deg) so ribs never clip the pylon fairing
        if sa > 0.94:
            continue
        is_rail = (abs(ca) < 0.18 and sa < -0.9) or (0.20 < abs(ca) < 0.42 and sa > 0.85)
        r_rib = 1.622 if is_rail else 1.606
        thick = 0.036 if is_rail else 0.018
        mat = "Titanium" if is_rail else "Seal"
        p0 = (cx + ca * r_rib, cy - 0.022 * 2.74 + sa * r_rib, s0 + 2.74)
        p1 = (cx + ca * (r_rib - 0.055), cy - 0.022 * 3.52 + sa * (r_rib - 0.055), s0 + 3.52)
        pod.tube(p0, p1, thick, material=mat, segments=8)


def build_engine(side, parent):
    """Build one complete GEnx-1B turbofan nacelle, sliding thrust reverser cowl, cascade grid, pylon & 3D rotor."""
    label = "R" if side > 0 else "L"
    span_x = 9.75
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic B787-8 under-wing engine placement matching D6-58333 3-view (inlet at s ~ 20.3 m)
    cx = side * span_x
    cy = wing_h - 1.50  # ~ -2.18 m -> realistic ground clearance (~0.92m under nacelle)
    s0 = le - 3.65      # Inlet lip sits prominently forward of wing leading edge (~20.35 m)

    pod = B787Part(f"GEnx_{label}")

    # 1a. Fixed Forward 144-segment Rolled-Lip Inlet + Fan Cowl (z <= 2.668 m)
    n_cowl = 144
    fwd_cowl_rings = [
        _cowl_ring(
            cx,
            cy,
            s0,
            z,
            r,
            tilt=0.095 * max(0.0, 1.0 - z / 3.8),
            n=n_cowl,
            chevron_amp=amp,
            n_chevrons=N_CHEVRONS_FAN,
        )
        for z, r, _, amp in GENX_FWD_COWL_STATIONS
    ]
    pod.loft(
        fwd_cowl_rings,
        lambda k: GENX_FWD_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.85),
        sharp_ring_indices=[13, 14],
    )

    # 1b. Internal 3D Thrust Reverser Cascade Vane Grid (concealed when stowed, revealed on reverse thrust!)
    _add_reverser_cascade_grid(pod, cx, cy, s0)

    # 1c. Independent Translating Thrust Reverser Cowl (`Reverser_L` / `Reverser_R`, z = 2.762..4.780 m + 18 chevrons!)
    #     Slides aft along nacelle centerline by 0.68 m when reverse thrust deploys (shares exact Nacelle UV!)
    rev_origin = (cx, cy - 0.022 * 2.762, s0 + 2.762)
    rev = B787Part(f"Reverser_{label}", origin=rev_origin)
    rev_rings = [
        _cowl_ring(
            cx,
            cy,
            s0,
            z,
            r,
            tilt=0.095 * max(0.0, 1.0 - z / 3.8),
            n=n_cowl,
            chevron_amp=amp,
            n_chevrons=N_CHEVRONS_FAN,
        )
        for z, r, _, amp in GENX_REVERSER_COWL_STATIONS
    ]
    rev.loft(
        rev_rings,
        lambda k: GENX_REVERSER_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.85),
        sharp_ring_indices=[1, 7, 8],  # Crisp translating leading seam & razor-sharp 18-chevron rim!
    )
    rev_obj = rev.build(parent)
    rev_obj["controlType"] = "reverser"
    rev_obj["controlSide"] = label
    rev_obj["slideAxis"] = [0.0, -0.022, 1.0]  # Three.js +Z aft along nacelle centerline!
    rev_obj["slideDist"] = 0.68                # Authentic GEnx-1B ~68 cm aft cowl translation!

    # 2. Compact Dark Burnt-Titanium Core Exhaust Nozzle (calibrated directly to ANA JA833A reference photo!)
    core_stations = [
        (1.85, 1.24, "Rubber", 0.0),
        (3.25, 1.14, "Alloy", 0.0),
        (4.35, 1.02, "Thermal", 0.0),
        (4.85, 0.92, "Thermal", 0.0),
        (5.28, 0.80, "Thermal", 0.04),
        (5.54, 0.72, "Thermal", 0.12),  # Compact 12-chevron dark titanium core exit!
        (5.51, 0.69, "Thermal", 0.12),
        (4.95, 0.66, "Rubber", 0.0),
    ]
    core_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=96, chevron_amp=amp, n_chevrons=N_CHEVRONS_CORE)
        for z, r, _, amp in core_stations
    ]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[5, 6],
    )

    # 3. Compact Concentric Center Exhaust Plug (extends ~1.10 m past outer chevrons matching real 787!)
    plug_stations = [
        (4.95, 0.56, "Thermal"),
        (5.45, 0.45, "Thermal"),
        (5.82, 0.25, "Thermal"),
        (6.08, 0.09, "Thermal"),
        (6.18, 0.03, "Vane"),
    ]
    plug_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=40)
        for z, r, _ in plug_stations
    ]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Dark Compressor Face Backplate + 42 Bypass Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=60) for z, r in ((1.62, 1.40), (1.98, 1.38))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(42):
        a = TAU * i / 42
        pod.tube(
            (cx + 0.36 * cos(a + 0.08), cy - 0.03 + 0.36 * sin(a + 0.08), s0 + 1.62),
            (cx + 1.39 * cos(a), cy - 0.03 + 1.39 * sin(a), s0 + 1.54),
            0.030,
            material="Vane",
            segments=7,
        )

    # 5. Sleek Boeing 787 Aerodynamic Nacelle Strakes (Chines) seated cleanly behind the wide aluminum inlet band
    for sgn in (-1, 1):
        strake_rings = []
        for w in (1.64, 1.92):
            strake_rings.append(
                [
                    (cx + sgn * w, cy + y_off, s0 + z_off)
                    for z_off, y_off in ((1.18, 0.50), (1.82, 0.52), (2.12, 0.58), (2.02, 0.63))
                ]
            )
        pod.loft(strake_rings, material="Porcelain", flip=(sgn < 0), cap=True, smooth=False)

    # 6. 28-Segment Sleek Boeing 787 Under-Wing Engine Pylon (tucks cleanly BELOW the upper wing skin!)
    #    Wing chord at x=9.85m: LE at s0+2.95, wing centerline at cy+1.54, upper wing skin ~cy+1.98..2.12
    #    Keep pylon top strictly <= cy+1.86 so ZERO unsightly hump pokes through the upper wing!
    #    (z_rel, y_center_offset_from_cy, half_width, half_height)
    pylon_stations = [
        (1.05, 1.54, 0.03, 0.04),
        (1.50, 1.62, 0.11, 0.12),
        (2.15, 1.66, 0.17, 0.21),
        (2.95, 1.62, 0.21, 0.28),  # Passes smoothly under wing LE!
        (4.10, 1.48, 0.24, 0.42),
        (5.20, 1.32, 0.25, 0.48),
        (6.30, 1.18, 0.22, 0.46),
        (7.45, 1.12, 0.17, 0.36),
        (8.60, 1.16, 0.11, 0.22),
        (9.55, 1.24, 0.04, 0.10),
    ]
    n_pyl = 28
    pylon_rings = [
        [
            (cx + hw * cos(i * TAU / n_pyl), cy + y_off + hh * sin(i * TAU / n_pyl), s0 + z)
            for i in range(n_pyl)
        ]
        for z, y_off, hw, hh in pylon_stations
    ]
    pod.loft(
        pylon_rings,
        lambda k: "Alloy" if k >= 5 else "Porcelain",
        cap=True,
        smooth=True,
    )

    pod_obj = pod.build(parent)

    # 7. Independent Rotating 3D GEnx Fan Assembly (`Rotor_L` / `Rotor_R` — driven by live N1 RPM!)
    rotor_origin = (cx, cy - 0.028, s0 + 1.18)
    fan = B787Part(f"Rotor_{label}", origin=rotor_origin)

    # 56-segment dark spinner cone with smooth ogive profile
    spinner_stations = [
        (0.46, 0.025),
        (0.51, 0.135),
        (0.64, 0.245),
        (0.88, 0.345),
        (1.22, 0.388),
        (1.52, 0.395),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.028, s0, z, r, n=56) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # White helical safety spiral painted/raised on spinner nose
    for i in range(24):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.27
            r = 0.032 + j * 0.0078
            z_sp = 0.45 + 0.145 * ((r / 0.22) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.028 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.015, material="Porcelain", segments=6)

    # 18 Iconic Wide-Chord 3D Swept & Twisted GEnx Composite Fan Blades with Bright Alloy Leading Edge!
    n_blades = 18
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(16):
            t = j / 15.0  # hub -> tip
            rad = 0.33 + t * 1.055
            # Signature GEnx forward-then-aft S-sweep curve!
            theta = base_ang + 0.02 + 0.26 * t - 0.42 * (t ** 3)
            profile = []
            for k in range(14):
                b = k * TAU / 14
                # Blade chord width & twist angle varies continuously from root to tip
                sweep_th = cos(b) * (0.165 + 0.035 * t)
                ang = theta + sweep_th
                pitch_z = 0.215 * (1.0 - t * 0.58) * cos(b) + 0.022 * sin(b)
                camber_z = -0.078 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.028 + rad * sin(ang),
                        s0 + 1.15 + 0.13 * t + pitch_z + camber_z,
                    )
                )
            blade_rings.append(profile)
        fan.loft(
            blade_rings,
            lambda k: (lambda edge: "Alloy" if edge in (6, 7) else "Vane") if k >= 0 else "Seal",
            cap=True,
            smooth=True,
        )

    fan_obj = fan.build(parent)
    fan_obj["rotorAxis"] = [0.0, 0.0, 1.0]
    fan_obj["rotorSide"] = label
    return pod_obj, fan_obj
