"""PBR material palette and exact Boeing 737-800 (737-8 / B738) datum constants (Boeing D6-58325-6)."""

from _shared.airframe import AirframePart, group

# Official Boeing 737-800 (with Blended Winglets) Dimensions:
#   Overall Length:  39.47 m
#   Wingspan:        35.79 m (half-span 17.895 m, single upward Blended Winglets)
#   Overall Height:  12.55 m (with 0.52 m CFM56-7B engine-to-ground clearance)
#   Fuselage Width:   3.76 m (rx = 1.88 m)
#   Fuselage Height:  4.01 m (rt = 2.04 m, rb = 1.97 m)
LENGTH = 39.47
HALF_SPAN = 17.895
CENTRE = LENGTH * 0.5  # 19.735 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle / Winglet are livery-swappable slots for runtime airline switching!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("e6ebf0", 0.26, 0.14, 0.40),    # Crisp gloss white / airline fuselage canvas
    "Fin": ("d8e0e8", 0.26, 0.14, 0.38),         # Vertical stabilizer + dorsal fin + rudder canvas
    "Nacelle": ("dce3eb", 0.25, 0.18, 0.40),     # CFM56-7B outer cowling canvas
    "Winglet": ("cfd8e4", 0.26, 0.16, 0.36),     # Single upward Blended Winglet canvas
    # --- Fixed aerospace structural PBR slots (preserved across all airline liveries!) ---
    "Wing": ("d8dee6", 0.31, 0.16, 0.28),        # Boeing 737-800 metallic-grey wing skin
    "Porcelain": ("e2e7ed", 0.28, 0.14, 0.34),   # Tailplane / canoe fairings / belly fairing / trim
    "Titanium": ("d2dce8", 0.18, 0.88, 0.16),    # Polished leading-edge slat & fin anti-ice strip
    "InletAlloy": ("c6cfd9", 0.29, 0.76, 0.12),  # Satin polished aluminum CFM56-7B intake lip
    "Alloy": ("9aa8b6", 0.27, 0.76, 0.10),       # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Seal": ("1b222b", 0.50, 0.08, 0.0),         # Window rubber seals, wipers, control-surface gaps
    "Rubber": ("10151d", 0.68, 0.02, 0.0),       # Deep acoustic intake bore / spoiler bay floor
    "Vane": ("28303b", 0.34, 0.54, 0.08),        # Titanium/composite fan blades & OGVs
    "Thermal": ("524c48", 0.33, 0.80, 0.08),     # Satin metallic-titanium CFM56-7B core exhaust nozzle & plug
    "ApuMetal": ("96928c", 0.26, 0.84, 0.12),    # Brushed titanium APU exhaust tailpipe
    "Glass": ("020408", 0.025, 0.08, 1.00),      # Deep jet-black reflective 6-pane Boeing 737 cockpit glass
    "WindowFrame": ("cfd6e0", 0.28, 0.18, 0.30), # Crisp flush aluminum perimeter frame around 737 cockpit panes
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class B737Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
