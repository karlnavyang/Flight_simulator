"""Reusable BMesh geometry utilities for Kunming Changshui International Airport (ZPPP / KMG)."""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix


def ensure_collection(name, parent=None):
    if name in bpy.data.collections:
        col = bpy.data.collections[name]
    else:
        col = bpy.data.collections.new(name)
        if parent is None:
            bpy.context.scene.collection.children.link(col)
        else:
            parent.children.link(col)
    return col


def make_mesh_object(name, bm, mat_list, collection):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.03):
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    local_pts = [
        Vector((-hx, -hy, -hz)), Vector((+hx, -hy, -hz)),
        Vector((+hx, +hy, -hz)), Vector((-hx, +hy, -hz)),
        Vector((-hx, -hy, +hz)), Vector((+hx, -hy, +hz)),
        Vector((+hx, +hy, +hz)), Vector((-hx, +hy, +hz)),
    ]
    rz = Matrix.Rotation(rot_z, 3, "Z")
    c_vec = Vector((cx, cy, cz))
    verts = [bm.verts.new(c_vec + rz @ p) for p in local_pts]
    faces_idx = [
        (0, 3, 2, 1), (4, 5, 6, 7),
        (0, 1, 5, 4), (2, 3, 7, 6),
        (1, 2, 6, 5), (3, 0, 4, 7),
    ]
    uv_layer = bm.loops.layers.uv.verify()
    for fi in faces_idx:
        f = bm.faces.new([verts[i] for i in fi])
        f.material_index = mat_idx
        f.smooth = False
        for li, idx in enumerate(fi):
            lp = local_pts[idx]
            if fi in ((0, 3, 2, 1), (4, 5, 6, 7)):
                u, v = lp.x * uv_scale, lp.y * uv_scale
            elif fi in ((0, 1, 5, 4), (2, 3, 7, 6)):
                u, v = lp.x * uv_scale, (lp.z + hz) / max(0.01, sz)
            else:
                u, v = lp.y * uv_scale, (lp.z + hz) / max(0.01, sz)
            f.loops[li][uv_layer].uv = (u, v)
    return verts


