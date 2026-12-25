"""Shared parametric lofting, supercritical airfoil, UV mapping & Blender 5.2 mesh builder."""

from math import asin, atan2, cos, pi, sin, sqrt
import bpy
import bmesh
from mathutils import Vector

TAU = pi * 2.0


def lerp(a, b, t):
    return a + (b - a) * t


def clamp(v, lo, hi):
    return lo if v < lo else (hi if v > hi else v)


def interp(x, table):
    """Linearly interpolate multi-column rows [(key, v1, v2, ...), ...] at key x."""
    if x <= table[0][0]:
        return table[0][1:]
    if x >= table[-1][0]:
        return table[-1][1:]
    for i in range(len(table) - 1):
        x0 = table[i][0]
        x1 = table[i + 1][0]
        if x0 <= x <= x1:
            t = 0.0 if abs(x1 - x0) < 1e-9 else (x - x0) / (x1 - x0)
            return tuple(lerp(a, b, t) for a, b in zip(table[i][1:], table[i + 1][1:]))
    return table[-1][1:]


def catmull_rom_interp(x, table):
    """Smooth C1 Catmull-Rom spline interpolation for multi-column station tables."""
    n = len(table)
    if n < 3 or x <= table[0][0]:
        return table[0][1:]
    if x >= table[-1][0]:
        return table[-1][1:]
    idx = 0
    for i in range(n - 1):
        if table[i][0] <= x <= table[i + 1][0]:
            idx = i
            break
    x1 = table[idx][0]
    x2 = table[idx + 1][0]
    t = 0.0 if abs(x2 - x1) < 1e-9 else (x - x1) / (x2 - x1)
    p0 = table[max(0, idx - 1)][1:]
    p1 = table[idx][1:]
    p2 = table[idx + 1][1:]
    p3 = table[min(n - 1, idx + 2)][1:]

    t2 = t * t
    t3 = t2 * t
    out = []
    for a, b, c, d in zip(p0, p1, p2, p3):
        val = 0.5 * (
            (2.0 * b)
            + (-a + c) * t
            + (2.0 * a - 5.0 * b + 4.0 * c - d) * t2
            + (-a + 3.0 * b - 3.0 * c + d) * t3
        )
        out.append(val)
    return tuple(out)


def subdivide_stations(keys, max_step):
    """Subdivide sorted 1D key list so adjacent station spacing never exceeds max_step."""
    out = [keys[0]]
    for a, b in zip(keys, keys[1:]):
        dist = abs(b - a)
        steps = max(1, int(dist / max_step + 0.999))
        for k in range(1, steps + 1):
            out.append(lerp(a, b, k / steps))
    return out


def cosine_spacing(t0, t1, n):
    """Cosine-clustered chord sampling from t1 (trailing) down to t0 (leading) for ultra-dense LE."""
    return [t0 + (t1 - t0) * (0.5 + 0.5 * cos(i * pi / n)) for i in range(n + 1)]


def supercritical_thickness(t):
    """Smooth aerospace supercritical / NACA-derived half-thickness distribution (t in [0, 1])."""
    t = clamp(t, 0.0, 1.0)
    # Blunt elliptical leading edge + fuller mid-chord + clean trailing edge closure
    return 5.0 * (
        0.2969 * sqrt(max(1e-6, t))
        - 0.1260 * t
        - 0.3516 * (t ** 2)
        + 0.2843 * (t ** 3)
        - 0.1036 * (t ** 4)
    )


def hex_to_linear_rgba(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))

    def srgb_to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), 1.0)


def get_or_create_material(name, palette):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    spec = palette.get(name, ("dce2ea", 0.32, 0.16))
    hex_col = spec[0]
    rough = spec[1]
    metal = spec[2]
    clearcoat = spec[3] if len(spec) > 3 else 0.0
    emission_strength = spec[4] if len(spec) > 4 else 0.0

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    rgba = hex_to_linear_rgba(hex_col)
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if "Coat Weight" in bsdf.inputs and clearcoat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = clearcoat
        bsdf.inputs["Coat Roughness"].default_value = 0.14
    if emission_strength > 0.0 and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = rgba
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def group(name, centre, loc=None, parent=None):
    """Create a Blender Empty at aircraft-space loc (x, y, s) -> Blender (x, centre-s, y)."""
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    if loc is not None:
        x, y, s = loc
        obj.location = (x, centre - s, y)
    if parent is not None:
        obj.parent = parent
    return obj


