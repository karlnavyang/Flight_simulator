"""PBR material palette and exact Airbus A380-800 (Superjumbo) datum constants (Airbus APM)."""

from _shared.airframe import AirframePart, group

# Official Airbus A380-800 Dimensions (Airbus Airport Planning Manual):
#   Overall Length:   72.72 m (full-length double-deck fuselage)
#   Wingspan:         79.75 m (half-span 39.875 m, signature Airbus UP+DOWN Arrowhead Wingtip Fences!)
#   Overall Height:   24.09 m (towering fin tip y = +17.90 m, belly y = -4.05 m, ~2.14 m belly-to-ground)
#   Fuselage Width:    7.14 m main deck (rx_m = 3.570 m) / 5.80 m upper deck (rx_u = 2.900 m)
#   Fuselage Height:   8.41 m (y_top = +4.36 m, y_bot = -4.05 m)
LENGTH = 72.72
HALF_SPAN = 39.875
CENTRE = LENGTH * 0.5  # 36.36 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle / Winglet are hot-swappable airline livery slots in Three.js WebGPU!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("e6ebf0", 0.25, 0.14, 0.42),    # Gloss full-length double-deck fuselage canvas
    "Fin": ("d8e0e8", 0.25, 0.14, 0.40),         # Towering 24.09 m vertical stabilizer + rudder canvas
    "Nacelle": ("dce3eb", 0.24, 0.18, 0.42),     # 4x Rolls-Royce Trent 900 outer cowling canvas
    "Winglet": ("cfd8e4", 0.25, 0.16, 0.38),     # Signature Airbus A380 UP+DOWN Arrowhead Wingtip Fence canvas
    # --- Fixed aerospace structural PBR slots ---
    "Wing": ("d8dee6", 0.30, 0.16, 0.28),        # Airbus A380 metallic-grey wing skin
    "Porcelain": ("e2e7ed", 0.27, 0.14, 0.34),   # Tailplane / canoe fairings / belly fairing / Satcom / trim
    "Titanium": ("d2dce8", 0.18, 0.88, 0.16),    # Polished leading-edge anti-ice slat strip
    "InletAlloy": ("c6cfd9", 0.28, 0.78, 0.12),  # Wide satin aluminum Trent 900 intake lip
    "Alloy": ("9aa8b6", 0.26, 0.76, 0.10),       # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Seal": ("1b222b", 0.50, 0.08, 0.0),         # Window rubber seals, wipers, control-surface gaps
    "Rubber": ("10151d", 0.68, 0.02, 0.0),       # Deep acoustic intake bore / spoiler bay floor
    "Vane": ("28303b", 0.34, 0.54, 0.08),        # Trent 900 24-blade swept hollow-titanium fan blades & OGVs
    "Thermal": ("524c48", 0.32, 0.82, 0.08),     # Dark burnt titanium core exhaust nozzle & plug
    "ApuMetal": ("96928c", 0.26, 0.84, 0.12),    # Brushed titanium A380 circular-oval APU tailcone exhaust
    "Glass": ("020408", 0.025, 0.08, 1.00),      # Deep jet-black reflective 6-pane low-mounted A380 cockpit glass
    "WindowFrame": ("cfd6e0", 0.28, 0.18, 0.30), # Crisp flush metallic frame around A380 cockpit panes
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class A380Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
