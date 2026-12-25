"""Boeing 737-800 (737-8) twin CFM56-7B turbofans:
Iconic flattened-bottom Boeing 737 intake chin ("hamster pouch"), satin aluminum lip, smooth circular
translating thrust reverser cowl (NO MAX chevrons!), 3D cascade vanes, 18-blade 3D rotor & pylon."""

from math import cos, pi, sin
from _shared.airframe import TAU, clamp, nacelle_cylindrical_uv
from b737.materials import B737Part
from b737.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 1.74 m):
# CFM LEAP-1B: fan diameter 1.76 m (bore r = 0.88 m), max outer nacelle radius = 1.18 m (2.36 m wide)
# Wide satin aluminum anti-ice inlet lip (~0.48 m wide) transitioning cleanly into painted fan cowl!
LEAP_FWD_COWL_STATIONS = [
    (0.055, 0.880, "Seal", 0.0),
    (0.018, 0.915, "InletAlloy", 0.0),
    (-0.018, 0.975, "InletAlloy", 0.0),  # Frontmost rolled satin-aluminum lip apex
    (0.028, 1.040, "InletAlloy", 0.0),
    (0.115, 1.092, "InletAlloy", 0.0),
    (0.260, 1.132, "InletAlloy", 0.0),
    (0.465, 1.162, "InletAlloy", 0.0),   # Wide authentic LEAP-1B satin aluminum inlet band
    (0.478, 1.163, "Seal", 0.0),         # Crisp hairline inlet-to-fan-cowl joint
    (0.495, 1.165, "Nacelle", 0.0),      # Painted fan cowl begins
    (0.880, 1.180, "Nacelle", 0.0),      # Max nacelle width ~2.36 m
    (1.320, 1.174, "Nacelle", 0.0),
    (1.732, 1.152, "Nacelle", 0.0),
    (1.744, 1.150, "Seal", 0.0),         # Fixed fan-cowl aft edge (matches translating reverser split!)
    (1.744, 1.095, "Seal", 0.0),
    (1.744, 0.892, "Rubber", 0.0),       # Return into inner acoustic fan duct
    (1.220, 0.892, "Rubber", 0.0),
    (0.720, 0.888, "Rubber", 0.0),
    (0.360, 0.883, "Seal", 0.0),
    (0.150, 0.880, "Seal", 0.0),
    (0.055, 0.880, "InletAlloy", 0.0),
]

# Translating Thrust Reverser Cowl (z_rel in [1.755..3.100 m]) — smooth circular Boeing 737-800 CFM56-7B nozzle!
# Slides aft by 0.48 m on reverse thrust deployment to expose 3D forward-deflecting cascade louver grid!
LEAP_REVERSER_COWL_STATIONS = [
    (1.760, 1.096, "Seal", 0.0),
    (1.755, 1.146, "Seal", 0.0),         # Crisp 1.1 cm dark split bevel
    (1.775, 1.148, "Nacelle", 0.0),
    (2.180, 1.112, "Nacelle", 0.0),
    (2.580, 1.064, "Nacelle", 0.0),
    (2.880, 1.022, "Nacelle", 0.0),
    (3.095, 0.985, "Nacelle", 0.0),      # Smooth circular Boeing 737-800 CFM56-7B fan nozzle lip!
    (3.100, 0.962, "Alloy", 0.0),        # Clean metallic nozzle rim thickness
    (2.940, 0.955, "Seal", 0.0),
    (2.520, 0.950, "Seal", 0.0),
    (2.180, 0.962, "Rubber", 0.0),
    (1.790, 1.088, "Seal", 0.0),
    (1.760, 1.096, "Seal", 0.0),
]

