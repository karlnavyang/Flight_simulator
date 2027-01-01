"""Reusable BMesh primitives & organic double-skin loft helpers for ZGSZ / SZX."""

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


def add_sculpted_shell_with_walls(bm, sections, wall_inset=5.0, base_z=-1.0, mat_roof=0, mat_glass=1, mat_fascia=2, mat_conc=3, uv_scale=0.016):
    """Builds a continuous smooth arched architectural shell (like Fuksas's Manta Ray T3 or
    a curved satellite arm) WITH matching inward-sloped glass curtain walls and concrete plinth
    directly following every loft section!

    Each section is a dict: {'cx': float, 'cy': float, 'nx': float, 'ny': float,
                             'hw': float, 'eave_z': float, 'crest_z': float}
    where (nx, ny) is the unit transverse direction perpendicular to the spine.
    """
    uv_layer = bm.loops.layers.uv.verify()
    n_sec = len(sections)
    n_u = 11  # transverse vertices across the dome (-1 .. +1)

    roof_grid = []
    wall_top_l, wall_bot_l = [], []
    wall_top_r, wall_bot_r = [], []

    for sec in sections:
        cx, cy = sec["cx"], sec["cy"]
        nx, ny = sec["nx"], sec["ny"]
        hw = sec["hw"]
        ez = sec["eave_z"]
        cz = sec["crest_z"]

        row = []
        for j in range(n_u):
            s = -1.0 + 2.0 * j / (n_u - 1)  # -1 (left eave) .. 0 (crest) .. +1 (right eave)
            # Smooth elliptical dome cross-section
            dome = math.sqrt(max(0.0, 1.0 - (s * s) * 0.94))
            z = ez + (cz - ez) * (dome ** 0.85)
            x = cx + nx * (s * hw)
            y = cy + ny * (s * hw)
            row.append(bm.verts.new((x, y, z)))
        roof_grid.append(row)

        whw = max(4.0, hw - wall_inset)
        wall_top_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, ez - 0.3)))
        wall_bot_l.append(bm.verts.new((cx - nx * whw, cy - ny * whw, base_z)))
        wall_top_r.append(bm.verts.new((cx + nx * whw, cy + ny * whw, ez - 0.3)))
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

        # Left & right eave soffit returns + continuous glass curtain walls
        bm.faces.new([wall_top_l[i], wall_top_l[i + 1], roof_grid[i + 1][0], roof_grid[i][0]]).material_index = mat_fascia
        bm.faces.new([roof_grid[i][-1], roof_grid[i + 1][-1], wall_top_r[i + 1], wall_top_r[i]]).material_index = mat_fascia

        fl = bm.faces.new([wall_bot_l[i], wall_bot_l[i + 1], wall_top_l[i + 1], wall_top_l[i]])
        fl.material_index = mat_glass
        fl.smooth = True
        for lp, vv in zip(fl.loops, (wall_bot_l[i], wall_bot_l[i + 1], wall_top_l[i + 1], wall_top_l[i])):
            lp[uv_layer].uv = ((vv.co.x + vv.co.y) * 0.03, vv.co.z * 0.05)

        fr = bm.faces.new([wall_top_r[i], wall_top_r[i + 1], wall_bot_r[i + 1], wall_bot_r[i]])
        fr.material_index = mat_glass
        fr.smooth = True
        for lp, vv in zip(fr.loops, (wall_top_r[i], wall_top_r[i + 1], wall_bot_r[i + 1], wall_bot_r[i])):
            lp[uv_layer].uv = ((vv.co.x + vv.co.y) * 0.03, vv.co.z * 0.05)

    # End caps (first & last section glazed gables)
    for idx_s, flip in ((0, False), (n_sec - 1, True)):
        poly_verts = [wall_bot_l[idx_s], wall_top_l[idx_s]] + roof_grid[idx_s] + [wall_top_r[idx_s], wall_bot_r[idx_s]]
        if flip:
            poly_verts = list(reversed(poly_verts))
        f = bm.faces.new(poly_verts)
        f.material_index = mat_glass