class AirframePart:
    """High-precision procedural mesh builder converting aircraft (x, y, s) to Blender Z-up."""

    centre = 0.0
    palette = {}

    def __init__(self, name, origin=None):
        self.name = name
        self.origin = origin  # (x, y, s) pivot in aircraft space, or None
        self.ox, self.oy, self.os = origin if origin else (0.0, 0.0, self.centre)
        self.bm = bmesh.new()
        self.uv_layer = self.bm.loops.layers.uv.new("UVMap")
        self.mat_names = []
        self.mat_index = {}

    def _to_local_blender(self, pt):
        """Convert aircraft (x, y, s) to local Blender Z-up coordinates relative to pivot."""
        x, y, s = pt
        if self.origin is None:
            return (x, self.centre - s, y)
        return (x - self.ox, self.os - s, y - self.oy)

    def _mat_id(self, mat_name):
        if mat_name not in self.mat_index:
            self.mat_index[mat_name] = len(self.mat_names)
            self.mat_names.append(mat_name)
        return self.mat_index[mat_name]

    def _add_face(self, verts, pts, mat_name, smooth=True, mapper=None, flip=False):
        if flip:
            verts = list(reversed(verts))
            pts = list(reversed(pts))
        # Deduplicate degenerate adjacent vertices
        clean_v = []
        clean_p = []
        for v, p in zip(verts, pts):
            if not clean_v or clean_v[-1] != v:
                clean_v.append(v)
                clean_p.append(p)
        if len(clean_v) >= 3 and clean_v[0] == clean_v[-1]:
            clean_v.pop()
            clean_p.pop()
        if len(clean_v) < 3:
            return None
        try:
            f = self.bm.faces.new(clean_v)
        except ValueError:
            return None
        f.material_index = self._mat_id(mat_name)
        f.smooth = smooth
        if mapper is not None:
            uvs = mapper(clean_p)
            for loop, uv_pt in zip(f.loops, uvs):
                loop[self.uv_layer].uv = uv_pt
        return f

    def loft(
        self,
        rings,
        material="Porcelain",
        flip=False,
        cap=True,
        smooth=True,
        mapper=None,
        sharp_ring_indices=None,
        sharp_edge_indices=None,
        closed_ring=True,
    ):
        """
        Loft a sequence of equal-length 3D rings [(x, y, s), ...].
        `material` may be:
          - str (single material)
          - callable(ring_idx) -> str | callable(edge_idx) -> str
            (ring_idx == -1 for end caps)
        """
        if len(rings) < 2:
            return
        sharp_rings = set(sharp_ring_indices or ())
        sharp_edges = set(sharp_edge_indices or ())

        bm_rings = []
        for ring in rings:
            bm_rings.append([self.bm.verts.new(self._to_local_blender(p)) for p in ring])

        m = len(rings[0])
        n_seg = m if closed_ring else m - 1

        def resolve_mat(k, j):
            if isinstance(material, str):
                return material
            res = material(k)
            if callable(res):
                return res(j)
            return res

        for k in range(len(rings) - 1):
            r0, r1 = bm_rings[k], bm_rings[k + 1]
            p0, p1 = rings[k], rings[k + 1]
            for j in range(n_seg):
                jn = (j + 1) % m
                quad_v = [r0[j], r0[jn], r1[jn], r1[j]]
                quad_p = [p0[j], p0[jn], p1[jn], p1[j]]
                mat_name = resolve_mat(k, j)
                self._add_face(quad_v, quad_p, mat_name, smooth=smooth, mapper=mapper, flip=flip)

            # Mark circumferential crease if requested
            if k in sharp_rings:
                for j in range(n_seg):
                    jn = (j + 1) % m
                    e = self.bm.edges.get((r0[j], r0[jn]))
                    if e is not None:
                        e.smooth = False

            # Mark longitudinal creases (e.g. sharp trailing edges)
            if sharp_edges:
                for j in sharp_edges:
                    e = self.bm.edges.get((r0[j], r1[j]))
                    if e is not None:
                        e.smooth = False

        if cap and closed_ring and m >= 3:
            cap_mat = resolve_mat(-1, 0)
            for idx, (r, p, is_start) in enumerate(
                ((bm_rings[0], rings[0], True), (bm_rings[-1], rings[-1], False))
            ):
                # Compute centroid so caps triangulate cleanly without concave n-gon shading issues
                cx = sum(pt[0] for pt in p) / m
                cy = sum(pt[1] for pt in p) / m
                cs = sum(pt[2] for pt in p) / m
                center_p = (cx, cy, cs)
                center_v = self.bm.verts.new(self._to_local_blender(center_p))
                cap_flip = (not flip) if is_start else flip
                for j in range(m):
                    jn = (j + 1) % m
                    tri_v = [center_v, r[j], r[jn]]
                    tri_p = [center_p, p[j], p[jn]]
                    self._add_face(tri_v, tri_p, cap_mat, smooth=False, mapper=mapper, flip=cap_flip)
                # Mark rim edges sharp so flat end cap never bleeds normals onto smooth skin
                for j in range(m):
                    jn = (j + 1) % m
                    e = self.bm.edges.get((r[j], r[jn]))
                    if e is not None:
                        e.smooth = False

    def tube(self, p0, p1, r0, material="Seal", segments=12, r1=None, cap=True):
        """Build a cylindrical or tapered tube between aircraft points p0 and p1."""
        if r1 is None:
            r1 = r0
        a = Vector(p0)
        b = Vector(p1)
        axis = b - a
        length = axis.length
        if length < 1e-6:
            return
        d = axis / length
        up = Vector((0.0, 1.0, 0.0)) if abs(d.y) < 0.9 else Vector((1.0, 0.0, 0.0))
        u = d.cross(up).normalized()
        v = d.cross(u).normalized()

        ring0 = []
        ring1 = []
        for i in range(segments):
            ang = TAU * i / segments
            ca, sa = cos(ang), sin(ang)
            off = u * ca + v * sa
            q0 = a + off * r0
            q1 = b + off * r1
            ring0.append((q0.x, q0.y, q0.z))
            ring1.append((q1.x, q1.y, q1.z))
        self.loft([ring0, ring1], material=material, cap=cap, smooth=True)

    def ellipsoid(self, center, radii, material="Porcelain", u_seg=18, v_seg=10):
        """Build a smooth UV ellipsoid at aircraft center (x,y,s) with radii (rx,ry,rs)."""
        cx, cy, cs = center
        rx, ry, rs = radii
        rings = []
        for iv in range(1, v_seg):
            phi = -pi * 0.5 + pi * iv / v_seg
            cp, sp = cos(phi), sin(phi)
            ring = []
            for iu in range(u_seg):
                th = TAU * iu / u_seg
                ring.append((cx + rx * cp * cos(th), cy + ry * sp, cs + rs * cp * sin(th)))
            rings.append(ring)
        # Add small pole rings for clean manifold lofting
        eps = 0.02
        bot = [(cx + rx * eps * cos(TAU * iu / u_seg), cy - ry, cs + rs * eps * sin(TAU * iu / u_seg)) for iu in range(u_seg)]
        top = [(cx + rx * eps * cos(TAU * iu / u_seg), cy + ry, cs + rs * eps * sin(TAU * iu / u_seg)) for iu in range(u_seg)]
        self.loft([bot] + rings + [top], material=material, cap=True, smooth=True)

    def build(self, parent=None, recalc_normals=True, edge_split_sharp=True):
        """Finalize bmesh into a Blender Mesh Object parented under `parent`."""
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        if recalc_normals:
            bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)

        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()

        for mname in self.mat_names:
            mesh.materials.append(get_or_create_material(mname, self.palette))

        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if self.origin is not None:
            obj.location = (self.ox, self.centre - self.os, self.oy)
        if parent is not None:
            obj.parent = parent

        # Split only explicitly sharp edges (trailing edges, flat caps) so smooth surfaces stay 100% seamless
        if edge_split_sharp:
            mod = obj.modifiers.new(name="SharpSplit", type="EDGE_SPLIT")
            mod.use_edge_angle = False
            mod.use_edge_sharp = True

        return obj


