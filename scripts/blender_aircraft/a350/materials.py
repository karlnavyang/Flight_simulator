"""PBR material palette and exact Airbus A350-900 (Trent XWB-84 + Scimitar Winglets) datum constants."""

from _shared.airframe import AirframePart, group

# Official Airbus A350-900 Dimensions (Airbus Airport Planning Manual + Korean Air HL8598 pixel calibration):
#   Overall Length:   66.80 m
#   Wingspan:         64.75 m (half-span 32.375 m, graceful swept-up curved Scimitar Winglets)
#   Overall Height:   17.05 m (slender fin tip y = +11.67 m, belly y = -3.045 m, ~2.34 m belly-to-ground)
#   Fuselage Width:    5.96 m (rx = 2.980 m, XWB "Extra Wide Body" circular-oval cross-section)
#   Fuselage Height:   6.09 m (rt = 3.045 m, rb = 3.045 m)
LENGTH = 66.80
HALF_SPAN = 32.375
CENTRE = LENGTH * 0.5  # 33.40 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle / Winglet are hot-swappable airline livery slots in Three.js WebGPU!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("e6ebf0", 0.25, 0.14, 0.42),    # Crisp gloss airline fuselage canvas
    "Fin": ("d8e0e8", 0.25, 0.14, 0.40),         # Slender A350 vertical stabilizer + rudder canvas
    "Nacelle": ("dce3eb", 0.24, 0.18, 0.42),     # Rolls-Royce Trent XWB-84 outer cowling canvas
    "Winglet": ("cfd8e4", 0.25, 0.16, 0.38),     # Graceful curved A350 Scimitar Winglet canvas
    # --- Fixed aerospace structural PBR slots (preserved across all airline liveries!) ---
    "Wing": ("d8dee6", 0.30, 0.16, 0.28),        # Airbus A350 metallic-grey composite wing skin
    "Porcelain": ("e2e7ed", 0.27, 0.14, 0.34),   # Tailplane / canoe fairings / belly fairing / Satcom / trim
    "Titanium": ("d2dce8", 0.18, 0.88, 0.16),    # Polished leading-edge anti-ice slat strip
    "InletAlloy": ("c6cfd9", 0.28, 0.78, 0.12),  # Wide satin polished aluminum Trent XWB intake lip
    "Alloy": ("9aa8b6", 0.26, 0.76, 0.10),       # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Seal": ("1b222b", 0.50, 0.08, 0.0),         # Window rubber seals, wipers, control-surface gaps
    "ZorroMask": ("030407", 0.32, 0.04, 0.18),   # Signature rich jet-black Airbus A350 "Zorro" cockpit mask!
    "Rubber": ("10151d", 0.68, 0.02, 0.0),       # Deep acoustic intake bore / spoiler bay floor
    "Vane": ("28303b", 0.34, 0.54, 0.08),        # Trent XWB swept hollow-titanium fan blades & OGVs
    "Thermal": ("524c48", 0.32, 0.82, 0.08),     # Satin dark titanium Trent XWB core exhaust nozzle & plug
    "ApuMetal": ("96928c", 0.26, 0.84, 0.12),    # Brushed titanium Airbus A350 oval APU exhaust tailcone
    "Glass": ("020408", 0.025, 0.08, 1.00),      # Deep jet-black reflective 6-pane curved A350 cockpit glass
    "WindowFrame": ("05070b", 0.30, 0.06, 0.20), # Sleek jet-black frame blending seamlessly into A350 Zorro mask
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class A350Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
