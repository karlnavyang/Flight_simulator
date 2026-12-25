"""Boeing 747-8 Intercontinental FOUR GEnx-2B67 turbofans (2 inboard + 2 outboard):
Wide satin-aluminum rolled inlet lip, 18-tooth serrated GEnx-2B67 chevron translating thrust reverser
cowl (`Reverser_L1/L2/R1/R2`), 6-ring 3D cascade louver grid, dark burnt-titanium core exhaust +
pointed plug, 18-blade spinning 3D composite rotor (`Rotor_L1/L2/R1/R2`) & swept forward pylon."""

from math import cos, sin
from _shared.airframe import TAU, nacelle_cylindrical_uv
from b747.materials import B747Part
from b747.wing import WING, interp

# Fixed forward inlet + fan cowl stations (z_rel <= 2.46 m):
# GEnx-2B67: fan diameter 2.65 m (bore r = 1.325 m), max outer nacelle radius = 1.62 m (3.24 m diameter!)
# Wide satin aluminum anti-ice inlet lip (~0.76 m) matching Air China B-2487 & Lufthansa D-ABYN photos!
GENX2B_FWD_COWL_STATIONS = [
    (0.070, 1.325, "Seal", 0.0),
    (0.022, 1.368, "InletAlloy", 0.0),
    (-0.022, 1.442, "InletAlloy", 0.0),  # Frontmost rolled satin-aluminum lip apex
    (0.032, 1.515, "InletAlloy", 0.0),
    (0.145, 1.568, "InletAlloy", 0.0),
    (0.380, 1.602, "InletAlloy", 0.0),
    (0.745, 1.618, "InletAlloy", 0.0),   # Wide authentic GEnx-2B67 satin aluminum inlet band
    (0.760, 1.619, "Seal", 0.0),         # Crisp hairline inlet-to-fan-cowl joint
    (0.780, 1.620, "Nacelle", 0.0),      # Painted fan cowl begins
    (1.260, 1.628, "Nacelle", 0.0),      # Max nacelle diameter ~3.26 m
    (1.880, 1.614, "Nacelle", 0.0),
    (2.448, 1.584, "Nacelle", 0.0),
    (2.462, 1.582, "Seal", 0.0),         # Fixed fan-cowl aft edge (matches translating reverser split!)
    (2.462, 1.512, "Seal", 0.0),
    (2.462, 1.340, "Rubber", 0.0),       # Return into inner acoustic fan duct
    (1.750, 1.340, "Rubber", 0.0),
    (1.040, 1.335, "Rubber", 0.0),
    (0.520, 1.330, "Seal", 0.0),
    (0.200, 1.325, "Seal", 0.0),
    (0.070, 1.325, "InletAlloy", 0.0),
]

# Translating Thrust Reverser Cowl (z_rel in [2.476..4.340 m], includes iconic 747-8 GEnx 18-chevron nozzle!)
GENX2B_REVERSER_COWL_STATIONS = [
    (2.482, 1.514, "Seal", 0.0),
    (2.476, 1.576, "Seal", 0.0),
    (2.498, 1.579, "Nacelle", 0.0),
    (3.060, 1.525, "Nacelle", 0.0),
    (3.600, 1.458, "Nacelle", 0.0),
    (3.900, 1.414, "Nacelle", 0.0),      # Start of iconic 747-8 GEnx-2B67 serrated chevrons!
    (4.080, 1.380, "Chevron", 0.075),
    (4.340, 1.336, "Chevron", 0.220),    # Crisp 18-tooth serrated chevron tips!
    (4.320, 1.312, "Alloy", 0.220),
    (4.040, 1.320, "Seal", 0.075),
    (3.480, 1.320, "Seal", 0.0),
    (3.020, 1.345, "Rubber", 0.0),
    (2.515, 1.502, "Seal", 0.0),
    (2.482, 1.514, "Seal", 0.0),
]

N_CHEVRONS_FAN = 18


