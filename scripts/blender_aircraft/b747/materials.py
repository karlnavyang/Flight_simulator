"""PBR material palette and exact Boeing 747-8 Intercontinental (B748) datum constants (Boeing D6-58326-3)."""

from _shared.airframe import AirframePart, group

# Official Boeing 747-8 Intercontinental Dimensions:
#   Overall Length:   76.25 m (longest commercial passenger airliner in the world)
#   Wingspan:         68.40 m (half-span 34.20 m, sleek Raked Wingtips — NO vertical winglets!)
#   Overall Height:   19.35 m (fin tip y = +14.45 m, belly y = -3.20 m, ~1.70 m belly-to-ground)
#   Main Deck Width:   6.50 m (rx_main = 3.25 m, rt_main = 3.20 m, rb_main = 3.20 m)
#   Upper Deck Hump:   4.36 m wide (rx_upper = 2.18 m), peaking at y = +4.88 m (8.08 m double-deck height!)
LENGTH = 76.25
HALF_SPAN = 34.20
CENTRE = LENGTH * 0.5  # 38.125 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle are hot-swappable airline livery slots in Three.js WebGPU!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("e6ebf0", 0.25, 0.14, 0.42),    # Gloss airline double-deck fuselage canvas
    "Fin": ("d8e0e8", 0.25, 0.14, 0.40),         # Vertical stabilizer + dorsal fillet + rudder canvas
    "Nacelle": ("dce3eb", 0.24, 0.18, 0.42),     # 4x GEnx-2B67 outer cowling canvas
    # --- Fixed aerospace structural PBR slots ---
    "Wing": ("d8dee6", 0.30, 0.16, 0.28),        # Boeing 747-8 metallic-grey wing skin
    "Porcelain": ("e2e7ed", 0.27, 0.14, 0.34),   # Tailplane / canoe fairings / belly fairing / Satcom / trim
    "Titanium": ("d2dce8", 0.18, 0.88, 0.16),    # Polished leading-edge anti-ice strip
    "InletAlloy": ("c6cfd9", 0.28, 0.78, 0.12),  # Wide satin aluminum GEnx-2B67 intake lip
    "Alloy": ("9aa8b6", 0.26, 0.76, 0.10),       # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Chevron": ("dce3eb", 0.25, 0.20, 0.38),     # GEnx-2B67 18-tooth serrated chevron fan nozzle
    "Seal": ("1b222b", 0.50, 0.08, 0.0),         # Window rubber seals, wipers, control-surface gaps
    "Rubber": ("10151d", 0.68, 0.02, 0.0),       # Deep acoustic intake bore / spoiler bay floor
    "Vane": ("28303b", 0.34, 0.54, 0.08),        # GEnx composite fan blades & OGVs
    "Thermal": ("524c48", 0.32, 0.82, 0.08),     # Dark burnt titanium core exhaust nozzle & plug
    "ApuMetal": ("96928c", 0.26, 0.84, 0.12),    # Brushed titanium 747-8 APU tailcone exhaust
    "Glass": ("020408", 0.025, 0.08, 1.00),      # Deep jet-black reflective 6-pane Boeing 747 cockpit glass
    "WindowFrame": ("cfd6e0", 0.28, 0.18, 0.30), # Crisp flush metallic frame around 747 cockpit panes
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class B747Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
