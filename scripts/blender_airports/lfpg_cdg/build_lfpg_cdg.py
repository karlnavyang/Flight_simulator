"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Paris Charles de Gaulle International Airport (LFPG / CDG — T1 Octopus + T3 + T2A-2G + TGV/Sheraton + Hall L/M + 4 ATC Towers).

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
from materials import build_cdg_materials
from cdg_t1_and_t3 import build_cdg_t1_and_t3
from cdg_t2_megacomplex import build_cdg_t2_megacomplex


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

    world = bpy.data.worlds.get("CDG_QA_World") or bpy.data.worlds.new("CDG_QA_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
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
            pass
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = math.radians(32.0)
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = math.radians(140.0)
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("CDG_QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.96, 0.90)
    sun_data.angle = math.radians(1.2)
    sun_obj = bpy.data.objects.new("CDG_QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(52.0), math.radians(8.0), math.radians(140.0))
    qa_col.objects.link(sun_obj)

    bpy.ops.mesh.primitive_plane_add(size=12000.0, location=(0.0, 400.0, -0.1))
    gnd = bpy.context.active_object
    gnd.name = "QA_ConcreteApron"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.43, 0.44, 0.43, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    gnd.data.materials.append(gmat)

    views = [
        ("01_t1_octopus_hero.png", (-2460.0, 740.0, 290.0), (-2046.0, 1228.0, 22.0), 36.0),
        ("02_t1_tubes_closeup.png", (-2140.0, 1080.0, 120.0), (-2046.0, 1228.0, 24.0), 42.0),
        ("03_t2_tgv_2e_2f_hero.png", (-260.0, -760.0, 280.0), (260.0, 0.0, 24.0), 34.0),
        ("04_t2_satellites_l_m.png", (1980.0, -760.0, 320.0), (1260.0, 0.0, 22.0), 34.0),
        ("05_full_cdg_panorama.png", (860.0, -1820.0, 960.0), (-360.0, 320.0, 20.0), 30.0),
        ("06_top_plan_cdg.png", (-240.0, 420.0, 5200.0), (-240.0, 420.0, 0.0), 28.0),
    ]

    render_dir = Path(render_dir)
    render_dir.mkdir(parents=True, exist_ok=True)
    rendered = []
    for fname, loc, target, lens in views:
        cam_data = bpy.data.cameras.new(f"Cam_{fname}")
        cam_data.lens = lens
        cam_data.clip_start = 1.0
        cam_data.clip_end = 25000.0
        cam_obj = bpy.data.objects.new(f"Cam_{fname}", cam_data)
        qa_col.objects.link(cam_obj)
        cam_obj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.camera = cam_obj
        out_path = render_dir / fname
        scene.render.filepath = str(out_path)
        bpy.ops.render.render(write_still=True)
        rendered.append(str(out_path))
    return rendered


def main(render_dir=None):
    clear_current_scene()
    arch_col = ensure_collection("LFPG_CDG_Architecture")
    mat_list, idx = build_cdg_materials()

    build_cdg_t1_and_t3(mat_list, idx, arch_col)
    build_cdg_t2_megacomplex(mat_list, idx, arch_col)
    set_large_viewport_clip()

    meshes, tris = compute_scene_stats()
    out_glb = PROJECT_ROOT / "model" / "LFPG_CDG_hq.glb"
    export_glb(out_glb)
    glb_bytes = out_glb.stat().st_size

    out_blend = PROJECT_ROOT / "lfpg_cdg_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend))
    blend_bytes = out_blend.stat().st_size

    EXTERNAL_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out_glb, EXTERNAL_MODELS_DIR / out_glb.name)
    shutil.copy2(out_blend, EXTERNAL_MODELS_DIR / out_blend.name)

    rendered = []
    if render_dir:
        rendered = setup_qa_and_render(render_dir)

    return {
        "meshes": meshes,
        "tris": tris,
        "glb": str(out_glb),
        "glb_bytes": glb_bytes,
        "blend": str(out_blend),
        "blend_bytes": blend_bytes,
        "rendered": rendered,
    }