def add_cylinder(bm, p0, p1, r0, r1=None, segs=12, mat_idx=0, cap_ends=True, smooth=True):
    if r1 is None:
        r1 = r0
    v0, v1 = Vector(p0), Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis / length
    ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    x_dir = z_dir.cross(ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0, ring1 = [], []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        d = x_dir * math.cos(ang) + y_dir * math.sin(ang)
        ring0.append(bm.verts.new(v0 + d * r0))
        ring1.append(bm.verts.new(v1 + d * r1))

    uv_layer = bm.loops.layers.uv.verify()
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([ring0[i], ring0[j], ring1[j], ring1[i]])
        f.material_index = mat_idx
        f.smooth = smooth
        u0, u1 = i / segs, (i + 1) / segs
        f.loops[0][uv_layer].uv = (u0, 0.0)
        f.loops[1][uv_layer].uv = (u1, 0.0)
        f.loops[2][uv_layer].uv = (u1, length * 0.05)
        f.loops[3][uv_layer].uv = (u0, length * 0.05)

    if cap_ends and segs >= 3:
        bm.faces.new(list(reversed(ring0))).material_index = mat_idx
        bm.faces.new(ring1).material_index = mat_idx


def add_sweeping_arch_ribbon(bm, pts_3d, width=5.0, depth=2.6, mat_idx=0, uv_scale=0.02):
    """Sweeps a sculptural rectangular-chamfered arch ribbon along a 3D centerline curve
    (used for Kunming Changshui's iconic 7 sweeping '七彩云南' structural steel roof ribbons)."""
    n = len(pts_3d)
    if n < 2:
        return
    uv_layer = bm.loops.layers.uv.verify()
    rings = []
    hw = width * 0.5
    hd = depth * 0.5
    up_ref = Vector((0.0, 0.0, 1.0))

    for i, pt in enumerate(pts_3d):
        p = Vector(pt)
        if i == 0:
            tang = (Vector(pts_3d[1]) - p).normalized()
        elif i == n - 1:
            tang = (p - Vector(pts_3d[n - 2])).normalized()
        else:
            tang = (Vector(pts_3d[i + 1]) - Vector(pts_3d[i - 1])).normalized()

        side = tang.cross(up_ref)
        if side.length < 1e-4:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        up = side.cross(tang).normalized()

        # 6-point beveled arch ribbon profile for sleek light-catching edges
        prof = [
            p - side * hw - up * hd,
            p + side * hw - up * hd,
            p + side * (hw * 1.06) + up * (hd * 0.25),
            p + side * (hw * 0.72) + up * hd,
            p - side * (hw * 0.72) + up * hd,
            p - side * (hw * 1.06) + up * (hd * 0.25),
        ]
        rings.append([bm.verts.new(v) for v in prof])

    m = len(rings[0])
    dist_acc = 0.0
    for i in range(n - 1):
        seg_l = (Vector(pts_3d[i + 1]) - Vector(pts_3d[i])).length
        u0 = dist_acc * uv_scale
        u1 = (dist_acc + seg_l) * uv_scale
        dist_acc += seg_l
        for k in range(m):
            kn = (k + 1) % m
            f = bm.faces.new([rings[i][k], rings[i + 1][k], rings[i + 1][kn], rings[i][kn]])
            f.material_index = mat_idx
            f.smooth = True
            f.loops[0][uv_layer].uv = (u0, k / m)
            f.loops[1][uv_layer].uv = (u1, k / m)
            f.loops[2][uv_layer].uv = (u1, (k + 1) / m)
            f.loops[3][uv_layer].uv = (u0, (k + 1) / m)

    bm.faces.new(list(reversed(rings[0]))).material_index = mat_idx
    bm.faces.new(rings[-1]).material_index = mat_idx


def add_sculpted_wing_shell(
    bm,
    sections,
    wall_inset=4.8,
    base_z=-1.0,
    mat_roof=0,
    mat_glass=1,
    mat_fascia=2,
    mat_conc=3,
    uv_scale=0.014,
    cap_start=True,
    cap_end=True,
    n_u=11,
):
    """Lofts a continuous curved golden-champagne airport terminal/pier roof shell with
    matching glass curtain walls, angled dark-bronze eave soffits, and concrete plinth."""
    uv_layer = bm.loops.layers.uv.verify()
    n_sec = len(sections)
    roof_grid = []
    wall_top_l, wall_bot_l = [], []
    wall_top_r, wall_bot_r = [], []

    for sec in sections:
        cx, cy = sec["cx"], sec["cy"]
        nx, ny = sec["nx"], sec["ny"]
        hw = sec["hw"]
        ez = sec["eave_z"]
        cz = sec["crest_z"]
        arch_pow = sec.get("arch_pow", 0.90)

        row = []
        for j in range(n_u):
            s = -1.0 + 2.0 * j / (n_u - 1)
            # Smooth sculptural arch cross-section with crisp upturned wingtip eaves
            dome = math.sqrt(max(0.0, 1.0 - (s * s) * 0.92))
            z = ez + (cz - ez) * (dome ** arch_pow)
            x = cx + nx * (s * hw)
            y = cy + ny * (s * hw)
            row.append(bm.verts.new((x, y, z)))
        roof_grid.append(row)

        whw = max(4.0, hw - wall_inset)
        wall_top_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, ez - 0.35)))
        wall_bot_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, base_z)))
        wall_top_r.append(bm.verts.new((cx + nx * whw, cy + ny * whw, ez - 0.35)))
        wall_bot_r.append(bm.verts.new((cx + nx * whw, cy + ny * whw, base_z)))

    for i in range(n_sec - 1):
        for j in range(n_u - 1):
            v00, v10 = roof_grid[i][j], roof_grid[i + 1][j]
            v11, v01 = roof_grid[i + 1][j + 1], roof_grid[i][j + 1]
            f = bm.faces.new([v00, v10, v11, v01])
            f.material_index = mat_roof
            f.smooth = True
            for lp, vv in zip(f.loops, (v00, v10, v11, v01)):
                lp[uv_layer].uv = (vv.co.x * uv_scale, vv.co.y * uv_scale)

        # Soffits
        bm.faces.new([wall_top_l[i], wall_top_l[i + 1], roof_grid[i + 1][0], roof_grid[i][0]]).material_index = mat_fascia
        bm.faces.new([roof_grid[i][-1], roof_grid[i + 1][-1], wall_top_r[i + 1], wall_top_r[i]]).material_index = mat_fascia

        # Glass curtain walls
        fl = bm.faces.new([wall_bot_l[i], wall_bot_l[i + 1], wall_top_l[i + 1], wall_top_l[i]])
        fl.material_index = mat_glass
        fl.smooth = False
        seg_len = (wall_bot_l[i + 1].co - wall_bot_l[i].co).length
        fl.loops[0][uv_layer].uv = (0.0, 0.0)
        fl.loops[1][uv_layer].uv = (seg_len * 0.04, 0.0)
        fl.loops[2][uv_layer].uv = (seg_len * 0.04, 1.0)
        fl.loops[3][uv_layer].uv = (0.0, 1.0)

        fr = bm.faces.new([wall_bot_r[i + 1], wall_bot_r[i], wall_top_r[i], wall_top_r[i + 1]])
        fr.material_index = mat_glass
        fr.smooth = False
        fr.loops[0][uv_layer].uv = (0.0, 0.0)
        fr.loops[1][uv_layer].uv = (seg_len * 0.04, 0.0)
        fr.loops[2][uv_layer].uv = (seg_len * 0.04, 1.0)
        fr.loops[3][uv_layer].uv = (0.0, 1.0)

    # End caps (gable glass + roof edge with proper architectural mullion UVs)
    def _cap(idx, reverse=False):
        verts = [wall_bot_l[idx], wall_top_l[idx]] + roof_grid[idx] + [wall_top_r[idx], wall_bot_r[idx]]
        if reverse:
            verts = list(reversed(verts))
        f = bm.faces.new(verts)
        f.material_index = mat_glass
        f.smooth = False
        sec = sections[idx]
        cx, cy = sec["cx"], sec["cy"]
        nx, ny = sec["nx"], sec["ny"]
        cz = max(10.0, sec["crest_z"])
        for lp in f.loops:
            v = lp.vert.co
            u = ((v.x - cx) * nx + (v.y - cy) * ny) * 0.035
            vv = max(0.0, min(1.0, (v.z - base_z) / (cz - base_z)))
            lp[uv_layer].uv = (u, vv)

    if cap_start:
        _cap(0, reverse=True)
    if cap_end:
        _cap(n_sec - 1, reverse=False)