def _cowl_ring(cx, cy, s0, z, rad, tilt=0.0, n=108, chevron_amp=0.0):
    pts = []
    for i in range(n):
        a = TAU * i / n
        ca, sa = cos(a), sin(a)
        chev = 0.0
        if chevron_amp > 0.0:
            phase = (N_CHEVRONS_FAN * a / TAU) % 1.0
            tri = 1.0 - abs(phase * 2.0 - 1.0)
            wave = tri * tri * (3.0 - 2.0 * tri)
            chev = chevron_amp * (0.42 * tri + 0.58 * wave)
        r_eff = rad - chev * 0.072
        pts.append(
            (
                cx + ca * r_eff,
                cy - 0.020 * z + sa * r_eff,
                s0 + z + chev - tilt * sa * rad,
            )
        )
    return pts


def _add_reverser_cascade_grid(pod, cx, cy, s0):
    """3D metallic forward-deflecting thrust reverser cascade louver boxes concealed beneath translating sleeve."""
    drum_stations = [
        (2.42, 1.34, "Rubber"),
        (2.50, 1.35, "Rubber"),
        (3.12, 1.32, "Rubber"),
        (3.20, 1.28, "Seal"),
    ]
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=48) for z, r, _ in drum_stations],
        lambda k: drum_stations[k + 1][2],
        cap=True,
        smooth=True,
    )

    for k_ring in range(6):
        z_v = 2.52 + k_ring * 0.104
        r_out = 1.482 - k_ring * 0.008
        r_in = 1.352
        v_rings = [
            _cowl_ring(cx, cy, s0, z_v + 0.020, r_in, tilt=0.0, n=48),
            _cowl_ring(cx, cy, s0, z_v - 0.022, r_out, tilt=0.0, n=48),
            _cowl_ring(cx, cy, s0, z_v - 0.005, r_out, tilt=0.0, n=48),
            _cowl_ring(cx, cy, s0, z_v + 0.036, r_in, tilt=0.0, n=48),
            _cowl_ring(cx, cy, s0, z_v + 0.020, r_in, tilt=0.0, n=48),
        ]
        pod.loft(v_rings, material="Alloy", cap=False, smooth=False)

    n_ribs = 18
    for i in range(n_ribs):
        a = TAU * i / n_ribs
        ca, sa = cos(a), sin(a)
        if sa > 0.92:
            continue
        is_rail = (abs(ca) < 0.20 and sa < -0.9) or (0.20 < abs(ca) < 0.44 and sa > 0.84)
        r_rib = 1.486 if is_rail else 1.472
        thick = 0.030 if is_rail else 0.016
        mat = "Titanium" if is_rail else "Seal"
        p0 = (cx + ca * r_rib, cy - 0.020 * 2.46 + sa * r_rib, s0 + 2.46)
        p1 = (cx + ca * (r_rib - 0.045), cy - 0.020 * 3.16 + sa * (r_rib - 0.045), s0 + 3.16)
        pod.tube(p0, p1, thick, material=mat, segments=6)


