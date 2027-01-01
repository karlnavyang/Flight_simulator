"""Build Chengdu Tianfu International Airport's iconic mirror-symmetric Twin Golden Sunbird Terminals
(T1 West & T2 East) + the elevated 'Hand-in-Hand' Inter-Terminal APM Glazed Connector Bridge.

Calibrated 1:1 to Z=16 Esri satellite imagery (Anchor 30.3085N, 104.4430E; +Y = 22.07 deg NNE; X_sym = -336.0m).
"""

import bmesh
from geometry_utils import (
    eval_catmull_rom,
    add_box,
    add_cylinder,
    add_swept_sunbird_wing,
    make_mesh_object,
)

X_SYM = -336.0


def get_sunbird_spine_ctrl(side):
    """Return smooth control points (x, y, width, eave_h, crown_h) for the continuous
    South Wing -> Main Check-in Hall Belly -> North Wing Sunbird silhouette.
    side = +1 for T2 (East Sunbird), side = -1 for T1 (West Sunbird).
    """
    raw = [
        (218.0, -95.0,  58.0, 18.5, 24.5),   # South Wingtip (sculpted trapezoidal tail)
        (208.0,  45.0,  50.0, 19.0, 25.5),   # South Wing mid
        (206.0, 195.0,  56.0, 20.5, 28.0),   # South Neck (APM Bridge junction)
        (220.0, 345.0,  96.0, 23.0, 34.5),   # South Shoulder flare
        (238.0, 520.0, 158.0, 26.5, 42.5),   # Grand Check-In Hall Belly (widest & tallest!)
        (252.0, 680.0, 146.0, 25.5, 40.5),   # North-Central Check-In Hall
        (288.0, 825.0,  98.0, 22.5, 33.0),   # North Shoulder curve
        (362.0, 965.0,  62.0, 19.5, 26.5),   # North Curved Wing mid
        (482.0, 1112.0, 58.0, 18.5, 24.5),   # North Wingtip
    ]
    return [(X_SYM + side * dx, y, w, eh, ch) for (dx, y, w, eh, ch) in raw]


def get_sunbird_outer_wing_ctrl(side):
    """Return smooth control points for the sweeping Outer Middle Wing (East wing on T2, West wing on T1)."""
    raw = [
        (268.0, 545.0, 124.0, 23.5, 34.5),   # Seamless blend inside Main Belly
        (365.0, 515.0,  96.0, 21.5, 30.0),   # Flared junction shoulder
        (478.0, 486.0,  66.0, 19.5, 26.0),   # Sweeping outer concourse curve
        (588.0, 470.0,  54.0, 18.8, 25.0),   # Outer concourse neck
        (676.0, 466.0,  62.0, 18.5, 24.8),   # Sculpted trapezoidal outer wingtip
    ]
    return [(X_SYM + side * dx, y, w, eh, ch) for (dx, y, w, eh, ch) in raw]


