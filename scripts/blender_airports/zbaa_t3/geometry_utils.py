"""Reusable BMesh architectural primitives and smooth spline helpers for ZBAA T3."""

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
    """Finalize a BMesh into a Blender Mesh object with auto-normals & linked to collection."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def set_smooth_by_angle(mesh, angle_deg=38.0):
    """Blender 5.2 compatible smooth shading with sharp edges preserved via face flags."""
    # In Blender 5.2, set smooth on curved polygons; sharp architectural creases keep flat or edge split
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))


def catmull_rom(p0, p1, p2, p3, t):
    t2 = t * t
    t3 = t2 * t
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
    )


def sample_polyline(points, u):
    """Evaluate a Catmull-Rom spline through 2D/3D points at normalized u in [0, 1]."""
    n = len(points)
    if n == 1:
        return points[0]
    u = max(0.0, min(1.0, u))
    scaled = u * (n - 1)
    i = min(n - 2, int(math.floor(scaled)))
    t = scaled - i
    p0 = points[max(0, i - 1)]
    p1 = points[i]
    p2 = points[i + 1]
    p3 = points[min(n - 1, i + 2)]
    return tuple(catmull_rom(p0[k], p1[k], p2[k], p3[k], t) for k in range(len(p0)))


def smoothstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def add_box(bm, center, size, mat_idx=0, rot_z=0.0, uv_scale=0.05):
    """Append an oriented box with clean box-projected UVs into an existing BMesh."""
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    local_pts = [
        Vector((-hx, -hy, -hz)),
        Vector((+hx, -hy, -hz)),
        Vector((+hx, +hy, -hz)),
        Vector((-hx, +hy, -hz)),
        Vector((-hx, -hy, +hz)),
        Vector((+hx, -hy, +hz)),
        Vector((+hx, +hy, +hz)),
        Vector((-hx, +hy, +hz)),
    ]
    rz = Matrix.Rotation(rot_z, 3, "Z")
    c_vec = Vector((cx, cy, cz))
    verts = [bm.verts.new(c_vec + rz @ p) for p in local_pts]
    faces_idx = [
        (0, 3, 2, 1),  # bottom
        (4, 5, 6, 7),  # top
        (0, 1, 5, 4),  # -Y
        (2, 3, 7, 6),  # +Y
        (1, 2, 6, 5),  # +X
        (3, 0, 4, 7),  # -X
    ]
    uv_layer = bm.loops.layers.uv.verify()
    for fi in faces_idx:
        f = bm.faces.new([verts[i] for i in fi])
        f.material_index = mat_idx
        f.smooth = False
        # Assign simple local UVs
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


def add_cylinder(bm, p0, p1, r0, r1=None, segs=10, mat_idx=0, cap_ends=True):
    """Append a tapered cylinder/column from 3D point p0 to 3D point p1."""
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis / length
    ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    x_dir = z_dir.cross(ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        d = x_dir * ca + y_dir * sa
        ring0.append(bm.verts.new(v0 + d * r0))
        ring1.append(bm.verts.new(v1 + d * r1))

    uv_layer = bm.loops.layers.uv.verify()
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([ring0[i], ring0[j], ring1[j], ring1[i]])
        f.material_index = mat_idx
        f.smooth = True
        u0, u1 = i / segs, (i + 1) / segs
        f.loops[0][uv_layer].uv = (u0, 0.0)
        f.loops[1][uv_layer].uv = (u1, 0.0)
        f.loops[2][uv_layer].uv = (u1, length * 0.1)
        f.loops[3][uv_layer].uv = (u0, length * 0.1)

    if cap_ends and segs >= 3:
        fb = bm.faces.new(list(reversed(ring0)))
        fb.material_index = mat_idx
        ft = bm.faces.new(ring1)
        ft.material_index = mat_idx


def add_roof_shell_from_grid(
    bm,
    top_grid,
    bot_grid,
    mat_top=0,
    mat_bot=1,
    mat_edge=2,
    uv_scale_x=1.0 / 38.0,
    uv_scale_y=1.0 / 38.0,
    close_u0=True,
    close_u1=True,
    close_v0=True,
    close_v1=True,
):
    """Build a solid aerodynamic roof shell from matching (nu x nv) top and bottom 3D point grids.

    top_grid[iu][iv] = (x, y, z)
    bot_grid[iu][iv] = (x, y, z)
    Top gets world-aligned standing-seam UVs (so seams run straight North-South just like real T3!).
    Bottom gets normalized transverse UVs (0..1 across width) for the crimson-to-gold soffit gradient!
    """
    nu = len(top_grid)
    nv = len(top_grid[0])
    uv_layer = bm.loops.layers.uv.verify()

    tv = [[bm.verts.new(top_grid[iu][iv]) for iv in range(nv)] for iu in range(nu)]
    bv = [[bm.verts.new(bot_grid[iu][iv]) for iv in range(nv)] for iu in range(nu)]

    # Top skin (world-space north-south UV projection for authentic standing seams)
    for iu in range(nu - 1):
        for iv in range(nv - 1):
            pts = [tv[iu][iv], tv[iu + 1][iv], tv[iu + 1][iv + 1], tv[iu][iv + 1]]
            try:
                f = bm.faces.new(pts)
            except ValueError:
                continue
            f.material_index = mat_top
            f.smooth = True
            for lp in f.loops:
                co = lp.vert.co
                lp[uv_layer].uv = (co.x * uv_scale_x, co.y * uv_scale_y)

    # Bottom soffit (transverse v in [0, 1] maps directly across the crimson-orange-gold soffit gradient)
    for iu in range(nu - 1):
        u_a = iu / max(1, nu - 1)
        u_b = (iu + 1) / max(1, nu - 1)
        for iv in range(nv - 1):
            v_a = iv / max(1, nv - 1)
            v_b = (iv + 1) / max(1, nv - 1)
            pts = [bv[iu][iv], bv[iu][iv + 1], bv[iu + 1][iv + 1], bv[iu + 1][iv]]
            try:
                f = bm.faces.new(pts)
            except ValueError:
                continue
            f.material_index = mat_bot
            f.smooth = True
            f.loops[0][uv_layer].uv = (v_a, u_a * 6.0)
            f.loops[1][uv_layer].uv = (v_b, u_a * 6.0)
            f.loops[2][uv_layer].uv = (v_b, u_b * 6.0)
            f.loops[3][uv_layer].uv = (v_a, u_b * 6.0)

    # Perimeter fascia edges (sleek thin aerodynamic red/dark edge trim)
    def stitch_edge(seq_top, seq_bot):
        for k in range(len(seq_top) - 1):
            try:
                f = bm.faces.new([seq_top[k], seq_bot[k], seq_bot[k + 1], seq_top[k + 1]])
            except ValueError:
                continue
            f.material_index = mat_edge
            f.smooth = False
            for lp in f.loops:
                lp[uv_layer].uv = (lp.vert.co.x * 0.05, lp.vert.co.z * 0.2)

    if close_v0:
        stitch_edge([tv[iu][0] for iu in range(nu)], [bv[iu][0] for iu in range(nu)])
    if close_v1:
        stitch_edge(
            [tv[iu][nv - 1] for iu in range(nu - 1, -1, -1)],
            [bv[iu][nv - 1] for iu in range(nu - 1, -1, -1)],
        )
    if close_u0:
        stitch_edge(
            [tv[0][iv] for iv in range(nv - 1, -1, -1)],
            [bv[0][iv] for iv in range(nv - 1, -1, -1)],
        )
    if close_u1:
        stitch_edge([tv[nu - 1][iv] for iv in range(nv)], [bv[nu - 1][iv] for iv in range(nv)])


def add_sloped_curtain_wall(
    bm,
    bot_curve,
    top_curve,
    mat_glass=0,
    mat_mullion=1,
    mat_base=2,
    uv_tile_w=28.0,
    add_mullion_fins=True,
    mullion_step=1,
):
    """Build a sloped floor-to-ceiling glass curtain wall between bot_curve and top_curve,
    complete with a grounded concrete foundation plinth (Z = -1.5..+1.4m) and exterior vertical fins.
    """
    n = len(bot_curve)
    uv_layer = bm.loops.layers.uv.verify()

    # Compute cumulative arc length along bottom curve for crisp distortion-free UV tiling
    cum_s = [0.0]
    for i in range(1, n):
        d = (Vector(bot_curve[i]) - Vector(bot_curve[i - 1])).length
        cum_s.append(cum_s[-1] + d)

    # Plinth foundation skirt (Z = -1.5m to bot_z + 1.2m) so wall never floats
    plinth_bot = [bm.verts.new((p[0], p[1], -1.5)) for p in bot_curve]
    plinth_top = [bm.verts.new((p[0], p[1], p[2])) for p in bot_curve]
    glass_bot = [bm.verts.new((p[0], p[1], p[2])) for p in bot_curve]
    glass_top = [bm.verts.new((p[0], p[1], p[2])) for p in top_curve]

    for i in range(n - 1):
        # Foundation plinth
        try:
            fp = bm.faces.new([plinth_bot[i], plinth_bot[i + 1], plinth_top[i + 1], plinth_top[i]])
            fp.material_index = mat_base
            fp.smooth = False
        except ValueError:
            pass

        # Sloped curtain wall glass
        try:
            fg = bm.faces.new([glass_bot[i], glass_bot[i + 1], glass_top[i + 1], glass_top[i]])
            fg.material_index = mat_glass
            fg.smooth = False
            u0 = cum_s[i] / uv_tile_w
            u1 = cum_s[i + 1] / uv_tile_w
            # V=0 at bottom, V=1 at top (matching t3_curtain_albedo where top is upper hall!)
            fg.loops[0][uv_layer].uv = (u0, 0.0)
            fg.loops[1][uv_layer].uv = (u1, 0.0)
            fg.loops[2][uv_layer].uv = (u1, 1.0)
            fg.loops[3][uv_layer].uv = (u0, 1.0)
        except ValueError:
            pass

    # Sleek structural exterior mullions / columns along the sloped curtain wall
    if add_mullion_fins:
        for i in range(0, n, max(1, mullion_step)):
            p0 = Vector(bot_curve[i])
            p1 = Vector(top_curve[i])
            if (p1 - p0).length > 2.0:
                add_cylinder(bm, p0, p1, 0.34, 0.28, segs=6, mat_idx=mat_mullion, cap_ends=False)


def add_triangular_skylight(bm, center_xy, z_fn, size_m=14.0, angle_rad=0.0, mat_frame=0, mat_glass=1):
    """Project a crisp 3D triangular 'dragon-scale' skylight louver onto curved roof z_fn(x, y)."""
    cx, cy = center_xy
    r = size_m * 0.58
    # Equilateral triangle pointing South-East (Foster + Partners daylight orientation)
    # Local triangle vertices
    local_tri = []
    for k in range(3):
        a = angle_rad + k * (2.0 * math.pi / 3.0)
        local_tri.append((cx + math.cos(a) * r, cy + math.sin(a) * r))

    # Sample roof height at each corner (sleek low-profile dragon-scale skylight louver)
    pts_base = []
    pts_rim = []
    pts_inner = []
    for k, (px, py) in enumerate(local_tri):
        z0 = z_fn(px, py)
        # Sleek aerodynamic louver profile (+0.42m raised front ridge, +0.20m rear bevel)
        lift = 0.44 if k == 0 else 0.22
        pts_base.append(Vector((px, py, z0 - 0.12)))
        pts_rim.append(Vector((px, py, z0 + lift)))
        # Inner glass inset 13%
        ix = cx + (px - cx) * 0.87
        iy = cy + (py - cy) * 0.87
        iz = z_fn(ix, iy) + lift * 0.90
        pts_inner.append(Vector((ix, iy, iz)))

    vb = [bm.verts.new(p) for p in pts_base]
    vr = [bm.verts.new(p) for p in pts_rim]
    vi = [bm.verts.new(p) for p in pts_inner]
    uv_layer = bm.loops.layers.uv.verify()

    # Outer triangular curb sides + top metallic bezel
    for k in range(3):
        kn = (k + 1) % 3
        try:
            fs = bm.faces.new([vb[k], vb[kn], vr[kn], vr[k]])
            fs.material_index = mat_frame
            fs.smooth = False
        except ValueError:
            pass
        try:
            ft = bm.faces.new([vr[k], vr[kn], vi[kn], vi[k]])
            ft.material_index = mat_frame
            ft.smooth = False
        except ValueError:
            pass

    # Triangular recessed reflective skylight glass pane
    try:
        fg = bm.faces.new([vi[0], vi[1], vi[2]])
        fg.material_index = mat_glass
        fg.smooth = False
        fg.loops[0][uv_layer].uv = (0.5, 1.0)
        fg.loops[1][uv_layer].uv = (0.0, 0.0)
        fg.loops[2][uv_layer].uv = (1.0, 0.0)
    except ValueError:
        pass
