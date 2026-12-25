"""PBR material palette and exact Boeing 787-8 Dreamliner datum constants (Boeing D6-58333)."""

from _shared.airframe import AirframePart, group

# Boeing 787-8 Dreamliner proportions (sleek elongated fuselage 64.52 m, wingspan 60.12 m, height 16.92 m):
#   Overall Length: 64.52 m (+4.60 m additional constant barrel stretch preserving exact 8.20m photo-matched nose!)
#   Wingspan:       60.12 m (half-span 30.06 m)
#   Overall Height: 16.92 m
#   Fuselage Width:  5.77 m (rx = 2.885 m)
#   Fuselage Height: 5.95 m (ry = 2.985 / 2.965 m)
LENGTH = 64.52
HALF_SPAN = 30.06  # 60.12 m total wingspan
CENTRE = LENGTH * 0.5  # 32.26 m

# Material specs: (hex_srgb, roughness, metalness, clearcoat[, emission])
# Fuselage / Fin / Nacelle are dedicated livery-swappable slots for runtime airline switching!
PAINTS = {
    # --- Livery-swappable primary airframe slots ---
    "Fuselage": ("d0d6df", 0.27, 0.20, 0.38),   # Silver Mica / Airline fuselage canvas
    "Fin": ("c8d0dc", 0.26, 0.18, 0.36),        # Vertical stabilizer + rudder canvas
    "Nacelle": ("c9d1db", 0.25, 0.22, 0.38),    # Engine outer cowling canvas
    # --- Fixed aerospace structural PBR slots (preserved across all airline liveries!) ---
    "Wing": ("d6dce4", 0.31, 0.18, 0.26),       # Composite Dreamliner wing skin
    "Porcelain": ("dce2ea", 0.28, 0.16, 0.32),  # Tailplane / fairings / white trim
    "Titanium": ("cdd8e4", 0.19, 0.88, 0.15),   # Polished wing LE anti-ice & bright lip apex
    "InletAlloy": ("bfc8d2", 0.33, 0.72, 0.10), # Authentic wide Boeing 787 satin/matte aluminum inlet barrel!
    "Alloy": ("9aa8b6", 0.27, 0.74, 0.10),      # Brushed aluminum pylon heat-shield / blade LE / cascades
    "Chevron": ("ced5de", 0.27, 0.24, 0.34),    # Crisp light composite GEnx serrated chevron nozzle lip
    "Seal": ("1c232c", 0.50, 0.08, 0.0),        # Window seals, wipers, control-surface gaps
    "Rubber": ("10151d", 0.68, 0.02, 0.0),      # Deep acoustic intake barrel / dark bore
    "Vane": ("2c3540", 0.34, 0.52, 0.08),       # GEnx carbon-composite fan blades & OGVs
    "Thermal": ("3e3a38", 0.36, 0.78, 0.05),    # Dark burnt-titanium core exhaust nozzle
    "ApuMetal": ("928e88", 0.27, 0.84, 0.12),   # Brighter warm brushed-titanium / Inconel APU exhaust nozzle!
    "Glass": ("020408", 0.025, 0.08, 1.00),     # Deep jet-black PPG 787 cockpit glass with crisp Fresnel reflection
    "WindowFrame": ("d2d8e2", 0.28, 0.16, 0.30), # Subtle flush metallic bezel band around cockpit panes
    "Mat_NavRed": ("ff1e24", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavGreen": ("08ee84", 0.16, 0.12, 0.8, 3.0),
    "Mat_NavWhite": ("eef6ff", 0.16, 0.10, 0.8, 3.5),
}


class B787Part(AirframePart):
    centre = CENTRE
    palette = PAINTS


def empty(name, loc=None, parent=None):
    return group(name, CENTRE, loc, parent)