def _add_single_sunbird_terminal(bm, side, m_idx):
    mat_roof = m_idx["TFU_SunbirdRoof"]
    mat_sky = m_idx["TFU_SkylightGlass"]
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_fascia = m_idx["TFU_WhiteFascia"]
    mat_soffit = m_idx["TFU_RoofSoffit"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_gold = m_idx["TFU_WarmGold"]

    # 1. Continuous S-Curved Sunbird Spine (South Wing -> Grand Check-in Hall -> North Wing)
    spine_pts = eval_catmull_rom(get_sunbird_spine_ctrl(side), 36)
    add_swept_sunbird_wing(
        bm,
        spine_pts,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_soffit=mat_soffit,
        mat_concrete=mat_conc,
        eave_overhang=8.5,
        skylight_frac=0.14,
        cap_start=True,
        cap_end=True,
        rib_every=3,
    )

    # 2. Sweeping Outer Middle Wing (East / West Feather)
    outer_pts = eval_catmull_rom(get_sunbird_outer_wing_ctrl(side), 20)
    add_swept_sunbird_wing(
        bm,
        outer_pts,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_soffit=mat_soffit,
        mat_concrete=mat_conc,
        eave_overhang=7.0,
        skylight_frac=0.15,
        cap_start=False,
        cap_end=True,
        rib_every=3,
    )

    # 3. Grand Sculpted Overhanging Landside Departure Canopy facing GTC (with Sunbird gold accent rib!)
    cx_can = X_SYM + side * 142.0
    add_box(bm, (cx_can, 590.0, 15.8), (34.0, 290.0, 1.8), mat_idx=mat_fascia)
    add_box(bm, (cx_can - side * 16.5, 590.0, 16.2), (1.8, 286.0, 1.2), mat_idx=mat_gold)
    for ky in range(470, 720, 40):
        px = X_SYM + side * 130.0
        add_cylinder(bm, (px, float(ky), 0.0), (px, float(ky), 15.6), 0.85, 0.70, segs=8, mat_idx=mat_fascia)

    # 4. Sculpted Golden Sunbird Crest Accents along the Grand Hall Skylight Edge
    for idx_s in range(13, 25):
        x0, y0, _, _, ch0 = spine_pts[idx_s]
        x1, y1, _, _, ch1 = spine_pts[idx_s + 1]
        add_cylinder(bm, (x0, y0, ch0 + 0.35), (x1, y1, ch1 + 0.35), 0.65, 0.65, segs=6, mat_idx=mat_gold, cap_ends=False)


def _add_hand_in_hand_apm_bridge(bm, m_idx):
    """Build ZUTF's iconic elevated 'Hand-in-Hand' Inter-Terminal APM & Pedestrian Glazed Bridge
    connecting T1 South Neck (X=-535) directly across to T2 South Neck (X=-137) at Y=+215."""
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_roof = m_idx["TFU_SunbirdRoof"]
    mat_sky = m_idx["TFU_SkylightGlass"]
    mat_fascia = m_idx["TFU_WhiteFascia"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_gold = m_idx["TFU_WarmGold"]

    span_len = 368.0
    # Elevated glazed passenger/APM tube (Z = 10.5m..19.5m, with clear vehicular/service clearance beneath)
    add_box(bm, (X_SYM, 215.0, 15.0), (span_len, 24.0, 8.6), mat_idx=mat_glass, uv_scale=0.05)
    add_box(bm, (X_SYM, 215.0, 10.2), (span_len, 25.4, 1.4), mat_idx=mat_conc)
    add_box(bm, (X_SYM, 215.0, 19.8), (span_len + 6.0, 27.0, 1.6), mat_idx=mat_roof)
    add_box(bm, (X_SYM, 215.0, 20.8), (span_len - 18.0, 10.0, 0.8), mat_idx=mat_sky)
    add_box(bm, (X_SYM, 215.0 + 13.6, 19.8), (span_len, 0.8, 1.2), mat_idx=mat_gold)
    add_box(bm, (X_SYM, 215.0 - 13.6, 19.8), (span_len, 0.8, 1.2), mat_idx=mat_gold)
    # Sculpted concrete V-piers supporting the bridge
    for px in range(int(X_SYM - 135), int(X_SYM + 140), 45):
        for py in (206.0, 224.0):
            add_cylinder(bm, (float(px), py, -1.5), (float(px), py, 10.0), 1.1, 0.95, segs=8, mat_idx=mat_conc)


def build_tfu_sunbird_terminals(mats, m_idx, collection):
    """Build both mirror-symmetric Sunbird Terminals (T1 & T2) + Hand-in-Hand APM Bridge."""
    bm = bmesh.new()
    _add_single_sunbird_terminal(bm, side=-1.0, m_idx=m_idx)  # Terminal 1 (West Sunbird)
    _add_single_sunbird_terminal(bm, side=+1.0, m_idx=m_idx)  # Terminal 2 (East Sunbird)
    _add_hand_in_hand_apm_bridge(bm, m_idx)
    return make_mesh_object("ZUTF_Sunbird_Terminals", bm, mats, collection)