# ---------------------------------------------------------------------------
# Clean Non-Mirrored Parametric UV Mappers (for Hot-Swappable Airline Liveries)
# ---------------------------------------------------------------------------

def fuselage_cylindrical_uv(poly, length, y_center_fn=None, y_mid=None, y_half=None):
    """
    Clean Port/Starboard split UV for fuselage liveries (ZERO mirrored text!):
      - Port side (avg_x < 0): v in [0.5, 1.0] (dorsal=1.0, equator=0.75, belly=0.5), u = s / length (nose=0 -> tail=1)
      - Starboard side (avg_x >= 0): v in [0.0, 0.5] (dorsal=0.5, equator=0.25, belly=0.0), u = 1.0 - s / length (tail=0 -> nose=1)
    When (y_mid, y_half) are provided, vertical texture coordinate `frac` is computed strictly
    from world-space `y` via `0.5 + asin(clamp((y - y_mid) / y_half, -0.9999, 0.9999)) / pi`,
    which equals exact cylindrical polar angle on the constant barrel while guaranteeing that
    every horizontal window row, door sill, and cheatline stays 100% dead-level horizontally
    across nose taper, upper-deck hump, and upswept tailcone with zero curvature!
    Viewing either side from outside the aircraft reads left-to-right identically!
    """
    avg_x = sum(pt[0] for pt in poly) / len(poly)
    is_port = avg_x < 0.0
    use_level_y = y_mid is not None and y_half is not None and y_half > 1e-5
    uvs = []
    for x, y, s in poly:
        u_raw = clamp(s / length, 0.0, 1.0)
        u = u_raw if is_port else (1.0 - u_raw)
        if use_level_y:
            yn = clamp((y - y_mid) / y_half, -0.9999, 0.9999)
            frac = 0.5 + asin(yn) / pi
        else:
            yc = y_center_fn(s) if y_center_fn is not None else 0.0
            dy = y - yc
            ax = abs(x)
            # theta in [-pi/2 (belly), +pi/2 (crown)]
            theta = atan2(dy, max(1e-5, ax))
            frac = (theta + pi * 0.5) / pi  # 0 at belly, 0.5 at side equator, 1.0 at dorsal crown
        v = (0.5 + 0.5 * frac) if is_port else (0.5 * frac)
        uvs.append((u, clamp(v, 0.001, 0.999)))
    return uvs