N_CHEVRONS_FAN = 18


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=144, chevron_amp=0.0, flatten_bottom=0.0):
    pts = []
    for i in range(n):
        a = TAU * i / n
        ca, sa = cos(a), sin(a)
        chev = 0.0
        if chevron_amp > 0.0:
            phase = (N_CHEVRONS_FAN * a / TAU) % 1.0
            tri = 1.0 - abs(phase * 2.0 - 1.0)
            wave = tri * tri * (3.0 - 2.0 * tri)
            chev = chevron_amp * (0.30 * tri + 0.70 * wave)
        r_eff = rad - chev * 0.070

        # Iconic Boeing 737-800 CFM56-7B flattened-bottom intake chin ("hamster pouch")!
        # C^2 smooth at sa = 0 (ZERO equator step-jump crease!) while preserving the flat bottom & lower cheeks.
        rx = r_eff
        ry = r_eff
        if flatten_bottom > 0.0 and sa < 0.0:
            t_bot = -sa
            ry = r_eff * (1.0 - 0.145 * flatten_bottom * (t_bot * t_bot))
            # Smooth C^1 cheek fullness peaking at t_bot ~ 0.57 (-35 deg), strictly 0 with 0 slope at sa = 0!
            cheek = (t_bot * t_bot) * ((1.0 - t_bot) ** 1.5) / 0.0916
            rx = r_eff * (1.0 + 0.042 * flatten_bottom * cheek)

        pts.append(
            (
                cx + ca * rx,
                cy - 0.018 * z + sa * ry,
                s0 + z + chev - tilt * sa * rad,
            )
        )
    return pts


def _flat_amt_at(z):
    """Continuous Boeing 737-800 CFM56-7B flat-bottom profile from front lip (1.0) through aft reverser cowl (0.70)."""
    if z <= 1.80:
        return 1.0
    return clamp(1.0 - 0.30 * ((z - 1.80) / 1.30), 0.70, 1.0)


def _add_reverser_cascade_grid(pod, cx, cy, s0):
    """3D metallic forward-deflecting thrust reverser cascade louver boxes conformally tucked inside flat-bottom cowl."""
    drum_stations = [
        (1.70, 0.915, "Rubber"),
        (1.77, 0.922, "Rubber"),
        (2.26, 0.902, "Rubber"),
        (2.34, 0.880, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72, flatten_bottom=_flat_amt_at(z) * 0.95) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    # 6 Forward-angled metallic louver rings (z = 1.78..2.20 m, conformally flattened at bottom -> ZERO poke-through!)
    for k_ring in range(6):
        z_v = 1.78 + k_ring * 0.082
        r_out = 1.045 - k_ring * 0.008
        r_in = 0.922
        fl_v = _flat_amt_at(z_v) * 0.95
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.018, r_in, tilt=0.0, n=72, flatten_bottom=fl_v),
            _cowl_ring(cx, cy, s0, z_v - 0.018, r_out, tilt=0.0, n=72, flatten_bottom=fl_v),
            _cowl_ring(cx, cy, s0, z_v - 0.004, r_out, tilt=0.0, n=72, flatten_bottom=fl_v),
            _cowl_ring(cx, cy, s0, z_v + 0.032, r_in, tilt=0.0, n=72, flatten_bottom=fl_v),
            _cowl_ring(cx, cy, s0, z_v + 0.018, r_in, tilt=0.0, n=72, flatten_bottom=fl_v),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    # 20 Axial divider ribs + Titanium guide rails (conformally flattened at bottom!)
    n_ribs = 20
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        if sa > 0.92:
            continue
        is_rail = (abs(ca) < 0.20 and sa < -0.9) or (0.20 < abs(ca) < 0.44 and sa > 0.84)
        r_rib = 1.045 if is_rail else 1.032
        thick = 0.022 if is_rail else 0.012
        mat = "Titanium" if is_rail else "Seal"
        fl0 = _flat_amt_at(1.74) * 0.95
        fl1 = _flat_amt_at(2.30) * 0.95
        ry_scale0 = (1.0 - 0.145 * fl0 * (sa * sa)) if sa < 0.0 else 1.0
        ry_scale1 = (1.0 - 0.145 * fl1 * (sa * sa)) if sa < 0.0 else 1.0
        p0 = (cx + ca * r_rib, cy - 0.018 * 1.74 + sa * r_rib * ry_scale0, s0 + 1.74)
        p1 = (cx + ca * (r_rib - 0.042), cy - 0.018 * 2.30 + sa * (r_rib - 0.042) * ry_scale1, s0 + 2.30)
        pod.tube(p0, p1, thick, material=mat, segments=8)


