"""Master Blender 5.x procedural builder, modular Draco GLB exporter & multi-angle QA renderer for
the Giza Pyramids Complex & Great Sphinx (吉萨大金字塔群与狮身人面像, Egypt).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Coordinate convention:
  - Blender +X = East, Blender +Y = North, Blender +Z = Up (matches Three.js glTF export_yup=True directly!)
  - Exports 4 individually ground-seated Draco GLBs so each monument settles onto exact real-world
    WGS84 coordinates and sloped Giza Plateau DEM elevation (Khafre ~69m, Khufu ~60m, Menkaure ~65m, Sphinx ~28m):
      1. model/Giza_Khufu_hq.glb    (Great Pyramid of Khufu 230.3m x 138.5m + 3 Queens' Pyramids + Mortuary Temple)
      2. model/Giza_Khafre_hq.glb   (Pyramid of Khafre 215.3m x 136.4m w/ smooth Tura white cap + Causeway)
      3. model/Giza_Menkaure_hq.glb (Pyramid of Menkaure 105m x 61m w/ Aswan granite base + 3 Queens' Pyramids)
      4. model/Giza_Sphinx_hq.glb   (Sculpted Great Sphinx 73m x 19m x 20.2m + Dream Stele + Enclosure + Temples)
  - Then assembles all 4 monuments at exact relative Giza coordinates in giza_pyramids_hq.blend for master archive & QA renders.
"""

import math
import shutil
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Matrix

THIS_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = THIS_DIR.parents[2]
TEX_DIR = THIS_DIR / "textures"
EXTERNAL_MODELS_DIR = Path(r"C:\Users\shane\Documents\3D_models")


def clear_current_scene():
    scene = bpy.context.scene
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for pool in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights, bpy.data.images):
        for db in list(pool):
            if db.users == 0:
                pool.remove(db)
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def ensure_collection(name):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def _load_packed(filename, colorspace="sRGB"):
    path = TEX_DIR / filename
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = colorspace
    try:
        img.pack()
    except Exception:
        pass
    return img


def _new_mat(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.node_tree.nodes.clear()
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nodes, links, bsdf


def _attach_normal(nodes, links, bsdf, filename, strength=1.0):
    tn = nodes.new("ShaderNodeTexImage")
    tn.image = _load_packed(filename, "Non-Color")
    nm = nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = strength
    links.new(tn.outputs["Color"], nm.inputs["Color"])
    links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])


