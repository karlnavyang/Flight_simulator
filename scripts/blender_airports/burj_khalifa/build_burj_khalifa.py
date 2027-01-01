"""Master Blender 5.2 procedural builder, Draco GLB exporter & multi-angle QA renderer for
Burj Khalifa (迪拜塔 / 哈利法塔, 828.0 m exact architectural height, Dubai, UAE).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Coordinate convention:
  - Origin (0, 0, 0) = center of hexagonal core at ground level (Z = 0m, foundation extends to Z = -12m)
  - Blender +X = East, Blender +Y = North, Blender +Z = Up (matches Three.js glTF export_yup=True directly!)
  - Real-world Y-wing azimuths calibrated to Z=17 Esri satellite imagery (25.197197°N, 55.274376°E):
      Wing A: Azimuth 65°  (ENE toward Dubai Mall)      -> Blender angle +25°
      Wing B: Azimuth 185° (S toward Dubai Fountain)    -> Blender angle -95°
      Wing C: Azimuth 305° (WNW toward Sheikh Zayed Rd) -> Blender angle -215° (145°)
"""

import math
import shutil
import sys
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


def build_burj_materials():
    mats = {}

    # 1. Iconic Silver-Blue Reflective Curtain Wall + LED Sparkle Night Glow
    mat, n, l, bsdf = _new_mat("BURJ_CurtainGlass")
    ta = n.new("ShaderNodeTexImage"); ta.image = _load_packed("burj_facade_albedo.png", "sRGB")
    tr = n.new("ShaderNodeTexImage"); tr.image = _load_packed("burj_facade_roughness.png", "Non-Color")
    te = n.new("ShaderNodeTexImage"); te.image = _load_packed("burj_facade_emissive.png", "sRGB")
    l.new(ta.outputs["Color"], bsdf.inputs["Base Color"])
    l.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
    l.new(te.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.66
    bsdf.inputs["Emission Strength"].default_value = 0.08
    mats["CurtainGlass"] = mat

    # 2. Recessed Mechanical Floor Louvre Rings
    mat, n, l, bsdf = _new_mat("BURJ_Mechanical")
    tm = n.new("ShaderNodeTexImage"); tm.image = _load_packed("burj_mechanical_albedo.png", "sRGB")
    l.new(tm.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.62
    bsdf.inputs["Roughness"].default_value = 0.42
    mats["Mechanical"] = mat

    # 3. Brushed Stainless-Steel Fins, Terraces & Telescopic Spire
    mat, n, l, bsdf = _new_mat("BURJ_TitaniumSteel")
    ts = n.new("ShaderNodeTexImage"); ts.image = _load_packed("burj_spire_albedo.png", "sRGB")
    l.new(ts.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.84
    bsdf.inputs["Roughness"].default_value = 0.24
    mats["TitaniumSteel"] = mat

    # 4. Warm Arabian Travertine Stone Podium & Base Plaza
    mat, n, l, bsdf = _new_mat("BURJ_PodiumStone")
    tp = n.new("ShaderNodeTexImage"); tp.image = _load_packed("burj_podium_albedo.png", "sRGB")
    l.new(tp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.78
    mats["PodiumStone"] = mat

    # 5. Turquoise Reflecting Pool Basin at Podium Edge
    mat, n, l, bsdf = _new_mat("BURJ_FountainWater")
    bsdf.inputs["Base Color"].default_value = (0.12, 0.56, 0.68, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.10
    bsdf.inputs["Roughness"].default_value = 0.08
    mats["FountainWater"] = mat

    # 6. Warm Champagne-White Architectural Accent Lighting & Spire Rings
    mat, n, l, bsdf = _new_mat("BURJ_CrownLight")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.96, 0.86, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.92, 0.72, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 1.6
    mats["CrownLight"] = mat

    return mats


def _add_extruded_ring(bm, pts_2d, z0, z1, mat_wall, mat_cap, uv_scale_u=0.05, uv_scale_v=0.036, smooth_wall=True):
    """Extrude a 2D closed polygon from z0 to z1 with clean cylindrical/architectural UVs + flat cap."""
    uv_layer = bm.loops.layers.uv.verify()
    n = len(pts_2d)
    bot = [bm.verts.new((x, y, z0)) for (x, y) in pts_2d]
    top = [bm.verts.new((x, y, z1)) for (x, y) in pts_2d]

    s_accum = [0.0]
    for i in range(n):
        x0, y0 = pts_2d[i]
        x1, y1 = pts_2d[(i + 1) % n]
        s_accum.append(s_accum[-1] + math.hypot(x1 - x0, y1 - y0))

    v0 = z0 * uv_scale_v
    v1 = z1 * uv_scale_v

    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new([bot[i], bot[j], top[j], top[i]])
        f.material_index = mat_wall
        f.smooth = smooth_wall
        u0 = s_accum[i] * uv_scale_u
        u1 = s_accum[i + 1] * uv_scale_u
        f.loops[0][uv_layer].uv = (u0, v0)
        f.loops[1][uv_layer].uv = (u1, v0)
        f.loops[2][uv_layer].uv = (u1, v1)
        f.loops[3][uv_layer].uv = (u0, v1)

    # Top setback roof terrace cap (with bright metallic coping!)
    ft = bm.faces.new(top)
    ft.material_index = mat_cap
    ft.smooth = False
    for lp in ft.loops:
        co = lp.vert.co
        lp[uv_layer].uv = (co.x * 0.04, co.y * 0.04)

    return bot, top


def _make_rounded_lobe_polygon(wing_ang_rad, inner_r, outer_r, half_w, nose_segs=10):
    """Build one sculpted Burj Khalifa rounded petal/lobe extending radially along wing_ang_rad.

    Burj Khalifa's signature silhouette comes from stepped semi-circular bulbous wing tips!
    """
    ux, uy = math.cos(wing_ang_rad), math.sin(wing_ang_rad)
    px, py = -uy, ux  # left perpendicular
    pts = []
    # Base inner right corner -> outer right flank -> rounded semicircular nose -> outer left flank -> inner left
    nose_cx = ux * max(inner_r + 1.0, outer_r - half_w)
    nose_cy = uy * max(inner_r + 1.0, outer_r - half_w)

    pts.append((ux * inner_r - px * half_w, uy * inner_r - py * half_w))
    for k in range(nose_segs + 1):
        # Sweep from -90 deg (right flank) around 0 deg (tip) to +90 deg (left flank)
        a = -math.pi * 0.5 + math.pi * (k / nose_segs)
        ca, sa = math.cos(a), math.sin(a)
        x = nose_cx + (ux * ca + px * sa) * half_w
        y = nose_cy + (uy * ca + py * sa) * half_w
        pts.append((x, y))
    pts.append((ux * inner_r + px * half_w, uy * inner_r + py * half_w))
    return pts


def _add_tapered_prism(bm, z0, z1, r0, r1, segs, rot_offset, mat_wall, mat_cap, uv_scale_u=0.05, uv_scale_v=0.036):
    """Add a vertical tapered cylinder/hexagonal core segment with clean UVs."""
    uv_layer = bm.loops.layers.uv.verify()
    bot, top = [], []
    for i in range(segs):
        a = rot_offset + 2.0 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        bot.append(bm.verts.new((ca * r0, sa * r0, z0)))
        top.append(bm.verts.new((ca * r1, sa * r1, z1)))

    v0 = z0 * uv_scale_v
    v1 = z1 * uv_scale_v
    perim = 2.0 * math.pi * max(0.5, 0.5 * (r0 + r1))
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([bot[i], bot[j], top[j], top[i]])
        f.material_index = mat_wall
        f.smooth = segs >= 10
        u0 = (i / segs) * perim * uv_scale_u
        u1 = ((i + 1) / segs) * perim * uv_scale_u
        f.loops[0][uv_layer].uv = (u0, v0)
        f.loops[1][uv_layer].uv = (u1, v0)
        f.loops[2][uv_layer].uv = (u1, v1)
        f.loops[3][uv_layer].uv = (u0, v1)

    if r1 > 0.08:
        ft = bm.faces.new(top)
        ft.material_index = mat_cap
        for lp in ft.loops:
            lp[uv_layer].uv = (lp.vert.co.x * 0.05, lp.vert.co.y * 0.05)


def build_burj_khalifa_mesh(mats, collection):
    """Construct the iconic 828.0m Burj Khalifa with authentic spiraling setbacks, fluted lobes,
    mechanical bands, podium terraces, and gleaming telescopic steel spire."""
    mat_names = [
        "CurtainGlass",   # 0
        "Mechanical",     # 1
        "TitaniumSteel",  # 2
        "PodiumStone",    # 3
        "FountainWater",  # 4
        "CrownLight",     # 5
    ]
    mat_list = [mats[k] for k in mat_names]
    M = {k: i for i, k in enumerate(mat_names)}

    bm = bmesh.new()

    # Exact calibrated real-world Y-wing angles in Blender (+X=East, +Y=North):
    # Azimuths 65°, 185°, 305° -> Blender radians (90° - az)
    WING_ANGLES = [
        math.radians(90.0 - 65.0),   # Wing A (ENE, toward Dubai Mall)
        math.radians(90.0 - 185.0),  # Wing B (S, toward Dubai Fountain Lake)
        math.radians(90.0 - 305.0),  # Wing C (WNW, toward Sheikh Zayed Rd)
    ]

    # =========================================================================
    # 1. GRAND SCULPTED PODIUM & BASE PLAZA (Z = -12m..24m)
    #    Hugs the real Y-footprint cleanly so real Dubai Fountain Lake & Burj Park satellite terrain stay visible!
    # =========================================================================
    # Deep central foundation plinth extending to Z = -12m so tower seats cleanly on sloped Terrarium DEM!
    _add_tapered_prism(bm, -12.0, 4.5, 52.0, 48.0, 18, WING_ANGLES[0], M["PodiumStone"], M["PodiumStone"], 0.03, 0.05)
    # Three grand curved travertine & glass Armani Hotel podium lobes hugging the Y-wings (Z = -12m..24m)
    for ang in WING_ANGLES:
        p_lobe = _make_rounded_lobe_polygon(ang, 10.0, 81.0, 20.5, nose_segs=10)
        _add_extruded_ring(bm, p_lobe, -12.0, 14.5, M["PodiumStone"], M["TitaniumSteel"], 0.04, 0.05)
        p_upper = _make_rounded_lobe_polygon(ang, 10.0, 76.0, 17.5, nose_segs=10)
        _add_extruded_ring(bm, p_upper, 14.0, 24.5, M["CurtainGlass"], M["TitaniumSteel"], 0.045, 0.04)

    # =========================================================================
    # 2. CENTRAL HEXAGONAL BUTTRESSED CORE (Z = -10m..585m)
    #    Gradually tapers from R=19.5m at base to R=11.0m at Level 156 (585m)!
    # =========================================================================
    core_segments = [
        (-10.0, 160.0, 19.5, 18.5),
        (160.0, 320.0, 18.5, 16.5),
        (320.0, 460.0, 16.5, 14.0),
        (460.0, 585.0, 14.0, 10.8),
    ]
    for z0, z1, r0, r1 in core_segments:
        _add_tapered_prism(bm, z0, z1, r0, r1, 6, WING_ANGLES[0] + math.pi / 6.0, M["CurtainGlass"], M["TitaniumSteel"])

    # =========================================================================
    # 3. THREE SPIRALING Y-WINGS WITH STEPPED SEMI-CIRCULAR BULBOUS LOBES!
    #    Burj Khalifa's unmistakable silhouette: each wing consists of 7 nested
    #    lobed bays (outermost tip -> inner core buttress) that step back in a
    #    counter-clockwise spiral (Wing A -> Wing B -> Wing C) all the way up to 585m!
    # =========================================================================
    # For each wing, define the 8 nested stepped lobes: (outer_radius_m, half_width_m, top_height_m)
    # Notice the counter-clockwise spiraling phase shift (+18m / +36m between wings!)
    wing_lobe_schedules = [
        # Wing A (ENE): sheds earliest in each spiral cycle
        [
            (72.0, 14.2, 68.0),
            (63.5, 13.8, 128.0),
            (55.0, 13.2, 192.0),
            (46.5, 12.6, 260.0),
            (38.5, 11.8, 336.0),
            (31.2, 10.8, 412.0),
            (24.8, 9.6, 488.0),
            (19.2, 8.2, 558.0),
        ],
        # Wing B (South, facing Dubai Fountain): second in spiral (+22m higher per tier!)
        [
            (72.0, 14.2, 90.0),
            (63.5, 13.8, 150.0),
            (55.0, 13.2, 214.0),
            (46.5, 12.6, 286.0),
            (38.5, 11.8, 362.0),
            (31.2, 10.8, 438.0),
            (24.8, 9.6, 514.0),
            (19.2, 8.2, 574.0),
        ],
        # Wing C (WNW, facing Sheikh Zayed Rd): highest in each spiral cycle (+44m!)
        [
            (72.0, 14.2, 110.0),
            (63.5, 13.8, 172.0),
            (55.0, 13.2, 238.0),
            (46.5, 12.6, 312.0),
            (38.5, 11.8, 388.0),
            (31.2, 10.8, 464.0),
            (24.8, 9.6, 538.0),
            (19.2, 8.2, 588.0),
        ],
    ]

    # Iconic recessed dark mechanical equipment floors spanning the entire active footprint
    MECH_BANDS = [
        (62.0, 68.0),
        (146.0, 154.0),
        (262.0, 271.0),
        (386.0, 396.0),
        (488.0, 498.0),
        (562.0, 571.0),
    ]

    for w_idx, ang in enumerate(WING_ANGLES):
        schedule = wing_lobe_schedules[w_idx]
        # Build each stepped lobe column from Z = 0 up to its exact setback terrace height!
        # Plus subtle flanking side-shoulder lobes for that rich multi-fluted Burj silhouette!
        for l_idx, (r_out, hw, z_top) in enumerate(schedule):
            # Inner attachment pulls into the hexagonal core so zero gaps occur
            r_in = 8.0
            poly = _make_rounded_lobe_polygon(ang, r_in, r_out, hw, nose_segs=10)
            # Slice vertically whenever a mechanical band intersects this lobe!
            cuts = [0.0]
            for mz0, mz1 in MECH_BANDS:
                if mz0 < z_top - 4.0:
                    cuts.append(mz0)
                    if mz1 < z_top - 2.0:
                        cuts.append(mz1)
            cuts.append(z_top)
            cuts = sorted(set(cuts))

            for k in range(len(cuts) - 1):
                za, zb = cuts[k], cuts[k + 1]
                is_mech = any(abs(za - mz0) < 0.5 and abs(zb - mz1) < 0.5 for (mz0, mz1) in MECH_BANDS)
                mat_w = M["Mechanical"] if is_mech else M["CurtainGlass"]
                _add_extruded_ring(bm, poly, za, zb, mat_w, M["TitaniumSteel"], 0.055, 0.038, smooth_wall=True)

            # Bright titanium setback terrace parapet ring + warm night uplight lip at each setback crown!
            parapet_poly = _make_rounded_lobe_polygon(ang, max(r_in, r_out - hw * 1.45), r_out + 0.55, hw + 0.45, nose_segs=10)
            _add_extruded_ring(bm, parapet_poly, z_top - 1.4, z_top + 0.9, M["TitaniumSteel"], M["TitaniumSteel"], 0.05, 0.05)
            # Subtle champagne-white crown LED uplight accent line on every setback terrace!
            light_poly = _make_rounded_lobe_polygon(ang, max(r_in, r_out - hw * 1.35), r_out + 0.7, hw + 0.55, nose_segs=10)
            _add_extruded_ring(bm, light_poly, z_top + 0.55, z_top + 1.15, M["CrownLight"], M["TitaniumSteel"], 0.05, 0.05)

            # Add flanking stepped side-flute shoulders on lower 5 tiers (captures SOM's scalloped petals!)
            if l_idx <= 4:
                for side_sgn in (-1.0, 1.0):
                    sh_ang = ang + side_sgn * 0.24
                    sh_r = r_out * 0.74
                    sh_hw = hw * 0.56
                    sh_top = z_top - 12.0
                    if sh_top > 32.0:
                        sh_poly = _make_rounded_lobe_polygon(sh_ang, 10.0, sh_r, sh_hw, nose_segs=8)
                        _add_extruded_ring(bm, sh_poly, 0.0, sh_top, M["CurtainGlass"], M["TitaniumSteel"], 0.055, 0.038)

    # =========================================================================
    # 4. UPPER LANTERN & ICONIC 243-METER TELESCOPIC STAINLESS-STEEL SPIRE (Z = 585m..828.0m)
    # =========================================================================
    # Tier 1: Glazed upper communication & corporate suites lantern (585m -> 624m)
    _add_tapered_prism(bm, 584.0, 610.0, 10.6, 8.6, 12, WING_ANGLES[0], M["CurtainGlass"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 610.0, 612.2, 9.0, 9.0, 12, WING_ANGLES[0], M["CrownLight"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 612.0, 638.0, 8.4, 6.4, 12, WING_ANGLES[0], M["CurtainGlass"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 638.0, 640.5, 6.9, 6.9, 12, WING_ANGLES[0], M["CrownLight"], M["TitaniumSteel"])

    # Tier 2: Sculpted tapered brushed-titanium lower spire (640m -> 702m)
    _add_tapered_prism(bm, 640.0, 672.0, 6.0, 4.4, 12, 0.0, M["TitaniumSteel"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 672.0, 674.0, 4.8, 4.8, 12, 0.0, M["CrownLight"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 674.0, 712.0, 4.2, 2.8, 12, 0.0, M["TitaniumSteel"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 712.0, 714.0, 3.2, 3.2, 12, 0.0, M["CrownLight"], M["TitaniumSteel"])

    # Tier 3: Iconic telescopic upper needle spire reaching EXACT 828.0 m!
    _add_tapered_prism(bm, 714.0, 756.0, 2.6, 1.55, 10, 0.0, M["TitaniumSteel"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 756.0, 757.8, 1.9, 1.9, 10, 0.0, M["CrownLight"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 757.5, 800.0, 1.45, 0.72, 8, 0.0, M["TitaniumSteel"], M["TitaniumSteel"])
    _add_tapered_prism(bm, 800.0, 828.0, 0.68, 0.16, 8, 0.0, M["TitaniumSteel"], M["CrownLight"])

    # Sleek tapered stainless-steel fins hugging the upper lantern transition (Z=585..640m)
    for ang in WING_ANGLES:
        p = _make_rounded_lobe_polygon(ang, 3.2, 8.2, 0.75, nose_segs=4)
        _add_extruded_ring(bm, p, 585.0, 634.0, M["TitaniumSteel"], M["TitaniumSteel"])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Burj_Khalifa_828m")
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("Burj_Khalifa_828m", mesh)
    collection.objects.link(obj)
    obj["landmarkId"] = "burj_khalifa"
    obj["heightM"] = 828.0
    obj["lat"] = 25.197197
    obj["lon"] = 55.274376
    return obj


def compute_scene_stats():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    meshes, tris = 0, 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        meshes += 1
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        ev.to_mesh_clear()
    return meshes, tris


def export_burj_glb(out_glb):
    out_glb = Path(out_glb)
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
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


def render_qa_views(render_dir):
    scene = bpy.context.scene
    qa_col = ensure_collection("QA_Studio")
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 1440
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.get("BURJ_QA_World") or bpy.data.worlds.new("BURJ_QA_World")
    scene.world = world
    world.use_nodes = True
    wn, wl = world.node_tree.nodes, world.node_tree.links
    wn.clear()
    w_out = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.095
    sky = wn.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            continue
    for attr, val in (("sun_disc", True), ("sun_elevation", math.radians(24.0)), ("sun_rotation", math.radians(125.0))):
        if hasattr(sky, attr):
            try:
                setattr(sky, attr, val)
            except Exception:
                pass
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.6
    sun_data.color = (1.0, 0.94, 0.85)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(64.0), math.radians(8.0), math.radians(38.0))
    qa_col.objects.link(sun_obj)

    # QA ground plaza (NOT exported!)
    bpy.ops.mesh.primitive_plane_add(size=4000.0, location=(0.0, 0.0, -0.05))
    gnd = bpy.context.active_object
    gnd.name = "QA_Ground"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_SandMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.58, 0.54, 0.46, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("QA_Camera")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 15000.0
    cam_obj = bpy.data.objects.new("QA_Camera", cam_data)
    qa_col.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_from(pos, target, lens=38.0, res=(1200, 1440), ortho_scale=None):
        scene.render.resolution_x, scene.render.resolution_y = res
        cam_obj.location = Vector(pos)
        direction = Vector(target) - Vector(pos)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        if ortho_scale is not None:
            cam_data.type = "ORTHO"
            cam_data.ortho_scale = ortho_scale
        else:
            cam_data.type = "PERSP"
            cam_data.lens = lens

    render_dir = Path(render_dir)
    render_dir.mkdir(parents=True, exist_ok=True)
    shots = [
        # 1. Full Iconic 828m Portrait Hero View from South-East (Dubai Fountain side!)
        ("01_burj_full_hero_se.png", (520.0, -760.0, 220.0), (0.0, 0.0, 405.0), 38.0, (1080, 1440), None),
        # 2. Dramatic Low-Angle Upward Architectural Shot from Base Plaza
        ("02_burj_upward_dramatic.png", (-210.0, -240.0, 28.0), (0.0, 0.0, 380.0), 26.0, (1080, 1440), None),
        # 3. High-Altitude Cockpit Flyby View of Spiraling Setbacks & Telescopic Spire
        ("03_burj_spire_flyby.png", (280.0, 340.0, 620.0), (0.0, 0.0, 520.0), 36.0, (1440, 960), None),
        # 4. Top-Down Orthographic Plan (1:1 verification of exact Y-wing azimuths 65°/185°/305°!)
        ("04_burj_topdown_y_plan.png", (0.0, 0.0, 1400.0), (0.0, 0.0, 0.0), 35.0, (1024, 1024), 230.0),
    ]
    out_paths = []
    for fname, pos, tgt, lens, res, ortho in shots:
        look_from(pos, tgt, lens=lens, res=res, ortho_scale=ortho)
        p = render_dir / fname
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        out_paths.append(str(p))
    return out_paths


def build_all(render_dir=None):
    clear_current_scene()
    col = ensure_collection("Burj_Khalifa")
    mats = build_burj_materials()
    obj = build_burj_khalifa_mesh(mats, col)
    meshes, tris = compute_scene_stats()

    # 1. Export pure Draco GLB BEFORE QA studio!
    glb_path = PROJECT_ROOT / "model" / "Burj_Khalifa_hq.glb"
    export_burj_glb(glb_path)
    glb_size = glb_path.stat().st_size

    # 2. Save clean .blend file
    blend_path = PROJECT_ROOT / "burj_khalifa_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 3. Sync copies to C:\Users\shane\Documents\3D_models
    if EXTERNAL_MODELS_DIR.exists():
        shutil.copy2(glb_path, EXTERNAL_MODELS_DIR / glb_path.name)
        shutil.copy2(blend_path, EXTERNAL_MODELS_DIR / blend_path.name)

    renders = render_qa_views(render_dir) if render_dir else []
    return {
        "meshes": meshes,
        "triangles": tris,
        "height_m": 828.0,
        "glb_path": str(glb_path),
        "glb_size_kb": round(glb_size / 1024.0, 1),
        "blend_path": str(blend_path),
        "synced_3d_models": EXTERNAL_MODELS_DIR.exists(),
        "renders": renders,
    }


if __name__ == "__main__":
    print(build_all())