def add_curved_road(bm, pts_xy, z_top, width=16.0, deck_thick=1.6, mat_asphalt=0, mat_conc=1, piers=True, pier_spacing=36.0):
    """Extrudes a smooth elevated viaduct deck with concrete parapet walls and support columns."""
    n = len(pts_xy)
    if n < 2:
        return
    uv_layer = bm.loops.layers.uv.verify()
    hw = width * 0.5
    parapet_h = 1.15
    parapet_w = 0.55

    left_top, right_top, left_bot, right_bot = [], [], [], []
    left_par_in, left_par_out, right_par_in, right_par_out = [], [], [], []

    for i, (x, y) in enumerate(pts_xy):
        if i == 0:
            dx, dy = pts_xy[1][0] - x, pts_xy[1][1] - y
        elif i == n - 1:
            dx, dy = x - pts_xy[n - 2][0], y - pts_xy[n - 2][1]
        else:
            dx, dy = pts_xy[i + 1][0] - pts_xy[i - 1][0], pts_xy[i + 1][1] - pts_xy[i - 1][1]
        L = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / L, dx / L

        left_top.append(bm.verts.new((x + nx * hw, y + ny * hw, z_top)))
        right_top.append(bm.verts.new((x - nx * hw, y - ny * hw, z_top)))
        left_bot.append(bm.verts.new((x + nx * (hw - 0.8), y + ny * (hw - 0.8), z_top - deck_thick)))
        right_bot.append(bm.verts.new((x - nx * (hw - 0.8), y - ny * (hw - 0.8), z_top - deck_thick)))

        left_par_out.append(bm.verts.new((x + nx * (hw + parapet_w), y + ny * (hw + parapet_w), z_top + parapet_h)))
        left_par_in.append(bm.verts.new((x + nx * hw, y + ny * hw, z_top + parapet_h)))
        right_par_out.append(bm.verts.new((x - nx * (hw + parapet_w), y - ny * (hw + parapet_w), z_top + parapet_h)))
        right_par_in.append(bm.verts.new((x - nx * hw, y - ny * hw, z_top + parapet_h)))

    dist_acc = 0.0
    next_pier = pier_spacing * 0.5
    for i in range(n - 1):
        seg_l = math.hypot(pts_xy[i + 1][0] - pts_xy[i][0], pts_xy[i + 1][1] - pts_xy[i][1])
        v0 = dist_acc * 0.04
        v1 = (dist_acc + seg_l) * 0.04

        f = bm.faces.new([right_top[i], left_top[i], left_top[i + 1], right_top[i + 1]])
        f.material_index = mat_asphalt
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)

        # Concrete deck sides & parapets
        bm.faces.new([left_top[i], left_bot[i], left_bot[i + 1], left_top[i + 1]]).material_index = mat_conc
        bm.faces.new([right_bot[i], right_top[i], right_top[i + 1], right_bot[i + 1]]).material_index = mat_conc
        bm.faces.new([left_top[i], left_par_in[i], left_par_in[i + 1], left_top[i + 1]]).material_index = mat_conc
        bm.faces.new([left_par_in[i], left_par_out[i], left_par_out[i + 1], left_par_in[i + 1]]).material_index = mat_conc
        bm.faces.new([left_par_out[i], left_top[i], left_top[i + 1], left_par_out[i + 1]]).material_index = mat_conc
        bm.faces.new([right_par_in[i], right_top[i], right_top[i + 1], right_par_in[i + 1]]).material_index = mat_conc
        bm.faces.new([right_par_out[i], right_par_in[i], right_par_in[i + 1], right_par_out[i + 1]]).material_index = mat_conc
        bm.faces.new([right_top[i], right_par_out[i], right_par_out[i + 1], right_top[i + 1]]).material_index = mat_conc

        dist_acc += seg_l
        if piers and z_top > 3.5 and dist_acc >= next_pier:
            mx = 0.5 * (pts_xy[i][0] + pts_xy[i + 1][0])
            my = 0.5 * (pts_xy[i][1] + pts_xy[i + 1][1])
            add_cylinder(bm, (mx, my, -1.0), (mx, my, z_top - deck_thick + 0.2), 1.35, 1.55, segs=8, mat_idx=mat_conc, cap_ends=False)
            next_pier += pier_spacing


