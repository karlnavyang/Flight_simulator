"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Kunming Changshui International Airport (ZPPP / KMG — "七彩云南" T1 + S1 Satellite + 99.5m ATC Tower).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
"""

import math
import shutil
import sys
from pathlib import Path
import bpy
from mathutils import Vector

THIS_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = THIS_DIR.parents[2]
EXTERNAL_MODELS_DIR = Path(r"C:\Users\shane\Documents\3D_models")

if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from geometry_utils import ensure_collection
from materials import build_zppp_materials
from kmg_t1_terminal import build_kmg_t1_terminal
from kmg_s1_and_tower import build_kmg_s1_and_tower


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


def set_large_viewport_clip():
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        space.clip_start = 1.0
                        space.clip_end = 25000.0


def compute_scene_stats():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    meshes = 0
    tris = 0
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


def export_glb(out_glb):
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


def setup_qa_and_render(render_dir):
    scene = bpy.context.scene
    qa_col = ensure_collection("QA_Studio")

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.get("ZPPP_QA_World") or bpy.data.worlds.new("ZPPP_QA_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    w_out = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.14
    sky = wn.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            pass
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = math.radians(36.0)
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = math.radians(135.0)
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("ZPPP_QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.96, 0.89)
    sun_data.angle = math.radians(1.2)
    sun_obj = bpy.data.objects.new("ZPPP_QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(46.0), math.radians(10.0), math.radians(135.0))
    qa_col.objects.link(sun_obj)

    bpy.ops.mesh.primitive_plane_add(size=10000.0, location=(0.0, 800.0, -0.15))
    gnd = bpy.context.active_object
    gnd.name = "QA_ConcreteApron"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.44, 0.45, 0.43, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    gnd.data.materials.append(gmat)

    views = [
        ("01_t1_hero_landside.png", (380.0, -640.0, 210.0), (0.0, 110.0, 24.0), 34.0),
        ("02_t1_ribbons_skylights.png", (-265.0, -265.0, 115.0), (20.0, 55.0, 26.0), 36.0),
        ("03_t1_airside_piers_atc.png", (560.0, 1100.0, 245.0), (0.0, 520.0, 28.0), 34.0),
        ("04_t1_top_symmetry.png", (0.0, 260.0, 1950.0), (0.0, 260.0, 0.0), 36.0),
        ("05_full_kmg_panorama.png", (1180.0, -680.0, 720.0), (0.0, 760.0, 25.0), 32.0),
        ("06_top_plan_kmg.png", (0.0, 760.0, 3900.0), (0.0, 760.0, 0.0), 30.0),
    ]

    render_dir = Path(render_dir)
    render_dir.mkdir(parents=True, exist_ok=True)
    rendered = []

    cam_data = bpy.data.cameras.new("ZPPP_QA_Cam")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 25000.0
    cam_obj = bpy.data.objects.new("ZPPP_QA_Cam", cam_data)
    qa_col.objects.link(cam_obj)
    scene.camera = cam_obj

    for fname, loc, tgt, lens in views:
        cam_obj.location = Vector(loc)
        direction = Vector(tgt) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        cam_data.lens = lens
        out_p = render_dir / fname
        scene.render.filepath = str(out_p)
        bpy.ops.render.render(write_still=True)
        rendered.append(str(out_p))

    return rendered


def run_build(render_dir):
    clear_current_scene()
    set_large_viewport_clip()
    root_col = ensure_collection("ZPPP_Kunming_Changshui")

    mat_list, mat_idx = build_zppp_materials()
    build_kmg_t1_terminal(mat_list, mat_idx, root_col)
    build_kmg_s1_and_tower(mat_list, mat_idx, root_col)

    meshes, tris = compute_scene_stats()

    # Export pure Draco GLB and save clean .blend BEFORE adding QA studio ground/lights
    out_glb = PROJECT_ROOT / "model" / "ZPPP_KMG_hq.glb"
    export_glb(out_glb)
    glb_kb = out_glb.stat().st_size / 1024.0

    blend_path = PROJECT_ROOT / "zppp_kmg_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    blend_kb = blend_path.stat().st_size / 1024.0

    # Copy backups to C:\Users\shane\Documents\3D_models
    EXTERNAL_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out_glb, EXTERNAL_MODELS_DIR / out_glb.name)
    shutil.copy2(blend_path, EXTERNAL_MODELS_DIR / blend_path.name)

    rendered = setup_qa_and_render(render_dir)
    return {
        "meshes": meshes,
        "tris": tris,
        "glb_path": str(out_glb),
        "glb_kb": round(glb_kb, 1),
        "blend_path": str(blend_path),
        "blend_kb": round(blend_kb, 1),
        "rendered": rendered,
    }