def fin_planar_uv(poly, s_min, s_max, y_min, y_max):
    """
    Clean Port/Starboard planar UV for vertical stabilizer & rudder (ZERO mirrored logos!):
      - Port side (avg_x < 0): v in [0.5, 1.0], u = (s - s_min) / (s_max - s_min) (LE left -> TE right)
      - Starboard side (avg_x >= 0): v in [0.0, 0.5], u = 1.0 - (s - s_min) / (s_max - s_min) (TE left -> LE right)
    Shared across both Fin and Rudder so tail stripes/logos flow continuously across the hinge!
    """
    avg_x = sum(pt[0] for pt in poly) / len(poly)
    is_port = avg_x < 0.0
    ds = max(1e-5, s_max - s_min)
    dy = max(1e-5, y_max - y_min)
    uvs = []
    for _x, y, s in poly:
        u_raw = clamp((s - s_min) / ds, 0.0, 1.0)
        u = u_raw if is_port else (1.0 - u_raw)
        yf = clamp((y - y_min) / dy, 0.0, 1.0)
        v = (0.5 + 0.5 * yf) if is_port else (0.5 * yf)
        uvs.append((u, clamp(v, 0.001, 0.999)))
    return uvs


def nacelle_cylindrical_uv(poly, cx, cy, s_min, s_max):
    """Clean cylindrical UV around engine cowling (u=axial inlet->exhaust, v=circumference)."""
    ds = max(1e-5, s_max - s_min)
    uvs = []
    # Compute consistent seam unwrap using polygon mean angle
    angles = [atan2(pt[1] - cy, pt[0] - cx) for pt in poly]
    mean_a = angles[0]
    unwrapped = []
    for a in angles:
        da = a - mean_a
        while da > pi:
            a -= TAU
            da = a - mean_a
        while da < -pi:
            a += TAU
            da = a - mean_a
        unwrapped.append(a)
    for (x, y, s), a in zip(poly, unwrapped):
        u = clamp((s - s_min) / ds, 0.0, 1.0)
        v = (a + pi) / TAU
        uvs.append((u, v))
    return uvs


def wing_planform_uv(poly, half_span, chord_fn):
    """Normalized (span_frac, chord_frac) UV for wing surfaces."""
    uvs = []
    for x, _y, s in poly:
        span = abs(x)
        le, chord = chord_fn(span)
        u = clamp(span / half_span, 0.0, 1.0)
        v = clamp(1.0 - (s - le) / max(1e-4, chord), 0.0, 1.0)
        uvs.append((u, v))
    return uvs