def add_jetbridge(bm, x, y, rot_z, length=32.0, mat_white=0, mat_glass=1, mat_dark=2):
    """Adds a sleek glazed passenger boarding bridge anchored at (x, y) pointing along rot_z (+X at rot_z=0)."""
    ca, sa = math.cos(rot_z), math.sin(rot_z)
    # Rotunda
    add_cylinder(bm, (x, y, 0.0), (x, y, 9.0), 3.1, 3.1, segs=8, mat_idx=mat_white)
    # Bridge tunnel
    mx, my = x + ca * (length * 0.52), y + sa * (length * 0.52)
    add_box(bm, (mx, my, 7.2), (length, 3.5, 3.3), mat_idx=mat_white, rot_z=rot_z)
    add_box(bm, (mx, my, 7.2), (length * 0.72, 3.7, 1.5), mat_idx=mat_glass, rot_z=rot_z)
    # Cab & wheel bogie column
    cx, cy = x + ca * (length + 2.2), y + sa * (length + 2.2)
    add_box(bm, (cx, cy, 6.4), (5.2, 4.5, 3.9), mat_idx=mat_dark, rot_z=rot_z)
    bx, by = x + ca * (length * 0.82), y + sa * (length * 0.82)
    add_cylinder(bm, (bx, by, 0.0), (bx, by, 5.4), 0.65, 0.55, segs=6, mat_idx=mat_dark)


def add_curved_road_ribbon(bm, center_pts, width, deck_thick=1.5, parapet_h=1.0, mat_road=0, mat_concrete=1, add_piers=True, pier_step=3):
    n = len(center_pts)
    if n < 2:
        return
    hw = width * 0.5
    uv_layer = bm.loops.layers.uv.verify()
    lt, rt, lb, rb, lp, rp = [], [], [], [], [], []
    s_accum = [0.0]

    for i, p in enumerate(center_pts):
        v = Vector(p)
        if i > 0:
            s_accum.append(s_accum[-1] + (v - Vector(center_pts[i - 1])).length)
        p_prev = Vector(center_pts[max(0, i - 1)])
        p_next = Vector(center_pts[min(n - 1, i + 1)])
        tang = p_next - p_prev
        tang.z = 0.0
        tang = tang.normalized() if tang.length > 1e-4 else Vector((1.0, 0.0, 0.0))
        right = Vector((tang.y, -tang.x, 0.0))

        lt.append(bm.verts.new(v - right * hw))
        rt.append(bm.verts.new(v + right * hw))
        lb.append(bm.verts.new(v - right * (hw - 0.6) + Vector((0, 0, -deck_thick))))
        rb.append(bm.verts.new(v + right * (hw - 0.6) + Vector((0, 0, -deck_thick))))
        lp.append(bm.verts.new(v - right * (hw + 0.25) + Vector((0, 0, parapet_h))))
        rp.append(bm.verts.new(v + right * (hw + 0.25) + Vector((0, 0, parapet_h))))

        if add_piers and 0 < i < n - 1 and (i % pier_step == 0) and v.z > 2.2:
            add_cylinder(bm, (v.x, v.y, -1.5), (v.x, v.y, v.z - deck_thick + 0.2), 1.0, 0.85, segs=8, mat_idx=mat_concrete)

    for i in range(n - 1):
        v0, v1 = s_accum[i] * 0.03, s_accum[i + 1] * 0.03
        f = bm.faces.new([lt[i], rt[i], rt[i + 1], lt[i + 1]])
        f.material_index = mat_road
        f.loops[0][uv_layer].uv = (0.0, v0)
        f.loops[1][uv_layer].uv = (1.0, v0)
        f.loops[2][uv_layer].uv = (1.0, v1)
        f.loops[3][uv_layer].uv = (0.0, v1)
        bm.faces.new([rb[i], lb[i], lb[i + 1], rb[i + 1]]).material_index = mat_concrete
        for a, b, c, d in (
            (lb[i], lt[i], lt[i + 1], lb[i + 1]),
            (lt[i], lp[i], lp[i + 1], lt[i + 1]),
            (rt[i], rb[i], rb[i + 1], rt[i + 1]),
            (rp[i], rt[i], rt[i + 1], rp[i + 1]),
        ):
            bm.faces.new([a, b, c, d]).material_index = mat_concrete