def build_engine(side, slot_idx, span_x, parent):
    """
    Build one complete Boeing 747-8 GEnx-2B67 turbofan:
      - side: -1 (port) or +1 (starboard)
      - slot_idx: 1 (inboard #2/#3) or 2 (outboard #1/#4)
      - span_x: 12.15 m (inboard) or 21.15 m (outboard)
    """
    side_lbl = "R" if side > 0 else "L"
    tag = f"{side_lbl}{slot_idx}"
    le, ch, wing_h, _, _ = interp(span_x, WING)

    # Authentic Boeing 747-8I forward-hung GEnx-2B67 placement (matching Lufthansa D-ABYN & Air China B-2487!):
    cx = side * span_x
    cy = wing_h - (1.42 if slot_idx == 1 else 1.38)
    s0 = le - (4.95 if slot_idx == 1 else 4.20)

    pod = B747Part(f"GEnx2B_{tag}")

    # 1a. Fixed Forward 108-segment Rolled-Lip Inlet + Fan Cowl
    n_cowl = 108
    fwd_cowl_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.068 * max(0.0, 1.0 - z / 3.4), n=n_cowl, chevron_amp=amp)
        for z, r, _, amp in GENX2B_FWD_COWL_STATIONS
    ]
    pod.loft(
        fwd_cowl_rings,
        lambda k: GENX2B_FWD_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.34),
        sharp_ring_indices=[12, 13],
    )

    # 1b. Internal 3D Thrust Reverser Cascade Vane Grid
    _add_reverser_cascade_grid(pod, cx, cy, s0)

    # 1c. Independent Translating Chevron Thrust Reverser Cowl (`Reverser_L1/L2/R1/R2`)
    rev_origin = (cx, cy - 0.020 * 2.476, s0 + 2.476)
    rev = B747Part(f"Reverser_{tag}", origin=rev_origin)
    rev_rings = [
        _cowl_ring(cx, cy, s0, z, r, tilt=0.068 * max(0.0, 1.0 - z / 3.4), n=n_cowl, chevron_amp=amp)
        for z, r, _, amp in GENX2B_REVERSER_COWL_STATIONS
    ]
    rev.loft(
        rev_rings,
        lambda k: GENX2B_REVERSER_COWL_STATIONS[k + 1][2],
        cap=False,
        smooth=True,
        mapper=lambda poly: nacelle_cylindrical_uv(poly, cx, cy, s0, s0 + 4.34),
        sharp_ring_indices=[1, 7, 8],
    )
    rev_obj = rev.build(parent)
    rev_obj["controlType"] = "reverser"
    rev_obj["controlSide"] = side_lbl
    rev_obj["slideAxis"] = [0.0, -0.020, 1.0]
    rev_obj["slideDist"] = 0.62

    # 2. Dark Burnt-Titanium Core Exhaust Nozzle (GEnx-2B67 smooth conical core exit!)
    core_stations = [
        (1.80, 1.05, "Rubber"),
        (3.20, 0.98, "Alloy"),
        (4.10, 0.88, "Thermal"),
        (4.78, 0.75, "Thermal"),
        (5.40, 0.60, "Thermal"),
        (5.38, 0.57, "Thermal"),
        (4.70, 0.55, "Rubber"),
    ]
    core_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=54) for z, r, _ in core_stations]
    pod.loft(
        core_rings,
        lambda k: core_stations[k + 1][2],
        cap=False,
        smooth=True,
        sharp_ring_indices=[4, 5],
    )

    # 3. Sleek Pointed Central Exhaust Plug
    plug_stations = [
        (4.85, 0.48, "Thermal"),
        (5.42, 0.38, "Thermal"),
        (5.96, 0.22, "Thermal"),
        (6.36, 0.08, "Thermal"),
        (6.54, 0.022, "Vane"),
    ]
    plug_rings = [_cowl_ring(cx, cy, s0, z, r, tilt=0.0, n=28) for z, r, _ in plug_stations]
    pod.loft(plug_rings, lambda k: plug_stations[k + 1][2], cap=True, smooth=True)

    # 4. Deep Compressor Face Backplate + 28 Outlet Guide Vanes (OGVs)
    pod.loft(
        [_cowl_ring(cx, cy, s0, z, r, n=36) for z, r in ((1.52, 1.335), (1.85, 1.320))],
        material="Rubber",
        cap=True,
        smooth=True,
    )
    for i in range(28):
        a = TAU * i / 28
        pod.tube(
            (cx + 0.36 * cos(a + 0.08), cy - 0.03 + 0.36 * sin(a + 0.08), s0 + 1.52),
            (cx + 1.32 * cos(a), cy - 0.03 + 1.32 * sin(a), s0 + 1.44),
            0.028,
            material="Vane",
            segments=6,
        )

    # 5. Inboard Nacelle Vortex Strake (Chine)
    inboard_sgn = -side
    strake_rings = []
    for w in (1.52, 1.78):
        strake_rings.append(
            [
                (cx + inboard_sgn * w, cy + y_off, s0 + z_off)
                for z_off, y_off in ((1.05, 0.48), (1.75, 0.50), (2.05, 0.56), (1.92, 0.62))
            ]
        )
    pod.loft(strake_rings, material="Porcelain", flip=(inboard_sgn < 0), cap=True, smooth=False)

    # 6. Sleek Boeing 747-8 Long Forward-Cantilevered Under-Wing Engine Pylon (chord-proportional aft taper ahead of t=0.72 flap hinge!)
    d_le = le - s0  # 4.95 m inboard or 4.20 m outboard
    dy_wing = wing_h - cy  # ~1.42 m
    aft_max = ch * 0.67  # Strictly ahead of t=0.72 flap hinge on BOTH inboard (ch=9.57) and outboard (ch=6.01)!
    pylon_stations = [
        (1.30, 1.35, 0.04, 0.05),
        (2.10, 1.40, 0.14, 0.15),
        (3.10, 1.42, 0.21, 0.22),
        (d_le - 0.55, dy_wing - 0.05, 0.25, 0.28),
        (d_le + aft_max * 0.06, dy_wing - 0.12, 0.27, 0.36),  # Engages cleanly under/into wing box!
        (d_le + aft_max * 0.26, dy_wing - 0.22, 0.24, 0.35),
        (d_le + aft_max * 0.48, dy_wing - 0.30, 0.20, 0.29),
        (d_le + aft_max * 0.68, dy_wing - 0.33, 0.14, 0.21),
        (d_le + aft_max * 0.86, dy_wing - 0.31, 0.07, 0.11),
        (d_le + aft_max * 1.00, dy_wing - 0.28, 0.028, 0.05),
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

    # 7. Independent Rotating 3D GEnx-2B67 18-Blade Composite Fan Assembly (`Rotor_L1/L2/R1/R2`)
    rotor_origin = (cx, cy - 0.020, s0 + 1.08)
    fan = B747Part(f"Rotor_{tag}", origin=rotor_origin)

    spinner_stations = [
        (0.42, 0.025),
        (0.48, 0.135),
        (0.62, 0.248),
        (0.84, 0.345),
        (1.12, 0.388),
        (1.40, 0.396),
    ]
    fan.loft(
        [_cowl_ring(cx, cy - 0.020, s0, z, r, n=36) for z, r in spinner_stations],
        material="Seal",
        cap=True,
        smooth=True,
    )

    # Iconic white helical safety spiral on spinner nose (clearly visible in Air China B-2487 Photo 2!)
    for i in range(18):
        pts = []
        for j in (i, i + 1):
            ang = j * 0.33
            r = 0.032 + j * 0.0095
            z_sp = 0.415 + 0.155 * ((r / 0.220) ** 1.85)
            pts.append((cx + r * cos(ang), cy - 0.020 + r * sin(ang), s0 + z_sp))
        fan.tube(pts[0], pts[1], 0.015, material="Porcelain", segments=5)

    # 18 Authentic GEnx-2B67 Swept Composite Fan Blades with Titanium Leading Edge!
    n_blades = 18
    for i in range(n_blades):
        base_ang = i * TAU / n_blades
        blade_rings = []
        for j in range(10):
            t = j / 9.0
            rad = 0.34 + t * 0.975
            theta = base_ang + 0.02 + 0.24 * t - 0.38 * (t ** 3)
            profile = []
            for k in range(10):
                b = k * TAU / 10
                sweep_th = cos(b) * (0.165 + 0.032 * t)
                ang = theta + sweep_th
                pitch_z = 0.205 * (1.0 - t * 0.56) * cos(b) + 0.022 * sin(b)
                camber_z = -0.072 * (sin(b) ** 2)
                profile.append(
                    (
                        cx + rad * cos(ang),
                        cy - 0.020 + rad * sin(ang),
                        s0 + 1.06 + 0.10 * t + pitch_z + camber_z,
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
    fan_obj["rotorSide"] = side_lbl
    return pod_obj, fan_obj
