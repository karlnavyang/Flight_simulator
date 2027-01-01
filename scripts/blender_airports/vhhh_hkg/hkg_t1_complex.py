"""Build Norman Foster's iconic Y-shaped Terminal 1 (T1), the 200m Sky Bridge (天际走廊),
and the North Satellite Concourse (NSC) for Hong Kong International Airport (VHHH / HKG).
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    cal,
    add_box,
    add_cylinder,
    add_oriented_vault_concourse,
    make_mesh_object,
)


def _add_t1_tapered_neck(bm, m_idx):
    """Build the iconic triangular vaulted transition hall connecting T1 East Hall (X=1275, Y=-366..+22)
    smoothly into T1 Central Concourse (X=1162, Y=-203..-141) with razor-clean longitudinal Foster vaults."""
    uv_layer = bm.loops.layers.uv.verify()
    mat_roof = m_idx["HKG_T1VaultRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_conc = m_idx["HKG_Concrete"]

    x0, x1 = 1162.0, 1278.0
    y_center = -172.0
    half_narrow = 31.0
    half_wide = 194.5
    vault_pitch = (half_wide * 2.0) / 11.0
    y_min_all = y_center - half_wide

    def x_west_at_y(y_img):
        dy = abs(y_img - y_center)
        if dy <= half_narrow:
            return x0
        frac = min(1.0, (dy - half_narrow) / (half_wide - half_narrow))
        return x0 + (x1 - x0) * frac

    # Build 11 exact longitudinal bays (each 8 smooth arch segments) clipped cleanly to x_west_at_y(y)!
    n_bays = 11
    seg_per_bay = 8
    n_y = n_bays * seg_per_bay
    ys = [y_min_all + (half_wide * 2.0) * (iy / n_y) for iy in range(n_y + 1)]
    n_x = 6

    roof_grid = []
    soff_grid = []
    for ix in range(n_x + 1):
        u = ix / n_x
        r_row, sf_row = [], []
        for iy, y_img in enumerate(ys):
            xw = x_west_at_y(y_img)
            x_img = xw + (x1 - xw) * u
            ux = max(0.0, min(1.0, (x_img - x0) / (x1 - x0)))
            eave = 20.5 + (25.0 - 20.5) * ux
            crown = 26.8 + (34.2 - 26.8) * ux
            frac_b = (iy % seg_per_bay) / seg_per_bay
            arch = math.sin(frac_b * math.pi)
            rz = eave + (crown - eave) * (arch ** 0.72)
            cx, cy = cal(x_img, y_img)
            r_row.append(bm.verts.new((cx, cy, rz)))
            sf_row.append(bm.verts.new((cx, cy, rz - 1.5)))
        roof_grid.append(r_row)
        soff_grid.append(sf_row)

    for ix in range(n_x):
        for iy in range(n_y):
            sub = iy % seg_per_bay
            is_sky = (sub == 0 or sub == seg_per_bay - 1) and 1 < iy < n_y - 2
            f = bm.faces.new([roof_grid[ix][iy], roof_grid[ix + 1][iy], roof_grid[ix + 1][iy + 1], roof_grid[ix][iy + 1]])
            f.material_index = mat_sky if is_sky else mat_roof
            f.smooth = True
            f.loops[0][uv_layer].uv = (ix * 0.35, iy * 0.14)
            f.loops[1][uv_layer].uv = ((ix + 1) * 0.35, iy * 0.14)
            f.loops[2][uv_layer].uv = ((ix + 1) * 0.35, (iy + 1) * 0.14)
            f.loops[3][uv_layer].uv = (ix * 0.35, (iy + 1) * 0.14)

            fs = bm.faces.new([soff_grid[ix][iy + 1], soff_grid[ix + 1][iy + 1], soff_grid[ix + 1][iy], soff_grid[ix][iy]])
            fs.material_index = mat_fascia
            fs.smooth = True

    # Diagonal West/NW/SW fascia edge + sloped glazed curtain wall + concrete plinth along u=0!
    wt, wb, pl = [], [], []
    for iy, y_img in enumerate(ys):
        xw = x_west_at_y(y_img)
        ux = max(0.0, min(1.0, (xw - x0) / (x1 - x0)))
        eave = 20.5 + (25.0 - 20.5) * ux
        # Pull glass slightly inward (east) by 4m so cantilevered eave overhangs crisply
        cx, cy = cal(min(x1 - 2.0, xw + 4.0), y_img)
        wt.append(bm.verts.new((cx, cy, eave - 0.5)))
        wb.append(bm.verts.new((cx, cy, 1.2)))
        pl.append(bm.verts.new((cx, cy, -1.5)))

    for iy in range(n_y):
        # Diagonal roof fascia edge
        ff = bm.faces.new([soff_grid[0][iy], roof_grid[0][iy], roof_grid[0][iy + 1], soff_grid[0][iy + 1]])
        ff.material_index = mat_fascia
        # Glazed curtain wall + lunette up to soffit along diagonal NW/SW faces (skip middle central concourse opening)
        y_mid = 0.5 * (ys[iy] + ys[iy + 1])
        if abs(y_mid - y_center) > half_narrow - 1.5:
            fg = bm.faces.new([wb[iy + 1], wb[iy], wt[iy], wt[iy + 1]])
            fg.material_index = mat_glass
            fg.loops[0][uv_layer].uv = ((iy + 1) * 0.2, 0.0)
            fg.loops[1][uv_layer].uv = (iy * 0.2, 0.0)
            fg.loops[2][uv_layer].uv = (iy * 0.2, 1.0)
            fg.loops[3][uv_layer].uv = ((iy + 1) * 0.2, 1.0)
            fl = bm.faces.new([wt[iy + 1], wt[iy], soff_grid[0][iy], soff_grid[0][iy + 1]])
            fl.material_index = mat_glass
            bm.faces.new([pl[iy + 1], pl[iy], wb[iy], wb[iy + 1]]).material_index = mat_conc


def _add_t1_west_y_hub(bm, m_idx):
    """Sculpted triangular West Hall Y-Junction atrium seamlessly joining Central Concourse
    with the Northwest & Southwest Y-wings."""
    cx, cy = cal(506.0, -172.0)
    # Multi-tier curved skylight hub roof & glazed west apex facade
    add_box(bm, (cx + 12, cy, 10.5), (92, 92, 21.0), mat_idx=m_idx["HKG_CurtainGlass"], uv_scale=0.03)
    add_box(bm, (cx + 12, cy, 0.0), (96, 96, 3.0), mat_idx=m_idx["HKG_Concrete"])
    # Crowned silver vault cap
    add_box(bm, (cx + 12, cy, 22.8), (104, 104, 3.8), mat_idx=m_idx["HKG_T1VaultRoof"], uv_scale=0.025)
    add_box(bm, (cx + 12, cy, 25.0), (88, 22, 2.2), mat_idx=m_idx["HKG_SkylightGlass"])
    # West glass observation prow pointing toward Midfield & ATC Tower
    px, py = cal(455.0, -172.0)
    add_cylinder(bm, (px, py, -1.5), (px, py, 21.5), 30.0, 28.0, segs=6, mat_idx=m_idx["HKG_CurtainGlass"], smooth=False)
    add_cylinder(bm, (px, py, 21.5), (px, py, 25.5), 34.0, 26.0, segs=6, mat_idx=m_idx["HKG_T1VaultRoof"], smooth=False)


def _add_sky_bridge_and_nsc(bm, m_idx):
    """Build HKIA's iconic 200m clear-span Airside Sky Bridge (天际走廊) at 28.5m A380 clearance
    + the North Satellite Concourse (NSC)."""
    mat_skybridge = m_idx["HKG_SkyBridgeGlass"]
    mat_roof = m_idx["HKG_T1VaultRoof"]
    mat_truss = m_idx["HKG_SteelTruss"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_conc = m_idx["HKG_Concrete"]
    mat_nsc = m_idx["HKG_NSCRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]

    # 1. North Satellite Concourse (NSC) — sleek two-level concourse north of T1 Central
    add_oriented_vault_concourse(
        bm,
        cal(956.0, 134.0),
        cal(956.0, 276.0),
        width=68.0,
        eave_h=17.5,
        crown_h=22.8,
        mat_roof=mat_nsc,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=False,
        rib_step=28.0,
        n_vaults=2,
        eave_overhang=4.5,
    )

    # 2. Sky Bridge Escalator / Lift Towers (South end at T1 Central, North end beside NSC)
    p_south = cal(1054.0, -134.0)
    p_north = cal(1054.0, 118.0)
    for tx, ty in (p_south, p_north):
        add_box(bm, (tx, ty, 19.0), (26.0, 28.0, 38.0), mat_idx=mat_glass, uv_scale=0.04)
        add_box(bm, (tx, ty, 0.0), (28.0, 30.0, 3.2), mat_idx=mat_conc)
        add_box(bm, (tx, ty, 38.8), (30.0, 32.0, 2.6), mat_idx=mat_roof)
        # Exposed white steel structural exoskeleton columns on tower corners
        for ox in (-13.5, 13.5):
            for oy in (-14.5, 14.5):
                add_cylinder(bm, (tx + ox, ty + oy, -1.5), (tx + ox, ty + oy, 39.5), 1.1, 1.0, segs=8, mat_idx=mat_fascia)

    # 3. Elevated 200m Clear-Span Sky Bridge Tube (Z = 28.5m .. 37.8m -> full A380 tail clearance!)
    v_s = Vector((p_south[0], p_south[1], 0.0))
    v_n = Vector((p_north[0], p_north[1], 0.0))
    span_vec = v_n - v_s
    span_len = span_vec.length
    mid = (v_s + v_n) * 0.5
    ang = math.atan2(span_vec.y, span_vec.x) - math.pi * 0.5  # local Y along bridge

    # Main glazed panoramic steel-truss tube
    add_box(bm, (mid.x, mid.y, 33.0), (19.5, span_len, 8.6), mat_idx=mat_skybridge, rot_z=ang, uv_scale=0.06)
    # White steel aerodynamic bottom soffit & curved top roof cap
    add_box(bm, (mid.x, mid.y, 28.3), (20.8, span_len + 2.0, 1.2), mat_idx=mat_fascia, rot_z=ang)
    add_box(bm, (mid.x, mid.y, 37.8), (21.6, span_len + 4.0, 1.4), mat_idx=mat_roof, rot_z=ang)
    add_box(bm, (mid.x, mid.y, 38.7), (9.5, span_len - 10.0, 0.7), mat_idx=mat_sky, rot_z=ang)

    # Iconic exterior structural white steel truss portal frames every 22m along the 200m span
    tang = span_vec / span_len
    right = Vector((tang.y, -tang.x, 0.0))
    n_ribs = 11
    for i in range(n_ribs + 1):
        c = v_s + tang * (span_len * i / n_ribs)
        p_bl = c - right * 10.4 + Vector((0, 0, 28.4))
        p_br = c + right * 10.4 + Vector((0, 0, 28.4))
        p_tl = c - right * 10.4 + Vector((0, 0, 38.2))
        p_tr = c + right * 10.4 + Vector((0, 0, 38.2))
        add_cylinder(bm, p_bl, p_tl, 0.55, 0.55, segs=6, mat_idx=mat_truss)
        add_cylinder(bm, p_br, p_tr, 0.55, 0.55, segs=6, mat_idx=mat_truss)
        add_cylinder(bm, p_tl, p_tr, 0.55, 0.55, segs=6, mat_idx=mat_fascia)
        add_cylinder(bm, p_bl, p_br, 0.55, 0.55, segs=6, mat_idx=mat_truss)

    # 4. Angled L-connector linking Sky Bridge North Tower into NSC East side
    p_nsc_in = cal(988.0, 152.0)
    v_c0 = Vector((p_north[0], p_north[1], 0.0))
    v_c1 = Vector((p_nsc_in[0], p_nsc_in[1], 0.0))
    c_mid = (v_c0 + v_c1) * 0.5
    c_d = v_c1 - v_c0
    c_ang = math.atan2(c_d.y, c_d.x)
    add_box(bm, (c_mid.x, c_mid.y, 13.5), (c_d.length + 12.0, 16.0, 15.0), mat_idx=mat_glass, rot_z=c_ang, uv_scale=0.04)
    add_box(bm, (c_mid.x, c_mid.y, 21.6), (c_d.length + 14.0, 18.0, 1.8), mat_idx=mat_roof, rot_z=c_ang)


def build_hkg_t1_complex(mats, m_idx, collection):
    """Build complete Terminal 1 (East Hall, N/S East Piers, Tapered Neck, Central Concourse,
    West Y-Hub, NW & SW Y-Wings), Sky Bridge & North Satellite Concourse as one clean merged mesh."""
    bm = bmesh.new()
    mat_roof = m_idx["HKG_T1VaultRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_conc = m_idx["HKG_Concrete"]

    # 1. T1 East Hall (Check-In Hall) — 11 parallel Norman Foster silver-grey barrel vaults!
    add_oriented_vault_concourse(
        bm,
        cal(1272.0, -172.0),
        cal(1492.0, -172.0),
        width=372.0,
        eave_h=25.0,
        crown_h=34.2,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=False,
        rib_step=0.0,
        n_vaults=11,
        eave_overhang=8.5,
    )

    # Iconic sweeping aerodynamic check-in departure canopy along T1 East Landside curbside (X=1495..1516)
    cx_e, cy_e = cal(1504.0, -172.0)
    add_box(bm, (cx_e, cy_e, 14.5), (22.0, 352.0, 1.8), mat_idx=mat_fascia)
    for ky in range(-330, 10, 38):
        px, py = cal(1508.0, float(ky))
        add_cylinder(bm, (px, py, 0.0), (px, py, 14.2), 0.75, 0.65, segs=8, mat_idx=mat_fascia)

    # 2. T1 East-North Pier (Gates 1-4) & East-South Pier (Gates 5-12)
    add_oriented_vault_concourse(
        bm,
        cal(1300.0, 6.0),
        cal(1300.0, 186.0),
        width=50.0,
        eave_h=20.0,
        crown_h=25.8,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=True,
        rib_step=28.0,
        n_vaults=1,
    )
    add_oriented_vault_concourse(
        bm,
        cal(1300.0, -350.0),
        cal(1300.0, -526.0),
        width=50.0,
        eave_h=20.0,
        crown_h=25.8,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=True,
        rib_step=28.0,
        n_vaults=1,
    )

    # 3. East-to-Central Tapered Vaulted Transition Hall
    _add_t1_tapered_neck(bm, m_idx)

    # 4. T1 Central Concourse Spine (615m long!)
    add_oriented_vault_concourse(
        bm,
        cal(548.0, -172.0),
        cal(1172.0, -172.0),
        width=58.0,
        eave_h=20.5,
        crown_h=26.8,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=False,
        rib_step=32.0,
        n_vaults=2,
        eave_overhang=5.5,
    )

    # 5. West Hall Y-Junction Atrium + Northwest & Southwest Y-Wings!
    _add_t1_west_y_hub(bm, m_idx)

    add_oriented_vault_concourse(
        bm,
        cal(500.0, -148.0),
        cal(166.0, 194.0),
        width=48.0,
        eave_h=19.8,
        crown_h=25.8,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=True,
        rib_step=30.0,
        n_vaults=1,
    )
    add_oriented_vault_concourse(
        bm,
        cal(500.0, -196.0),
        cal(176.0, -522.0),
        width=48.0,
        eave_h=19.8,
        crown_h=25.8,
        mat_roof=mat_roof,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=True,
        rib_step=30.0,
        n_vaults=1,
    )

    # 6. Iconic 200m Sky Bridge (天际走廊) + North Satellite Concourse (NSC)
    _add_sky_bridge_and_nsc(bm, m_idx)

    return make_mesh_object("HKG_T1_Complex", bm, mats, collection)