def build_engine(side, parent):
    """Build one complete CFM LEAP-1B turbofan nacelle, sliding chevron reverser, cascade grid, pylon & 3D rotor."""
    label = "R" if side > 0 else "L"
    span_x = 4.92
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic Boeing 737 MAX 8 high-and-forward LEAP-1B placement (matching Ryanair EI-IJK photo!)
    cx = side * span_x
    cy = wing_h - 0.89   # ~ -1.78 m -> bottom at ~ -2.85 m -> 0.56 m realistic ground clearance!
    s0 = le - 2.65       # Inlet hangs prominently forward of wing LE (~13.50 m)!

    pod = B737Part(f"LEAP1B_{label}")

    # 1a. Fixed Forward 144-segment Rolled-Lip Inlet + Fan Cowl (full continuous 737-800 flat bottom!)
    n_cowl = 144
    fwd_cowl_rings = []
    for idx, (z, r, _, amp) in enumerate(LEAP_FWD_COWL_STATIONS):
        flat_amt = _flat_amt_at(z) if (1 <= idx <= 13) else 0.0
        fwd_cowl_rings.append(
            _cowl_ring(
                cx,
                cy,
                s0,
                z,
                r,
                tilt=0.075 * max(0.0, 1.0 - z / 2.6),
                n=n_cowl,
                chevron_amp=amp,
                flatten_bottom=flat_amt,
            )
        )
    pod.loft(
        fwd_cowl_rings,
        lambda k: LEAP_FWD_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 3.22),
        sharp_ring_indices=[12, 13],
    )

    # 1b. Internal 3D Thrust Reverser Cascade Vane Grid
    _add_reverser_cascade_grid(pod, cx, cy, s0)

    # 1c. Independent Translating Thrust Reverser Cowl (`Reverser_L/R`) — continuous flat bottom through aft nozzle!
    rev_origin = (cx, cy - 0.018 * 1.755, s0 + 1.755)
    rev = B737Part(f"Reverser_{label}", origin=rev_origin)
    rev_rings = []
    for idx, (z, r, _, amp) in enumerate(LEAP_REVERSER_COWL_STATIONS):
        flat_rev = _flat_amt_at(z) if idx <= 8 else (_flat_amt_at(z) * 0.90)
        rev_rings.append(
            _cowl_ring(
                cx,
                cy,
                s0,
                z,
                r,
                tilt=0.075 * max(0.0, 1.0 - z / 2.6),
                n=n_cowl,
                chevron_amp=amp,
                flatten_bottom=flat_rev,
            )
        )
    rev.loft(
        rev_rings,
        lambda k: LEAP_REVERSER_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 3.12),
        sharp_ring_indices=[1, 6, 7],
    )
    rev_obj = rev.build(parent)
    rev_obj["controlType"] = "reverser"
    rev_obj["controlSide"] = label
    rev_obj["slideAxis"] = [0.0, -0.018, 1.0]
    rev_obj["slideDist"] = 0.48

    # 2. Compact Dark Burnt-Titanium Core Exhaust Nozzle (smooth conical LEAP-1B core exit!)
    core_stations = [
        (1.20, 0.78, "Rubber"),
        (2.12, 0.72, "Alloy"),
        (2.86, 0.65, "Thermal"),
        (3.26, 0.57, "Thermal"),
        (3.64, 0.48, "Thermal"),
        (3.62, 0.455, "Thermal"),
        (3.20, 0.435, "Rubber"),
    ]
    core_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=72) for z, r, _ in core_stations]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[4, 5],
    )

    # 3. Sleek Pointed Center Exhaust Plug
    plug_stations = [
        (3.22, 0.36, "Thermal"),
        (3.62, 0.28, "Thermal"),
        (3.88, 0.15, "Thermal"),
        (4.06, 0.05, "Thermal"),
        (4.14, 0.018, "Vane"),
    ]
    plug_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=36) for z, r, _ in plug_stations]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Compressor Face Backplate + 36 Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=52) for z, r in ((1.02, 0.885), (1.26, 0.875))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(36):
        a = TAU * i / 36
        pod.tube(
            (cx + 0.24 * cos(a + 0.08), cy - 0.02 + 0.24 * sin(a + 0.08), s0 + 1.02),
            (cx + 0.88 * cos(a), cy - 0.02 + 0.88 * sin(a), s0 + 0.96),
            0.020,
            material="Vane",
            segments=7,
        )

    # 5. Inboard Nacelle Aerodynamic Vortex Strake (Chine) — classic Boeing 737 inboard cowl strake!
    inboard_sgn = -side
    strake_rings = []
    for w in (1.08, 1.29):
        strake_rings.append(
            [
                (cx + inboard_sgn * w, cy + y_off, s0 + z_off)
                for z_off, y_off in ((0.76, 0.36), (1.22, 0.38), (1.42, 0.43), (1.34, 0.47))
            ]
        )
    pod.loft(strake_rings, material="Porcelain", flip=(inboard_sgn < 0), cap=True, smooth=False)

    # 6. Sleek Boeing 737 MAX 8 Forward-Cantilevered Under-Wing Engine Pylon (tucks cleanly under wing skin, ahead of t=0.72 flap hinge!)
    pylon_stations = [
        (0.75, 1.00, 0.025, 0.03),
        (1.15, 1.05, 0.09, 0.10),
        (1.65, 1.06, 0.13, 0.17),
        (2.30, 1.02, 0.16, 0.23),  # Passes cleanly below wing LE!
        (3.05, 0.92, 0.18, 0.30),
        (3.75, 0.82, 0.17, 0.30),
        (4.45, 0.77, 0.14, 0.24),
        (5.05, 0.76, 0.10, 0.16),
        (5.50, 0.77, 0.055, 0.09),
        (5.82, 0.78, 0.022, 0.04),  # Ends cleanly at s = 19.33 m (0.21 m FORWARD of s = 19.54 m flap hinge!)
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

    # 7. Independent Rotating 3D CFM LEAP-1B 18-Blade Carbon Fan Assembly (`Rotor_L/R`)
    rotor_origin = (cx, cy - 0.018, s0 + 0.74)
    fan = B737Part(f"Rotor_{label}", origin=rotor_origin)

    spinner_stations = [
        (0.28, 0.018),
        (0.32, 0.090),
        (0.41, 0.165),
        (0.56, 0.232),
        (0.76, 0.260),
        (0.96, 0.265),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.018, s0, z, r, n=48) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # White helical safety spiral on spinner nose
    for i in range(20):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.30
            r = 0.022 + j * 0.0056
            z_sp = 0.275 + 0.105 * ((r / 0.145) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.018 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.010, material="Porcelain", segments=6)

    # 18 Authentic CFM LEAP-1B Wide-Chord 3D-Woven Carbon Fan Blades with Titanium Leading Edge!
    n_blades = 18
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(14):
            t = j / 13.0
            rad = 0.22 + t * 0.652
            theta = base_ang + 0.02 + 0.24 * t - 0.38 * (t ** 3)
            profile = []
            for k in range(12):
                b = k * TAU / 12
                sweep_th = cos(b) * (0.165 + 0.032 * t)
                ang = theta + sweep_th
                pitch_z = 0.140 * (1.0 - t * 0.56) * cos(b) + 0.015 * sin(b)
                camber_z = -0.052 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.018 + rad * sin(ang),
                        s0 + 0.72 + 0.08 * t + pitch_z + camber_z,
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