def add_jetbridge(bm, root_xy, dir_xy, length=34.0, mat_body=0, mat_glass=1, mat_dark=2, mat_conc=3):
    """Builds a modern glass-sided articulated passenger boarding bridge with rotunda & wheel bogie."""
    rx, ry = root_xy
    dx, dy = dir_xy
    L = math.hypot(dx, dy) or 1.0
    dx, dy = dx / L, dy / L
    rot_z = math.atan2(dy, dx)

    # Fixed glass-link corridor + rotunda column
    rot_x = rx + dx * 7.5
    rot_y = ry + dy * 7.5
    add_box(bm, (rx + dx * 3.8, ry + dy * 3.8, 5.2), (8.2, 3.4, 3.2), mat_idx=mat_body, rot_z=rot_z)
    add_cylinder(bm, (rot_x, rot_y, -0.5), (rot_x, rot_y, 7.2), 2.1, 2.2, segs=10, mat_idx=mat_conc)

    # Articulated bridge tunnel (slightly angled ~14 deg for realism)
    ang2 = rot_z + 0.20
    dx2, dy2 = math.cos(ang2), math.sin(ang2)
    tun_len = max(16.0, length - 9.0)
    mid_x = rot_x + dx2 * (tun_len * 0.5)
    mid_y = rot_y + dy2 * (tun_len * 0.5)
    add_box(bm, (mid_x, mid_y, 5.1), (tun_len, 2.7, 2.8), mat_idx=mat_glass, rot_z=ang2)
    add_box(bm, (mid_x, mid_y, 6.55), (tun_len + 0.4, 2.9, 0.35), mat_idx=mat_body, rot_z=ang2)

    # Telescopic cab & dual wheel leg near aircraft nose
    cab_x = rot_x + dx2 * (tun_len - 1.5)
    cab_y = rot_y + dy2 * (tun_len - 1.5)
    add_box(bm, (cab_x, cab_y, 5.0), (4.0, 3.4, 3.1), mat_idx=mat_dark, rot_z=ang2)
    leg_x = rot_x + dx2 * (tun_len - 4.5)
    leg_y = rot_y + dy2 * (tun_len - 4.5)
    add_cylinder(bm, (leg_x, leg_y, -0.2), (leg_x, leg_y, 4.4), 0.45, 0.52, segs=6, mat_idx=mat_dark)