def build_giza_materials():
    mats = {}

    # 1. Core Stepped Giza Golden-Ochre Limestone (with real tangent-space masonry normal map!)
    mat, n, l, bsdf = _new_mat("GIZA_Limestone")
    ta = n.new("ShaderNodeTexImage"); ta.image = _load_packed("giza_limestone_albedo.png", "sRGB")
    tr = n.new("ShaderNodeTexImage"); tr.image = _load_packed("giza_limestone_roughness.png", "Non-Color")
    l.new(ta.outputs["Color"], bsdf.inputs["Base Color"])
    l.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
    _attach_normal(n, l, bsdf, "giza_limestone_normal.png", strength=1.15)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.34, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["Limestone"] = mat

    # 2. Smooth Tura Fine White-Cream Limestone Casing (Khafre Cap)
    mat, n, l, bsdf = _new_mat("GIZA_TuraCasing")
    tt = n.new("ShaderNodeTexImage"); tt.image = _load_packed("giza_tura_casing_albedo.png", "sRGB")
    l.new(tt.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.68
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.84, 0.56, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["TuraCasing"] = mat

    # 3. Aswan Pink-Red Granite (Menkaure Lower Courses & Valley Temple Pillars)
    mat, n, l, bsdf = _new_mat("GIZA_AswanGranite")
    tg = n.new("ShaderNodeTexImage"); tg.image = _load_packed("giza_aswan_granite_albedo.png", "sRGB")
    l.new(tg.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.74
    bsdf.inputs["Emission Color"].default_value = (0.95, 0.58, 0.32, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["AswanGranite"] = mat

    # 4. Great Sphinx Stratified Weathered Mokattam Bedrock Limestone (strong geological normal map!)
    mat, n, l, bsdf = _new_mat("SPHINX_Bedrock")
    ts = n.new("ShaderNodeTexImage"); ts.image = _load_packed("sphinx_bedrock_albedo.png", "sRGB")
    tsr = n.new("ShaderNodeTexImage"); tsr.image = _load_packed("sphinx_bedrock_roughness.png", "Non-Color")
    l.new(ts.outputs["Color"], bsdf.inputs["Base Color"])
    l.new(tsr.outputs["Color"], bsdf.inputs["Roughness"])
    _attach_normal(n, l, bsdf, "sphinx_bedrock_normal.png", strength=0.95)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.74, 0.36, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["SphinxBedrock"] = mat

    # 5. Great Sphinx Face Harder Member III Carved Limestone (finer weathered stone + ochre patina + normal map!)
    mat, n, l, bsdf = _new_mat("SPHINX_Face")
    tf = n.new("ShaderNodeTexImage"); tf.image = _load_packed("sphinx_face_albedo.png", "sRGB")
    tfr = n.new("ShaderNodeTexImage"); tfr.image = _load_packed("sphinx_face_roughness.png", "Non-Color")
    l.new(tf.outputs["Color"], bsdf.inputs["Base Color"])
    l.new(tfr.outputs["Color"], bsdf.inputs["Roughness"])
    _attach_normal(n, l, bsdf, "sphinx_face_normal.png", strength=0.95)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.76, 0.38, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["SphinxFace"] = mat

    # 6. Great Sphinx Nemes Pleated Royal Headdress (weathered incised linen grooves + normal map!)
    mat, n, l, bsdf = _new_mat("SPHINX_Nemes")
    tn = n.new("ShaderNodeTexImage"); tn.image = _load_packed("sphinx_nemes_albedo.png", "sRGB")
    l.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
    _attach_normal(n, l, bsdf, "sphinx_nemes_normal.png", strength=1.25)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.84
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.76, 0.38, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["SphinxNemes"] = mat

    # 7. Desert Sand Plinth / Causeway / Basalt Courtyard
    mat, n, l, bsdf = _new_mat("GIZA_DesertSand")
    tsd = n.new("ShaderNodeTexImage"); tsd.image = _load_packed("giza_sand_plaza_albedo.png", "sRGB")
    l.new(tsd.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.94
    mats["DesertSand"] = mat

    # 8. Dark Recessed Portal Shadow & Basalt Pavement
    mat, n, l, bsdf = _new_mat("GIZA_DarkStone")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.11, 0.09, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.02
    bsdf.inputs["Roughness"].default_value = 0.90
    mats["DarkStone"] = mat

    # 9. Dream Stele Carved Granite Tablet
    mat, n, l, bsdf = _new_mat("SPHINX_DreamStele")
    td = n.new("ShaderNodeTexImage"); td.image = _load_packed("dream_stele_albedo.png", "sRGB")
    l.new(td.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.72
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.40, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.0
    mats["DreamStele"] = mat

    return mats


# =============================================================================
# GEOMETRY HELPERS
# =============================================================================

def _apply_box_uvs(bm, scale=0.045):
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def _add_box(bm, cx, cy, z0, sx, sy, sz, mat_idx=0, rot_z=0.0):
    """Add an oriented box centered at (cx, cy), bottom at z0, height sz."""
    hx, hy = sx * 0.5, sy * 0.5
    c, s = math.cos(rot_z), math.sin(rot_z)
    corners = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    bot = []
    top = []
    for lx, ly in corners:
        wx = cx + lx * c - ly * s
        wy = cy + lx * s + ly * c
        bot.append(bm.verts.new((wx, wy, z0)))
        top.append(bm.verts.new((wx, wy, z0 + sz)))
    faces = [
        [bot[0], bot[1], top[1], top[0]],
        [bot[1], bot[2], top[2], top[1]],
        [bot[2], bot[3], top[3], top[2]],
        [bot[3], bot[0], top[0], top[3]],
        [top[0], top[1], top[2], top[3]],
        [bot[3], bot[2], bot[1], bot[0]],
    ]
    for fverts in faces:
        f = bm.faces.new(fverts)
        f.material_index = mat_idx
        f.smooth = False


def _add_frustum_tier(bm, cx, cy, z0, z1, half_bot, half_top, mat_side, mat_top, indent_ratio=0.0):
    """Add a 4-sided (or 8-sided slightly concave) pyramid frustum tier."""
    if indent_ratio > 0.0001:
        def ring_pts(h, z):
            m = h * (1.0 - indent_ratio)
            return [
                (cx - h, cy - h, z), (cx, cy - m, z),
                (cx + h, cy - h, z), (cx + m, cy, z),
                (cx + h, cy + h, z), (cx, cy + m, z),
                (cx - h, cy + h, z), (cx - m, cy, z),
            ]
    else:
        def ring_pts(h, z):
            return [
                (cx - h, cy - h, z),
                (cx + h, cy - h, z),
                (cx + h, cy + h, z),
                (cx - h, cy + h, z),
            ]

    b_pts = ring_pts(half_bot, z0)
    b_verts = [bm.verts.new(p) for p in b_pts]
    n = len(b_verts)

    if half_top <= 0.05:
        apex = bm.verts.new((cx, cy, z1))
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new([b_verts[i], b_verts[j], apex])
            f.material_index = mat_side
            f.smooth = False
    else:
        t_pts = ring_pts(half_top, z1)
        t_verts = [bm.verts.new(p) for p in t_pts]
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new([b_verts[i], b_verts[j], t_verts[j], t_verts[i]])
            f.material_index = mat_side
            f.smooth = False
        ft = bm.faces.new(t_verts)
        ft.material_index = mat_top
        ft.smooth = False


def _add_stepped_pyramid(
    bm,
    cx,
    cy,
    base_size,
    height,
    num_steps,
    mat_core,
    mat_foundation,
    top_size=0.0,
    foundation_depth=16.0,
    indent_ratio=0.0,
    granite_height=0.0,
    mat_granite=None,
    cap_start_z=None,
    mat_cap=None,
    north_gash=False,
):
    """Build a realistic stepped Egyptian pyramid with optional granite lower courses or smooth Tura summit cap."""
    half_base = base_size * 0.5
    half_top = top_size * 0.5

    # Deep bedrock foundation skirt (prevents floating edges on sloped plateau DEM!)
    _add_frustum_tier(
        bm, cx, cy, -foundation_depth, 0.0,
        half_base + 5.0, half_base + 1.2,
        mat_foundation, mat_foundation,
        indent_ratio=0.0,
    )

    body_top_z = cap_start_z if (cap_start_z is not None and cap_start_z < height) else height
    step_h = body_top_z / max(1, num_steps)

    for i in range(num_steps):
        z0 = i * step_h
        z1 = (i + 1) * step_h
        t0 = z0 / height
        t1 = z1 / height
        h0 = half_base * (1.0 - t0) + half_top * t0
        h1 = half_base * (1.0 - t1) + half_top * t1
        # Architectural stepped limestone course: nearly vertical riser with crisp setback ledge
        riser_top = h0 - (h0 - h1) * 0.32
        use_mat = mat_granite if (mat_granite is not None and z0 < granite_height) else mat_core
        _add_frustum_tier(
            bm, cx, cy, z0, z1, h0, max(0.3, riser_top),
            use_mat, use_mat, indent_ratio=indent_ratio,
        )

    # Optional smooth preserved Tura white limestone casing cap (Khafre's iconic signature!)
    if cap_start_z is not None and mat_cap is not None and cap_start_z < height:
        t_cap = cap_start_z / height
        h_cap = (half_base * (1.0 - t_cap) + half_top * t_cap) + 1.35  # subtle overhang of preserved casing!
        # Jagged lower broken-casing skirt band (2m vertical broken edge)
        _add_frustum_tier(bm, cx, cy, cap_start_z - 1.8, cap_start_z, h_cap - 0.6, h_cap, mat_cap, mat_cap)
        # Smooth gleaming pyramidal cap to apex
        _add_frustum_tier(bm, cx, cy, cap_start_z, height, h_cap, half_top, mat_cap, mat_cap)

    # Menkaure's famous historical North-face Al-Aziz Uthman vertical breach notch
    if north_gash:
        gash_w = base_size * 0.14
        _add_box(bm, cx, cy + half_base * 0.62, 10.0, gash_w, half_base * 0.36, height * 0.52, mat_idx=mat_foundation)


def _create_mesh_obj(name, bm, mat_list, col, apply_box_uv=True, uv_scale=0.042):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if apply_box_uv:
        _apply_box_uvs(bm, scale=uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


# =============================================================================
# 1. GREAT PYRAMID OF KHUFU COMPLEX
# =============================================================================

def build_khufu_complex(mats, col):
    mat_list = [mats["Limestone"], mats["DesertSand"], mats["DarkStone"], mats["TuraCasing"]]
    M_LIM, M_SAND, M_DARK, M_TURA = 0, 1, 2, 3

    bm = bmesh.new()

    # Main Great Pyramid of Khufu (230.33m x 230.33m x 138.5m, truncated 10m summit + faint 8-sided concavity!)
    _add_stepped_pyramid(
        bm, 0.0, 0.0,
        base_size=230.33,
        height=138.5,
        num_steps=30,
        mat_core=M_LIM,
        mat_foundation=M_SAND,
        top_size=10.2,
        foundation_depth=16.0,
        indent_ratio=0.012,
    )

    # Historic metal survey mast/tripod cap silhouette at the truncated summit (small subtle stone cairn)
    _add_box(bm, 0.0, 0.0, 138.5, 2.2, 2.2, 1.4, mat_idx=M_TURA)

    # Northern Entrance Chevron Portal (North face = +Y, ~17m height, slight east offset X = +7.3m)
    ent_y = 230.33 * 0.5 * (1.0 - 17.0 / 138.5)
    _add_box(bm, 7.3, ent_y + 0.5, 14.5, 9.5, 5.5, 5.2, mat_idx=M_DARK)
    # Iconic gabled limestone chevron lintels above original entrance
    _add_box(bm, 5.1, ent_y + 2.4, 19.8, 5.8, 4.2, 1.8, mat_idx=M_TURA, rot_z=0.0)
    _add_box(bm, 9.5, ent_y + 2.4, 19.8, 5.8, 4.2, 1.8, mat_idx=M_TURA, rot_z=0.0)
    # Al-Ma'mun's lower visitor entrance dark opening
    _add_box(bm, 0.0, 230.33 * 0.5 - 1.5, 5.0, 4.8, 4.0, 4.2, mat_idx=M_DARK)

    # Basalt Pavement & Eastern Mortuary Temple Ruins
    _add_box(bm, 128.0, 0.0, -0.6, 28.0, 52.0, 1.2, mat_idx=M_DARK)
    _add_box(bm, 124.0, 24.0, 0.4, 16.0, 3.2, 3.2, mat_idx=M_LIM)
    _add_box(bm, 124.0, -24.0, 0.4, 16.0, 3.2, 3.2, mat_idx=M_LIM)

    # Carved Solar Boat Pits (South & East edges)
    _add_box(bm, -28.0, -128.0, -1.0, 34.0, 6.2, 1.4, mat_idx=M_DARK)
    _add_box(bm, 134.0, 42.0, -1.0, 6.0, 30.0, 1.4, mat_idx=M_DARK)
    _add_box(bm, 134.0, -42.0, -1.0, 6.0, 30.0, 1.4, mat_idx=M_DARK)

    # 3 Queens' Pyramids (G1-a, G1-b, G1-c) aligned North-South immediately East of Khufu!
    queens = [
        (164.0, 58.0, 46.5, 29.5),
        (164.0, 0.0, 47.0, 30.0),
        (164.0, -58.0, 44.5, 28.0),
    ]
    for qx, qy, qbase, qh in queens:
        _add_stepped_pyramid(
            bm, qx, qy,
            base_size=qbase,
            height=qh,
            num_steps=9,
            mat_core=M_LIM,
            mat_foundation=M_SAND,
            top_size=3.2,
            foundation_depth=14.0,
        )

    return _create_mesh_obj("Giza_Khufu_Complex", bm, mat_list, col, uv_scale=0.042)


# =============================================================================
# 2. PYRAMID OF KHAFRE COMPLEX (WITH ICONIC SMOOTH TURA WHITE LIMESTONE CAP!)
# =============================================================================

def build_khafre_complex(mats, col):
    mat_list = [mats["Limestone"], mats["TuraCasing"], mats["DesertSand"], mats["AswanGranite"]]
    M_LIM, M_TURA, M_SAND, M_GRAN = 0, 1, 2, 3

    bm = bmesh.new()

    # Main Pyramid of Khafre (215.25m x 215.25m x 136.4m, iconic smooth white cap on upper 32m!)
    _add_stepped_pyramid(
        bm, 0.0, 0.0,
        base_size=215.25,
        height=136.4,
        num_steps=22,
        mat_core=M_LIM,
        mat_foundation=M_SAND,
        top_size=1.2,
        foundation_depth=16.0,
        cap_start_z=104.0,
        mat_cap=M_TURA,
    )

    # Eastern Mortuary Temple Complex (large walled courtyard + colonnade)
    _add_box(bm, 134.0, 0.0, -14.0, 54.0, 46.0, 14.8, mat_idx=M_SAND)
    _add_box(bm, 134.0, 21.0, 0.6, 48.0, 4.2, 5.2, mat_idx=M_LIM)
    _add_box(bm, 134.0, -21.0, 0.6, 48.0, 4.2, 5.2, mat_idx=M_LIM)
    _add_box(bm, 157.0, 0.0, 0.6, 4.5, 42.0, 4.8, mat_idx=M_LIM)
    for py in (-12.0, -4.0, 4.0, 12.0):
        _add_box(bm, 124.0, py, 0.6, 2.8, 2.8, 4.6, mat_idx=M_GRAN)
        _add_box(bm, 144.0, py, 0.6, 2.8, 2.8, 4.6, mat_idx=M_GRAN)

    # Khafre Ceremonial Processional Causeway angling ESE toward the Great Sphinx
    cw_angle = math.radians(-14.5)
    cw_len = 145.0
    cw_cx = 158.0 + math.cos(cw_angle) * (cw_len * 0.5)
    cw_cy = -6.0 + math.sin(cw_angle) * (cw_len * 0.5)
    _add_box(bm, cw_cx, cw_cy, -12.0, cw_len, 11.5, 13.0, mat_idx=M_SAND, rot_z=cw_angle)
    # Low flanking parapet walls along causeway
    for side in (-5.0, 5.0):
        wx = cw_cx - math.sin(cw_angle) * side
        wy = cw_cy + math.cos(cw_angle) * side
        _add_box(bm, wx, wy, 0.8, cw_len, 1.5, 2.2, mat_idx=M_LIM, rot_z=cw_angle)

    # Satellite Pyramid (G2-a) ruined base on South side
    _add_stepped_pyramid(
        bm, 0.0, -138.0,
        base_size=21.0,
        height=7.5,
        num_steps=3,
        mat_core=M_LIM,
        mat_foundation=M_SAND,
        top_size=10.0,
        foundation_depth=12.0,
    )

    return _create_mesh_obj("Giza_Khafre_Complex", bm, mat_list, col, uv_scale=0.042)


# =============================================================================
# 3. PYRAMID OF MENKAURE COMPLEX (WITH ASWAN GRANITE LOWER COURSES + 3 QUEENS)
# =============================================================================

def build_menkaure_complex(mats, col):
    mat_list = [mats["Limestone"], mats["AswanGranite"], mats["DesertSand"], mats["DarkStone"]]
    M_LIM, M_GRAN, M_SAND, M_DARK = 0, 1, 2, 3

    bm = bmesh.new()

    # Main Pyramid of Menkaure (105m x 105m x 61m, reddish Aswan granite lower 16m + North gash!)
    _add_stepped_pyramid(
        bm, 0.0, 0.0,
        base_size=105.0,
        height=61.0,
        num_steps=15,
        mat_core=M_LIM,
        mat_foundation=M_SAND,
        top_size=4.5,
        foundation_depth=16.0,
        granite_height=16.5,
        mat_granite=M_GRAN,
        north_gash=True,
    )

    # Eastern Mortuary Temple ruins
    _add_box(bm, 74.0, 0.0, -12.0, 34.0, 30.0, 12.8, mat_idx=M_SAND)
    _add_box(bm, 74.0, 13.5, 0.6, 30.0, 2.8, 3.6, mat_idx=M_LIM)
    _add_box(bm, 74.0, -13.5, 0.6, 30.0, 2.8, 3.6, mat_idx=M_LIM)
    _add_box(bm, 88.0, 0.0, 0.6, 2.8, 28.0, 3.4, mat_idx=M_LIM)

    # 3 Southern Queens' Pyramids (G3-a, G3-b, G3-c) aligned East-West South of Menkaure
    _add_stepped_pyramid(
        bm, 42.0, -96.0,
        base_size=44.0,
        height=28.0,
        num_steps=9,
        mat_core=M_LIM,
        mat_foundation=M_SAND,
        top_size=3.0,
        foundation_depth=14.0,
        granite_height=6.0,
        mat_granite=M_GRAN,
    )
    # G3-b & G3-c: Distinctive 4-tier step pyramids!
    for qx in (0.0, -40.0):
        _add_stepped_pyramid(
            bm, qx, -96.0,
            base_size=31.0,
            height=18.5,
            num_steps=4,
            mat_core=M_LIM,
            mat_foundation=M_SAND,
            top_size=7.0,
            foundation_depth=14.0,
        )

    return _create_mesh_obj("Giza_Menkaure_Complex", bm, mat_list, col, uv_scale=0.050)


# =============================================================================
# 4. GREAT SPHINX OF GIZA & TEMPLE PRECINCT (HERO SCULPTED SHOWPIECE!)
# =============================================================================

def _build_loft_mesh(name, stations, mat_list, mat_idx, col, subdiv_levels=2, uv_scale=0.09, cap_ends=True):
    """Build a smooth closed organic loft from a list of 3D vertex rings (each ring same length)."""
    bm = bmesh.new()
    rings = []
    for ring_pts in stations:
        rings.append([bm.verts.new(p) for p in ring_pts])

    n_seg = len(rings[0])
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            f = bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
            f.material_index = mat_idx
            f.smooth = True

    if cap_ends:
        f0 = bm.faces.new(list(reversed(rings[0])))
        f0.material_index = mat_idx
        f0.smooth = True
        f1 = bm.faces.new(rings[-1])
        f1.material_index = mat_idx
        f1.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _apply_box_uvs(bm, scale=uv_scale)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)

    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)

    if subdiv_levels > 0:
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = subdiv_levels
        mod.render_levels = subdiv_levels
        deps = bpy.context.evaluated_depsgraph_get()
        ev = obj.evaluated_get(deps)
        new_mesh = bpy.data.meshes.new_from_object(ev)
        old_mesh = obj.data
        obj.modifiers.clear()
        obj.data = new_mesh
        bpy.data.meshes.remove(old_mesh)
        for poly in obj.data.polygons:
            poly.use_smooth = True

    return obj


def _superellipse_ring(x, cy, cz, ry, rz, n=16, flat_bottom_z=None, p_exp=2.4):
    """Create an organic flattened-bottom anatomical cross-section ring in the YZ plane at X."""
    pts = []
    for i in range(n):
        ang = (i / n) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        y = cy + math.copysign(abs(ca) ** (2.0 / p_exp), ca) * ry
        z = cz + math.copysign(abs(sa) ** (2.0 / p_exp), sa) * rz
        if flat_bottom_z is not None and z < flat_bottom_z:
            z = flat_bottom_z
        pts.append((x, y, z))
    return pts


def _rock_noise3(x, y, z):
    """Deterministic multi-frequency 3D weathering & Mokattam geological erosion function."""
    s1 = math.sin(x * 0.19 + y * 0.13 + z * 0.27) * math.cos(y * 0.21 - z * 0.17 + x * 0.09)
    s2 = math.sin(x * 0.53 - z * 0.61 + 1.4) * math.sin(y * 0.47 + z * 0.39 + 0.7)
    s3 = math.cos(x * 1.17 + y * 1.03 - z * 1.31) * 0.5
    return s1 * 0.55 + s2 * 0.30 + s3 * 0.15


def _strata_erosion(x, y, z):
    """Authentic Giza Member II Mokattam horizontal bedrock erosion recesses + wind-scoured ledges."""
    # Deep horizontal erosion bands characteristic of the Sphinx's carved body & quarry pit
    zw = z + 0.35 * math.sin(x * 0.09 + y * 0.07)
    # Soft marly beds at z ~ 3.2m, 5.8m, 8.1m, 10.2m erode inward; hard limestone beds protrude!
    recess = (
        -0.44 * math.exp(-((zw - 3.3) / 0.52) ** 2)
        -0.52 * math.exp(-((zw - 5.9) / 0.58) ** 2)
        -0.46 * math.exp(-((zw - 8.3) / 0.50) ** 2)
        -0.30 * math.exp(-((zw - 10.3) / 0.42) ** 2)
        +0.24 * math.exp(-((zw - 4.6) / 0.45) ** 2)
        +0.28 * math.exp(-((zw - 7.1) / 0.48) ** 2)
        +0.22 * math.exp(-((zw - 9.3) / 0.42) ** 2)
    )
    return recess + _rock_noise3(x, y, z) * 0.22


def _lerp(a, b, t):
    return a + (b - a) * t


def _sample_profile(profile, x):
    """Piecewise-linear interpolation of anatomical profile tuples along X."""
    if x <= profile[0][0]:
        return profile[0][1:]
    if x >= profile[-1][0]:
        return profile[-1][1:]
    for i in range(len(profile) - 1):
        x0 = profile[i][0]
        x1 = profile[i + 1][0]
        if x0 <= x <= x1:
            t = (x - x0) / max(1e-6, x1 - x0)
            # Smooth Hermite blend
            ts = t * t * (3.0 - 2.0 * t)
            return tuple(_lerp(profile[i][k], profile[i + 1][k], ts) for k in range(1, len(profile[i])))
    return profile[-1][1:]


def _add_loft_to_bm(bm, stations, mat_idx, smooth=True, cap=True):
    rings = [[bm.verts.new(p) for p in st] for st in stations]
    ns = len(rings[0])
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(ns):
            j = (i + 1) % ns
            f = bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
            f.material_index = mat_idx
            f.smooth = smooth
    if cap:
        fb = bm.faces.new(list(reversed(rings[0])))
        fb.material_index = mat_idx
        fb.smooth = smooth
        ft = bm.faces.new(rings[-1])
        ft.material_index = mat_idx
        ft.smooth = smooth


def build_sphinx_complex(mats, col):
    mat_list = [
        mats["SphinxBedrock"],
        mats["SphinxFace"],
        mats["SphinxNemes"],
        mats["AswanGranite"],
        mats["Limestone"],
        mats["DesertSand"],
        mats["DreamStele"],
    ]
    M_SPH, M_FACE, M_NEM, M_GRAN, M_LIM, M_SAND, M_STELE = 0, 1, 2, 3, 4, 5, 6

    created = []

    # -------------------------------------------------------------------------
    # A. GEOLOGICALLY ERODED MONOLITHIC LION TORSO (44 stations x 32 radial — real Mokattam rock strata!)
    # Real Sphinx proportions: lean, saddle-backed crouched feline (X = -32m rump -> +16.5m chest, Z_back ~ 10.6..11.8m)
    # -------------------------------------------------------------------------
    torso_ctrl = [
        # (x,     z_top, half_w, chest_flatness)
        (-32.2,   2.8,   2.8,    2.2),
        (-30.5,   8.2,   5.8,    2.8),
        (-26.5,  11.4,   7.1,    3.2),  # High muscular crouched hindquarters/rump
        (-21.0,  11.0,   6.8,    3.0),
        (-13.0,  10.3,   6.1,    2.8),  # Slight feline saddle dip in mid-back
        (-4.0,   10.5,   6.2,    2.9),  # Ribcage
        (4.5,    11.4,   7.2,    3.2),  # Broad angular lion shoulders
        (10.5,   11.9,   7.7,    3.4),  # Upper chest crest under undercut neck
        (14.6,   10.4,   6.9,    3.2),  # Steep weathered chest wall
        (17.2,    6.6,   5.6,    3.0),  # Lower chest meeting Dream Stele
        (18.2,    2.8,   3.6,    2.6),
    ]

    bm_torso = bmesh.new()
    n_len = 42
    n_rad = 32
    torso_rings = []
    for ix in range(n_len):
        u = ix / (n_len - 1)
        x = _lerp(-32.2, 18.2, u)
        z_top, hw, p_exp = _sample_profile(torso_ctrl, x)
        cz = z_top * 0.50
        rz = z_top * 0.50
        ring = []
        for ir in range(n_rad):
            ang = (ir / n_rad) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            # Squared-off monolithic stone cross-section (flat top spine ridge + steep eroded flanks!)
            y0 = math.copysign(abs(ca) ** (2.0 / p_exp), ca) * hw
            z0 = cz + math.copysign(abs(sa) ** (2.0 / p_exp), sa) * rz
            if z0 < 0.0:
                z0 = 0.0
            # Apply real 3D Mokattam geological horizontal erosion shelves on flanks & back!
            flank_w = (abs(ca) ** 0.7) * (1.0 if z0 > 0.6 else 0.0) * (1.0 - max(0.0, (x - 14.5) / 4.0))
            erode = _strata_erosion(x, y0, z0)
            y = y0 + math.copysign(erode * flank_w, y0) if abs(y0) > 0.2 else y0
            # Eroded rugged stone spine along top of back
            top_w = max(0.0, sa) ** 2.0
            z = max(0.0, z0 + _rock_noise3(x * 1.1, y0 * 1.1, z0) * 0.34 * top_w)
            ring.append((x, y, z))
        torso_rings.append(ring)

    _add_loft_to_bm(bm_torso, torso_rings, M_SPH, smooth=True, cap=True)
    created.append(_create_mesh_obj("Sphinx_Lion_Torso", bm_torso, mat_list, col, uv_scale=0.055))

    # -------------------------------------------------------------------------
    # B. ERODED CROUCHED HIND HAUNCHES, FOLDED THIGHS & CURLED STONE TAIL
    # -------------------------------------------------------------------------
    bm_haunch = bmesh.new()
    for side in (-1.0, 1.0):
        h_ctrl = [
            (-29.5, 5.4, 2.2, 5.8),
            (-25.0, 8.2, 3.0, 7.2),
            (-19.0, 7.8, 2.8, 7.5),
            (-13.5, 5.6, 2.5, 7.6),
            (-8.0,  3.8, 2.2, 7.5),
            (-3.2,  2.4, 1.5, 7.0),
        ]
        h_rings = []
        for ix in range(18):
            x = _lerp(-29.5, -3.2, ix / 17.0)
            zt, ry, cy_abs = _sample_profile(h_ctrl, x)
            cy = side * cy_abs
            ring = []
            for ir in range(16):
                ang = (ir / 16.0) * math.tau
                ca, sa = math.cos(ang), math.sin(ang)
                y0 = cy + math.copysign(abs(ca) ** 0.78, ca) * ry
                z0 = max(0.0, zt * 0.5 + math.copysign(abs(sa) ** 0.78, sa) * (zt * 0.5))
                er = _strata_erosion(x, y0, z0) * 0.65 if z0 > 0.5 else 0.0
                y = y0 + side * er * max(0.0, ca * side)
                z = max(0.0, z0 + _rock_noise3(x, y0, z0) * 0.16)
                ring.append((x, y, z))
            h_rings.append(ring)
        _add_loft_to_bm(bm_haunch, h_rings, M_SPH, smooth=True, cap=True)

    # Thick weathered stone lion tail wrapping tightly around the Right Haunch (Y < 0)
    tail_pts = [
        (-31.2, -2.6, 4.4, 1.10),
        (-30.4, -6.2, 3.8, 1.05),
        (-26.4, -9.2, 3.0, 1.00),
        (-20.4, -9.8, 2.6, 0.94),
        (-15.0, -9.5, 3.2, 0.88),
        (-12.0, -8.8, 4.2, 0.78),
    ]
    t_rings = []
    for idx, (tx, ty, tz, tr) in enumerate(tail_pts):
        nx, ny, nz = (
            (tail_pts[idx + 1][0] - tx, tail_pts[idx + 1][1] - ty, tail_pts[idx + 1][2] - tz)
            if idx < len(tail_pts) - 1
            else (tx - tail_pts[idx - 1][0], ty - tail_pts[idx - 1][1], tz - tail_pts[idx - 1][2])
        )
        tang = Vector((nx, ny, nz)).normalized()
        side_v = tang.cross(Vector((0, 0, 1))).normalized()
        up_v = side_v.cross(tang).normalized()
        ring = []
        for k in range(12):
            a = (k / 12.0) * math.tau
            r_mod = tr * (1.0 + _rock_noise3(tx + k, ty, tz) * 0.08)
            pt = Vector((tx, ty, tz)) + (side_v * math.cos(a) + up_v * math.sin(a)) * r_mod
            ring.append((pt.x, pt.y, max(0.0, pt.z)))
        t_rings.append(ring)
    _add_loft_to_bm(bm_haunch, t_rings, M_SPH, smooth=True, cap=True)
    created.append(_create_mesh_obj("Sphinx_Haunches_And_Tail", bm_haunch, mat_list, col, uv_scale=0.065))

    # -------------------------------------------------------------------------
    # C. AUTHENTIC MASONRY-CLAD FORELEG ARMS, ROUNDED LION PAWS & STEPPED FLANK CASING!
    # Real Sphinx forelegs have broad, gently sloped stone tops + crisp masonry ashlar sides + rounded block-built paws!
    # -------------------------------------------------------------------------
    bm_legs = bmesh.new()
    for side in (-1.0, 1.0):
        yc = side * 5.65
        # 1. Broad, gently beveled masonry-clad foreleg core (smooth stone top, flat vertical ashlar sides!)
        leg_ctrl = [
            # (x,    z_top,  hw,   p_exp)
            (11.5,   5.6,    2.85, 3.6),
            (17.5,   5.1,    2.65, 3.6),
            (25.0,   4.4,    2.50, 3.6),
            (32.5,   3.7,    2.45, 3.6),
            (36.2,   3.3,    2.95, 3.2),  # Broad flared lion paw arch
            (39.4,   2.2,    2.75, 2.8),
            (41.2,   1.0,    2.05, 2.4),
        ]
        leg_rings = []
        for ix in range(20):
            x = _lerp(11.5, 41.2, ix / 19.0)
            zt, hw, pe = _sample_profile(leg_ctrl, x)
            ring = []
            for ir in range(18):
                ang = (ir / 18.0) * math.tau
                ca, sa = math.cos(ang), math.sin(ang)
                y0 = yc + math.copysign(abs(ca) ** (2.0 / pe), ca) * hw
                z0 = max(0.0, zt * 0.5 + math.copysign(abs(sa) ** (2.0 / pe), sa) * (zt * 0.5))
                n_w = _rock_noise3(x * 0.8, y0, z0) * 0.08 if z0 > 0.3 else 0.0
                ring.append((x, y0 + n_w, max(0.0, z0 + n_w * 0.4)))
            leg_rings.append(ring)
        _add_loft_to_bm(bm_legs, leg_rings, M_LIM, smooth=True, cap=True)

        # 2. Sculpted Masonry-Built Lion Toes (4 rounded weathered stone toes per paw!)
        for dy, t_ext in ((-1.85, 41.1), (-0.62, 41.9), (0.62, 41.9), (1.85, 41.1)):
            toe_rings = [
                _superellipse_ring(37.2, yc + dy, 1.05, 0.54, 1.05, n=12, flat_bottom_z=0.0, p_exp=2.8),
                _superellipse_ring(39.4, yc + dy, 0.95, 0.52, 0.95, n=12, flat_bottom_z=0.0, p_exp=2.6),
                _superellipse_ring(t_ext, yc + dy, 0.45, 0.40, 0.45, n=12, flat_bottom_z=0.0, p_exp=2.2),
            ]
            _add_loft_to_bm(bm_legs, toe_rings, M_LIM, smooth=True, cap=True)

        # 3. Stepped Ancient Restoration Ashlar Veneer Courses hugging the lower outer flanks & foreleg sides!
        for (z0, ch, xs, xe, y_off, thick) in [
            (0.0,  1.20,  13.0, 35.5, 5.65 + 2.55 * side, 0.85),
            (1.20, 1.05,  13.5, 34.0, 5.65 + 2.35 * side, 0.72),
        ]:
            n_seg = 6
            sl = (xe - xs) / n_seg
            for si in range(n_seg):
                sx0 = xs + si * sl
                sx1 = sx0 + sl - 0.06
                _add_box(bm_legs, (sx0 + sx1) * 0.5, y_off, z0, sx1 - sx0, thick, ch, mat_idx=M_LIM)

        # Lower body flanking restoration masonry wall (authentic Giza stepped Roman/Old Kingdom veneer!)
        flank_courses = [
            (0.0,  1.25, -28.0, 12.5, 8.60, 1.55),
            (1.25, 1.15, -26.5, 11.5, 8.20, 1.35),
            (2.40, 1.00, -24.0, 10.0, 7.75, 1.15),
        ]
        for (z0, ch, xs, xe, y_off, thick) in flank_courses:
            n_seg = 9
            sl = (xe - xs) / n_seg
            for si in range(n_seg):
                sx0 = xs + si * sl
                sx1 = sx0 + sl - 0.08
                jw = _rock_noise3(sx0, side * y_off, z0) * 0.14
                _add_box(
                    bm_legs,
                    (sx0 + sx1) * 0.5,
                    side * (y_off + jw * 0.45),
                    z0,
                    sx1 - sx0,
                    thick,
                    ch + jw * 0.12,
                    mat_idx=M_LIM,
                )

    created.append(_create_mesh_obj("Sphinx_Masonry_Legs_And_Casing", bm_legs, mat_list, col, uv_scale=0.14))

    # -------------------------------------------------------------------------
    # D. DEEPLY ERODED UNDERCUT NECK, CHISELED PHARAOH FACE, EARS & TRAPEZOIDAL NEMES!
    # -------------------------------------------------------------------------
    # 1. Dramatically Narrower, Heavily Eroded Undercut Neck (Z = 10.4m -> 14.0m)
    # Real Sphinx signature: softer limestone at neck eroded sharply inward beneath the wide Nemes wings!
    bm_neck = bmesh.new()
    neck_ctrl = [
        # (z,    cx,    rx,   ry)
        (10.4,  11.0,  3.8,  3.4),
        (11.4,  11.3,  2.7,  2.35),
        (12.2,  11.5,  2.35, 1.95),  # Deep narrow eroded neck waist!
        (13.0,  11.7,  2.45, 2.05),
        (14.0,  11.9,  2.60, 2.15),
    ]
    neck_rings = []
    for (z, cx, rx, ry) in neck_ctrl:
        ring = []
        for k in range(20):
            a = (k / 20.0) * math.tau
            er = _rock_noise3(cx + math.cos(a) * rx, math.sin(a) * ry, z * 1.5) * 0.16
            ring.append((cx + math.cos(a) * (rx + er), math.sin(a) * (ry + er), z))
        neck_rings.append(ring)
    _add_loft_to_bm(bm_neck, neck_rings, M_SPH, smooth=True, cap=True)
    created.append(_create_mesh_obj("Sphinx_Eroded_Neck", bm_neck, mat_list, col, uv_scale=0.11))

    # 2. HIGH-RESOLUTION CHISELED PHARAOH ROYAL FACE (96 x 64 sculpted anatomical relief in Member III limestone!)
    # True Egyptian statuary planes: square royal jaw, crisp brow band, deeply carved almond eyes w/ eyelids,
    # high chiseled cheekbones, iconic bold angular sheared-off nose bridge, & wide dignified royal lips!
    bm_face = bmesh.new()
    nu_f = 96
    nv_f = 64
    face_rings = []

    for iv in range(nv_f):
        v = iv / (nv_f - 1)  # 0 = under-chin Z=12.90, 1 = forehead/crown top Z=18.55
        z = 12.90 + v * 5.65

        # Broad square Egyptian Pharaoh head silhouette (NOT a narrow egg!)
        if v < 0.08:
            t = v / 0.08
            ry = 1.20 + 0.85 * t
            rx_f = 2.05 + 0.85 * t
            rx_b = 2.00 + 0.35 * t
        elif v < 0.24:
            # Strong square royal jawline (broad across mandible!)
            t = (v - 0.08) / 0.16
            ry = 2.05 + 0.38 * t
            rx_f = 2.90 + 0.22 * t
            rx_b = 2.35 + 0.25 * t
        elif v < 0.65:
            # Broad chiseled cheeks & temples
            t = (v - 0.24) / 0.41
            ry = 2.43 + 0.18 * math.sin(t * math.pi * 0.75)
            rx_f = 3.12 + 0.12 * math.sin(t * math.pi * 0.65)
            rx_b = 2.60 + 0.25 * t
        else:
            # Forehead receding gently under the crisp Nemes headband
            t = (v - 0.65) / 0.35
            ry = 2.55 - 0.14 * t
            rx_f = 3.18 - 0.24 * t
            rx_b = 2.85 - 0.25 * t

        cx = 12.10 - 0.28 * max(0.0, v - 0.70)
        ring = []
        for iu in range(nu_f):
            ang = (iu / nu_f) * math.tau  # 0 = due East (+X face center)
            ca, sa = math.cos(ang), math.sin(ang)

            # Squared-off sculptural Egyptian head cross-section (flat front face plane, strong jaw corners!)
            sq_y = math.copysign(abs(sa) ** 0.86, sa) * ry

            if ca > 0.0:
                # Slightly flattened monumental front plane of Egyptian sculpture
                rx = rx_f * (0.94 + 0.06 * (ca ** 2))
                a = math.atan2(sa, ca)
                aa = abs(a)

                # (a) Crisp horizontal forehead headband / brow fillet step at Z = 17.95..18.45m
                fillet = 0.20 * math.exp(-((z - 18.18) / 0.18) ** 2) * math.exp(-((aa / 0.85) ** 4))

                # (b) Refined straight-arched Egyptian royal brow ridge (regal profile, not pointy beak!)
                brow_z = 17.34 - 0.08 * ((aa / 0.60) ** 2)
                brow = 0.28 * math.exp(-((z - brow_z) / 0.26) ** 2) * math.exp(-((aa / 0.68) ** 4))

                # (c) Deeply carved almond orbital eye sockets (Z = 16.72m, centered at ±0.35 rad)
                eye_a = aa - 0.35
                socket = -0.44 * math.exp(-((z - 16.72) / 0.28) ** 2) * math.exp(-((eye_a / 0.18) ** 2))

                # (d) Sharply chiseled Egyptian almond eyes (upper eyelid rim + eyeball bulge + lower lid rim!)
                eyeball = 0.28 * math.exp(-((z - 16.72) / 0.13) ** 2) * math.exp(-((eye_a / 0.12) ** 2))
                upper_lid = 0.20 * math.exp(-((z - 16.86) / 0.060) ** 2) * math.exp(-((eye_a / 0.15) ** 2))
                lower_lid = 0.14 * math.exp(-((z - 16.56) / 0.055) ** 2) * math.exp(-((eye_a / 0.13) ** 2))
                eye_slit = -0.08 * math.exp(-((z - 16.71) / 0.032) ** 2) * math.exp(-((eye_a / 0.11) ** 2))

                # (e) High, broad, chiseled Egyptian cheekbones + subtle planar cheek hollow below
                cheek = 0.36 * math.exp(-((z - 15.96) / 0.40) ** 2) * math.exp(-(((aa - 0.46) / 0.22) ** 2))
                cheek_hollow = -0.14 * math.exp(-((z - 15.12) / 0.44) ** 2) * math.exp(-(((aa - 0.48) / 0.20) ** 2))
                jaw_corner = 0.24 * math.exp(-((z - 14.20) / 0.55) ** 2) * math.exp(-(((aa - 0.78) / 0.22) ** 2))

                # (f) ICONIC SHEARED-OFF BROKEN NOSE OF THE GREAT SPHINX (authentic flat-chiseled profile!)
                nose_w = 0.085 + 0.065 * max(0.0, (17.05 - z) / 1.7)
                nose_base = 0.46 * math.exp(-((aa / nose_w) ** 4)) * (1.0 / (1.0 + math.exp((z - 17.15) * 6.0))) * (1.0 / (1.0 + math.exp((15.32 - z) * 9.0)))
                shear_mask = (1.0 / (1.0 + math.exp((z - 16.70) * 6.0))) * (1.0 / (1.0 + math.exp((15.30 - z) * 9.0)))
                nose_chip = -0.22 * shear_mask * math.exp(-((aa / (nose_w * 0.85)) ** 2))
                nostril = 0.14 * math.exp(-((z - 15.44) / 0.12) ** 2) * math.exp(-(((aa - 0.15) / 0.065) ** 2))

                # (g) Philtrum & Wide Dignified Sculpted Egyptian Mouth (serene lips, natural profile!)
                philtrum = -0.07 * math.exp(-((z - 14.98) / 0.22) ** 2) * math.exp(-((aa / 0.07) ** 2))
                mouth_z = 14.48 + 0.07 * ((aa / 0.34) ** 2)
                upper_lip = 0.26 * math.exp(-((z - (mouth_z + 0.17)) / 0.12) ** 2) * math.exp(-((aa / 0.32) ** 4))
                mouth_cleft = -0.20 * math.exp(-((z - mouth_z) / 0.065) ** 2) * math.exp(-((aa / 0.34) ** 4))
                lower_lip = 0.25 * math.exp(-((z - (mouth_z - 0.18)) / 0.12) ** 2) * math.exp(-((aa / 0.27) ** 4))

                # (h) Mentolabial hollow + Strong Square Royal Chin + Broken Ceremonial Beard Socket!
                chin_fold = -0.18 * math.exp(-((z - 13.94) / 0.14) ** 2) * math.exp(-((aa / 0.24) ** 2))
                chin = 0.30 * math.exp(-((z - 13.48) / 0.26) ** 2) * math.exp(-((aa / 0.26) ** 4))
                beard_stub = 0.16 * math.exp(-((z - 13.06) / 0.16) ** 2) * math.exp(-((aa / 0.13) ** 4))

                # Subtle authentic stone pitting/erosion (especially on lower cheeks & left jaw)
                weather = _rock_noise3(cx + ca * rx, sq_y, z * 1.4) * 0.055

                relief = (
                    fillet + brow + socket + eyeball + upper_lid + lower_lid + eye_slit
                    + cheek + cheek_hollow + jaw_corner
                    + nose_base + nose_chip + nostril
                    + philtrum + upper_lip + mouth_cleft + lower_lip
                    + chin_fold + chin + beard_stub + weather
                )
                rx += relief * (ca ** 0.75)
            else:
                rx = rx_b
            ring.append(bm_face.verts.new((cx + ca * rx, sq_y, z)))
        face_rings.append(ring)

    for r in range(len(face_rings) - 1):
        r0, r1 = face_rings[r], face_rings[r + 1]
        for i in range(nu_f):
            j = (i + 1) % nu_f
            f = bm_face.faces.new([r0[i], r0[j], r1[j], r1[i]])
            f.material_index = M_FACE
            f.smooth = True
    f_bot = bm_face.faces.new(list(reversed(face_rings[0])))
    f_bot.material_index = M_FACE
    f_bot.smooth = True
    f_top = bm_face.faces.new(face_rings[-1])
    f_top.material_index = M_FACE
    f_top.smooth = True

    # Sculpted Large Egyptian Royal Ears (~1.5m tall!) flanking the face right in front of the Nemes wings!
    for side in (-1.0, 1.0):
        ear_rings = []
        for (ez, ex, ey, erx, ery) in [
            (15.30, 12.65, side * 2.52, 0.36, 0.28),
            (15.80, 12.55, side * 2.72, 0.52, 0.42),
            (16.45, 12.42, side * 2.84, 0.62, 0.48),
            (17.05, 12.48, side * 2.76, 0.56, 0.42),
            (17.42, 12.60, side * 2.56, 0.34, 0.24),
        ]:
            ring = []
            for k in range(12):
                a = (k / 12.0) * math.tau
                # Slightly cupped front concha of ear
                c_mod = 0.85 if math.cos(a) > 0.3 else 1.0
                ring.append((ex + math.cos(a) * erx * c_mod, ey + math.sin(a) * ery, ez))
            ear_rings.append(ring)
        _add_loft_to_bm(bm_face, ear_rings, M_FACE, smooth=True, cap=True)

    created.append(_create_mesh_obj("Sphinx_Royal_Face", bm_face, mat_list, col, uv_scale=0.14))

    # 3. ICONIC ANGULAR FLAT-TOPPED TRAPEZOIDAL NEMES HEADDRESS (with REAL 3D CARVED PLEAT RIDGES!)
    # Real Sphinx silhouette:
    #   - FLAT-SLOPED ROYAL CROWN (Z = 18.8..20.1m, sloping gently back, NOT a round helmet dome!)
    #   - SHARP ANGULAR UPPER-OUTER CORNERS at Z ~ 17.0m, Y = ±5.6m!
    #   - DIAGONAL INWARD-SWEEPING LOWER WINGS tapering down to Z = 12.8m, Y = ±3.5m (dramatic undercut over narrow neck!)
    #   - REAL 3D HORIZONTAL PLEATED RIDGES carved across the front planes of the Nemes wings!
    #   - NO awkward sticking-up chest blobs — lappets are eroded flat flush into the upper chest!
    bm_nem = bmesh.new()

    # Dense vertical slices (28 levels!) so we can carve REAL 3D horizontal pleated linen ridges directly into the stone!
    nemes_ctrl = [
        # (z,    x_ctr_f, x_cheek, x_wing_f, x_wing_m, x_back, y_cheek, y_wing, y_back)
        (12.60,  11.00,   12.00,   11.90,     9.60,    7.40,   2.20,    3.55,   2.15),  # Undercut bottom edge of wings!
        (13.80,  11.20,   12.20,   12.15,     9.35,    7.00,   2.35,    4.45,   2.45),  # Diagonal inward sweep
        (15.20,  11.40,   12.40,   12.45,     9.10,    6.60,   2.45,    5.25,   2.70),  # Wide sweeping cobra wings
        (16.65,  11.65,   12.65,   12.80,     9.05,    6.45,   2.50,    5.65,   2.85),  # SHARP ANGULAR WIDEST CORNER!
        (17.55,  12.40,   13.30,   13.20,     9.25,    6.60,   2.50,    5.30,   2.85),  # Upper wing shoulder
        (18.08,  15.10,   14.85,   13.80,     9.60,    6.80,   2.45,    4.75,   2.75),  # CRISP STRAIGHT FOREHEAD FILLET!
        (18.60,  15.05,   14.70,   13.60,     9.80,    7.05,   2.38,    4.40,   2.60),  # Top edge of brow band
        (19.20,  14.20,   13.85,   12.80,     9.90,    7.50,   2.15,    3.65,   2.25),  # Crisp bevel onto flat crown
        (19.72,  13.05,   12.75,   11.95,     9.95,    8.25,   1.70,    2.65,   1.75),  # FLAT-SLOPED ROYAL CROWN TOP!
        (20.05,  11.60,   11.40,   10.85,    10.00,    9.20,   0.95,    1.35,   0.95),  # Flat crown summit
    ]

    nem_rings = []
    n_z_nem = 30
    for iz in range(n_z_nem):
        z = _lerp(12.60, 20.05, iz / (n_z_nem - 1))
        xcf, xch, xwf, xwm, xb, ych, yw, yb = _sample_profile(nemes_ctrl, z)

        # REAL 3D CARVED HORIZONTAL NEMES PLEAT RIDGES along the front wing planes (Z = 12.9..17.9m)!
        pleat_env = (1.0 / (1.0 + math.exp((12.95 - z) * 6.0))) * (1.0 / (1.0 + math.exp((z - 17.85) * 6.0)))
        pleat_3d = math.sin(z * 11.5) * 0.14 * pleat_env

        # Subtle authentic stone weathering erosion along outer edges
        w_n = _rock_noise3(xwf, yw, z * 1.3) * 0.14
        w_p = _rock_noise3(xwf, -yw, z * 1.3) * 0.14

        ring = [
            (xcf,                    0.0,                 z),  # 0: Front center (behind face below brow; straight brow band above!)
            (xch,                   -ych * 0.65,          z),  # 1: Right inner forehead
            (xch - 0.10,            -ych,                 z),  # 2: Right face frame
            (xwf + pleat_3d,        -yw * 0.68,           z),  # 3: Right front wing plane (3D pleated!)
            (xwf - 0.25 + pleat_3d, -yw * 0.94 + w_p,     z),  # 4: Right sharp angular front-outer corner!
            (xwm + w_p * 0.6,       -yw + w_p,            z),  # 5: Right outer wing crest
            (xb + 1.15,             -yw * 0.72 + w_p*0.5, z),  # 6: Right rear taper
            (xb,                    -yb,                  z),  # 7: Right back corner
            (xb - 0.25,              0.0,                 z),  # 8: Center back of Nemes
            (xb,                     yb,                  z),  # 9: Left back corner
            (xb + 1.15,              yw * 0.72 + w_n*0.5, z),  # 10: Left rear taper
            (xwm + w_n * 0.6,        yw + w_n,            z),  # 11: Left outer wing crest
            (xwf - 0.25 + pleat_3d,  yw * 0.94 + w_n,     z),  # 12: Left sharp angular front-outer corner!
            (xwf + pleat_3d,         yw * 0.68,           z),  # 13: Left front wing plane (3D pleated!)
            (xch - 0.10,             ych,                 z),  # 14: Left face frame
            (xch,                    ych * 0.65,          z),  # 15: Left inner forehead
        ]
        nem_rings.append(ring)
    _add_loft_to_bm(bm_nem, nem_rings, M_NEM, smooth=True, cap=True)

    # Nemes back queue resting solidly flush down the nape of the neck onto the upper stone back (ZERO air gap!)
    queue_rings = [
        _superellipse_ring(8.2, 0.0, 13.2, 1.50, 1.15, n=12, p_exp=2.6),
        _superellipse_ring(6.2, 0.0, 12.0, 1.22, 0.98, n=12, p_exp=2.6),
        _superellipse_ring(3.6, 0.0, 11.1, 0.92, 0.80, n=12, p_exp=2.6),
        _superellipse_ring(1.2, 0.0, 10.7, 0.55, 0.52, n=12, p_exp=2.4),
    ]
    _add_loft_to_bm(bm_nem, queue_rings, M_NEM, smooth=True, cap=True)

    # Weathered flat triangular Uraeus Royal Cobra base on the forehead fillet (authentic eroded relief, NOT a ball!)
    uraeus_rings = [
        [(14.85, -0.46, 18.04), (15.32, -0.34, 18.04), (15.32, 0.34, 18.04), (14.85, 0.46, 18.04)],
        [(14.90, -0.38, 18.36), (15.34, -0.26, 18.36), (15.34, 0.26, 18.36), (14.90, 0.38, 18.36)],
        [(14.88, -0.20, 18.62), (15.16, -0.14, 18.62), (15.16, 0.14, 18.62), (14.88, 0.20, 18.62)],
    ]
    _add_loft_to_bm(bm_nem, uraeus_rings, M_NEM, smooth=False, cap=True)

    # NO floating smooth subsurf ballooning on Nemes — keep the 30-level carved geometry crisp & architectural!
    created.append(_create_mesh_obj("Sphinx_Nemes_Headdress", bm_nem, mat_list, col, uv_scale=0.14))

    # -------------------------------------------------------------------------
    # E. DREAM STELE OF THUTMOSE IV, ERODED BEDROCK QUARRY ENCLOSURE & TEMPLE RUINS
    # -------------------------------------------------------------------------
    bm_arch = bmesh.new()

    # Deep bedrock foundation slab beneath the entire Sphinx precinct (Z = -10m -> 0.0m)
    _add_box(bm_arch, 18.0, -5.0, -10.0, 138.0, 98.0, 10.0, mat_idx=M_SAND)

    # Dream Stele of Thutmose IV standing upright between the outstretched paws (X = +18.8m, Y = 0)
    _add_box(bm_arch, 19.2, 0.0, 0.0, 3.0, 4.0, 0.75, mat_idx=M_LIM)        # Stepped limestone plinth
    _add_box(bm_arch, 18.9, 0.0, 0.75, 0.72, 2.25, 3.60, mat_idx=M_STELE)   # Red granite stele slab
    # Smooth arched lunette top of Dream Stele
    for (az, aw, ah) in ((4.35, 2.02, 0.24), (4.59, 1.68, 0.22), (4.81, 1.22, 0.18), (4.99, 0.68, 0.12)):
        _add_box(bm_arch, 18.9, 0.0, az, 0.68, aw, ah, mat_idx=M_STELE)
    # Small flanking offering altar table in front of Dream Stele (authentic Giza chapel!)
    _add_box(bm_arch, 23.2, 0.0, 0.0, 1.8, 2.2, 1.05, mat_idx=M_LIM)

    # Craggy Stratified Bedrock Quarry Enclosure Walls (North, West, South — multi-stepped eroded rock ledges!)
    def _add_eroded_quarry_wall(x0, x1, y0, y1, z_bot, z_top, nx, ny):
        # Build irregular weathered rock ledge segments so the pit reads as real excavated Mokattam bedrock!
        dx = (x1 - x0) / nx
        dy = (y1 - y0) / ny
        for ix in range(nx):
            for iy in range(ny):
                cx = x0 + (ix + 0.5) * dx
                cy = y0 + (iy + 0.5) * dy
                n = _rock_noise3(cx * 0.4, cy * 0.4, z_top)
                _add_box(
                    bm_arch, cx, cy, z_bot,
                    dx + abs(n) * 0.45, dy + abs(n) * 0.45,
                    max(1.2, (z_top - z_bot) + n * 0.65),
                    mat_idx=M_SPH,
                )

    # West quarry wall behind rump (stepped geological cliff)
    _add_eroded_quarry_wall(-47.0, -39.0, -28.0, 28.0, 0.0, 4.8, 2, 10)
    _add_eroded_quarry_wall(-51.0, -45.5, -31.0, 31.0, 4.8, 8.2, 1, 10)
    # North quarry wall
    _add_eroded_quarry_wall(-46.0, 46.0, 21.5, 28.5, 0.0, 4.4, 14, 1)
    _add_eroded_quarry_wall(-48.0, 48.0, 26.5, 32.5, 4.4, 7.6, 14, 1)
    # South quarry wall
    _add_eroded_quarry_wall(-46.0, 46.0, -28.5, -21.5, 0.0, 4.2, 14, 1)
    _add_eroded_quarry_wall(-48.0, 48.0, -32.5, -26.5, 4.2, 7.1, 14, 1)

    # Sphinx Temple Megalithic Courtyard Ruins (immediately East of paws: X = +49..+76m)
    _add_box(bm_arch, 62.5, 16.5, 0.0, 27.0, 3.4, 5.2, mat_idx=M_LIM)
    _add_box(bm_arch, 62.5, -16.5, 0.0, 27.0, 3.4, 5.2, mat_idx=M_LIM)
    _add_box(bm_arch, 75.0, 9.0, 0.0, 3.4, 14.0, 5.0, mat_idx=M_LIM)
    _add_box(bm_arch, 75.0, -9.0, 0.0, 3.4, 14.0, 5.0, mat_idx=M_LIM)
    for px in (54.0, 60.5, 67.0):
        for py in (-10.0, 10.0):
            _add_box(bm_arch, px, py, 0.0, 1.9, 1.9, 4.4, mat_idx=M_GRAN)

    # Khafre Valley Temple Ruins (SE of Sphinx: X = +48..+82m, Y = -52..-23m)
    _add_box(bm_arch, 65.0, -23.5, 0.0, 34.0, 3.6, 6.4, mat_idx=M_LIM)
    _add_box(bm_arch, 65.0, -51.5, 0.0, 34.0, 3.6, 6.4, mat_idx=M_LIM)
    _add_box(bm_arch, 49.5, -37.5, 0.0, 3.6, 28.0, 6.2, mat_idx=M_LIM)
    _add_box(bm_arch, 80.5, -37.5, 0.0, 3.6, 28.0, 6.2, mat_idx=M_LIM)
    for px in (56.0, 63.0, 70.0, 76.0):
        for py in (-32.0, -43.0):
            _add_box(bm_arch, px, py, 0.0, 1.6, 1.6, 5.6, mat_idx=M_GRAN)

    arch_obj = _create_mesh_obj("Sphinx_Enclosure_And_Temples", bm_arch, mat_list, col, uv_scale=0.055)
    created.append(arch_obj)
    return created


# =============================================================================
# EXPORT & QA RENDERING
# =============================================================================

def _export_collection_glb(col, out_glb):
    out_glb = Path(out_glb)
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col.objects:
        if obj.type == "MESH":
            obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=16,
        export_draco_normal_quantization=12,
        export_draco_texcoord_quantization=14,
    )
    return out_glb


def compute_scene_stats():
    deps = bpy.context.evaluated_depsgraph_get()
    meshes, tris = 0, 0
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.name.startswith("QA_"):
            continue
        meshes += 1
        ev = obj.evaluated_get(deps)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        ev.to_mesh_clear()
    return meshes, tris


def render_qa_views(render_dir):
    scene = bpy.context.scene
    qa_col = ensure_collection("QA_Studio")
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.25

    world = bpy.data.worlds.get("GIZA_QA_World") or bpy.data.worlds.new("GIZA_QA_World")
    scene.world = world
    world.use_nodes = True
    wn, wl = world.node_tree.nodes, world.node_tree.links
    wn.clear()
    w_out = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.12
    sky = wn.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            continue
    for attr, val in (("sun_disc", True), ("sun_elevation", math.radians(26.0)), ("sun_rotation", math.radians(118.0))):
        if hasattr(sky, attr):
            try:
                setattr(sky, attr, val)
            except Exception:
                pass
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    # Warm golden Egyptian late-afternoon sun casting crisp stepped pyramid shadows!
    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.8
    sun_data.color = (1.0, 0.92, 0.80)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(62.0), math.radians(6.0), math.radians(32.0))
    qa_col.objects.link(sun_obj)

    # Desert sand studio terrain plane for QA renders only (NOT exported)
    bpy.ops.mesh.primitive_plane_add(size=6000.0, location=(-150.0, -350.0, -2.5))
    gnd = bpy.context.active_object
    gnd.name = "QA_DesertFloor"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_DesertMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.76, 0.64, 0.44, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.94
    gnd.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("QA_Camera")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 15000.0
    cam_obj = bpy.data.objects.new("QA_Camera", cam_data)
    qa_col.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_from(pos, target, lens=36.0, res=(1280, 800)):
        scene.render.resolution_x, scene.render.resolution_y = res
        cam_obj.location = Vector(pos)
        direction = Vector(target) - Vector(pos)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        cam_data.type = "PERSP"
        cam_data.lens = lens

    render_dir = Path(render_dir)
    render_dir.mkdir(parents=True, exist_ok=True)

    # Sphinx is assembled at (+325, -441, -30) -> wait, for QA ground plane we place Sphinx at Z=0 so it sits cleanly on QA ground!
    shots = [
        # 1. Full Giza Plateau Iconic Aerial View (ALL 3 Pyramids: Khufu, Khafre, Menkaure + Sphinx in one frame!)
        ("01_giza_complex_aerial.png", (760.0, -960.0, 320.0), (-210.0, -340.0, 42.0), 28.0, (1440, 860)),
        # 2. Hero 3/4 Portrait of the Great Sphinx facing East (with Pyramids rising behind!)
        ("02_sphinx_hero_34.png", (412.0, -478.0, 22.0), (336.0, -441.0, 10.2), 42.0, (1280, 860)),
        # 3. Close-up Portrait of the Great Sphinx Royal Head, Chiseled Face, Ears & Nemes Headdress
        ("03_sphinx_face_closeup.png", (364.0, -451.0, 18.0), (338.0, -441.0, 16.0), 60.0, (1080, 900)),
        # 4. Classic Egyptian Side Profile of the Great Sphinx (flat-sloped crown, undercut neck, eroded flanks & masonry paws!)
        ("04_sphinx_profile.png", (345.0, -502.0, 15.0), (332.0, -441.0, 10.5), 42.0, (1440, 820)),
    ]
    out_paths = []
    for fname, pos, tgt, lens, res in shots:
        look_from(pos, tgt, lens=lens, res=res)
        p = render_dir / fname
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        out_paths.append(str(p))
    return out_paths


def build_all(render_dir=None):
    clear_current_scene()
    mats = build_giza_materials()

    col_khufu = ensure_collection("Giza_Khufu")
    col_khafre = ensure_collection("Giza_Khafre")
    col_menkaure = ensure_collection("Giza_Menkaure")
    col_sphinx = ensure_collection("Giza_Sphinx")

    build_khufu_complex(mats, col_khufu)
    build_khafre_complex(mats, col_khafre)
    build_menkaure_complex(mats, col_menkaure)
    build_sphinx_complex(mats, col_sphinx)

    # 1. Export each monument centered at local (0, 0, 0) BEFORE offsetting to Giza Plateau master positions!
    exports = {}
    for key, col, fname in (
        ("khufu", col_khufu, "Giza_Khufu_hq.glb"),
        ("khafre", col_khafre, "Giza_Khafre_hq.glb"),
        ("menkaure", col_menkaure, "Giza_Menkaure_hq.glb"),
        ("sphinx", col_sphinx, "Giza_Sphinx_hq.glb"),
    ):
        glb_path = PROJECT_ROOT / "model" / fname
        _export_collection_glb(col, glb_path)
        exports[key] = {
            "path": str(glb_path),
            "size_kb": round(glb_path.stat().st_size / 1024.0, 1),
        }
        if EXTERNAL_MODELS_DIR.exists():
            shutil.copy2(glb_path, EXTERNAL_MODELS_DIR / glb_path.name)

    # 2. Arrange all 4 monuments at exact real-world Giza relative positions for master .blend & QA studio!
    # Relative to Khufu (29.979235°N, 31.134202°E):
    #   Khafre:   (-325m W, -360m S, +6m plateau rise)
    #   Menkaure: (-573m W, -749m S, +3m)
    #   Sphinx:   (+325m E, -441m S,  0m for flat QA plane; seated dynamically to real ~28m DEM in Three.js!)
    offsets = [
        (col_khafre, (-325.0, -360.0, 6.0)),
        (col_menkaure, (-573.0, -749.0, 3.0)),
        (col_sphinx, (325.0, -441.0, 0.0)),
    ]
    for col, (ox, oy, oz) in offsets:
        for obj in col.objects:
            obj.location.x += ox
            obj.location.y += oy
            obj.location.z += oz

    meshes, tris = compute_scene_stats()

    # 3. Save clean master .blend file BEFORE adding QA studio!
    blend_path = PROJECT_ROOT / "giza_pyramids_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    if EXTERNAL_MODELS_DIR.exists():
        shutil.copy2(blend_path, EXTERNAL_MODELS_DIR / blend_path.name)

    renders = render_qa_views(render_dir) if render_dir else []
    return {
        "meshes": meshes,
        "triangles": tris,
        "exports": exports,
        "blend_path": str(blend_path),
        "renders": renders,
    }


if __name__ == "__main__":
    print(build_all())
