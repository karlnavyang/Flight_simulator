"""PBR material palette and exact Airbus A320neo (CFM LEAP-1A + Sharklets) datum constants."""

from _shared.airframe import AirframePart, group

# Official Airbus A320neo (with Sharklets) Dimensions (Airbus Airport Planning Manual):
#   Overall Length:  37.57 m
#   Wingspan:        35.80 m (half-span 17.90 m, single upward Airbus Sharklets)
#   Overall Height:  11.76 m (fin tip y = +7.83 m above centerline, belly y = -2.05 m -> ~1.88 m belly-to-ground)
#   Fuselage Width:   3.95 m (rx = 1.975 m)
#   Fuselage Height:  4.14 m (rt = 2.090 m, rb = 2.050 m)
LENGTH = 37.57
HALF_SPAN = 17.90
CENTRE = LENGTH * 0.5  # 18.785 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle / Winglet are hot-swappable airline livery slots in Three.js WebGPU!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("e6ebf0", 0.25, 0.14, 0.42),    # Crisp gloss airline fuselage canvas
    "Fin": ("d8e0e8", 0.25, 0.14, 0.40),         # Vertical stabilizer + root fillet + rudder canvas
    "Nacelle": ("dce3eb", 0.24, 0.18, 0.42),     # CFM LEAP-1A outer cowling canvas
    "Winglet": ("cfd8e4", 0.25, 0.16, 0.38),     # Single upward Airbus Sharklet canvas
    # --- Fixed aerospace structural PBR slots (preserved across all airline liveries!) ---
    "Wing": ("d8dee6", 0.30, 0.16, 0.28),        # Airbus A320 metallic-grey wing skin
    "Porcelain": ("e2e7ed", 0.27, 0.14, 0.34),   # Tailplane / canoe fairings / belly fairing / Satcom / trim
    "Titanium": ("d2dce8", 0.18, 0.88, 0.16),    # Polished leading-edge slat & fin anti-ice strip
    "InletAlloy": ("c6cfd9", 0.28, 0.78, 0.12),  # Satin polished aluminum LEAP-1A intake lip
    "Alloy": ("9aa8b6", 0.26, 0.76, 0.10),       # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Seal": ("1b222b", 0.50, 0.08, 0.0),         # Window rubber seals, wipers, control-surface gaps
    "Rubber": ("10151d", 0.68, 0.02, 0.0),       # Deep acoustic intake bore / spoiler bay floor
    "Vane": ("28303b", 0.34, 0.54, 0.08),        # 3D-woven carbon fan blades & OGVs
    "Thermal": ("524c48", 0.32, 0.82, 0.08),     # Satin dark titanium LEAP-1A core exhaust nozzle & plug
    "ApuMetal": ("96928c", 0.26, 0.84, 0.12),    # Brushed titanium Airbus APU exhaust tailpipe
    "Glass": ("020408", 0.025, 0.08, 1.00),      # Deep jet-black reflective 6-pane Airbus A320 cockpit glass
    "WindowFrame": ("cfd6e0", 0.28, 0.18, 0.30), # Crisp flush metallic frame around A320 cockpit panes
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class A320Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
