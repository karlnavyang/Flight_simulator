"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Singapore Changi International Airport (WSSS / SIN — Jewel Changi + T1/T2/T3/T4 + 78m ATC Tower).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Export order:
  1. Build pure architecture:
     - Moshe Safdie's Jewel Changi toroidal diagrid glass dome + 40m Rain Vortex + Shiseido Forest Valley
     - Iconic 78m Changi Twin-Saucer ATC Control Tower + Skytrain elevated viaducts + Airport Boulevard rain trees
     - Terminals 1, 2, 3 (SOM butterfly-louver roof), Terminal 4, Crowne Plaza Hotel & SIA Engineering Hangars
     - 107 Contact Boarding Jet Bridges (including A380 twin bridges)
  2. Set 3D Viewport clip_start=1.0, clip_end=25000.0
  3. Export Draco GLB to model/WSSS_SIN_hq.glb & sync copy to C:/Users/shane/Documents/3D_models/
  4. Save clean wsss_sin_hq.blend & sync copy to C:/Users/shane/Documents/3D_models/
  5. Add tropical Singapore afternoon QA studio & render 6 multi-angle QA views!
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
from materials import build_sin_materials
from sin_jewel_and_tower import build_sin_jewel_and_tower
from sin_terminals import build_sin_terminals
from sin_jetbridges import build_sin_jetbridges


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


def export_sin_glb(out_glb):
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


def setup_qa_environment_and_cameras(render_dir):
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
    scene.view_settings.exposure = -0.32

    world = bpy.data.worlds.get("SIN_QA_World") or bpy.data.worlds.new("SIN_QA_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    w_out = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.11
    sky = wn.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            pass
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = math.radians(33.0)
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = math.radians(140.0)
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("SIN_QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.96, 0.89)
    sun_data.angle = math.radians(1.2)
    sun_obj = bpy.data.objects.new("SIN_QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(50.0), math.radians(8.0), math.radians(140.0))
    qa_col.objects.link(sun_obj)

    bpy.ops.mesh.primitive_plane_add(size=7500.0, location=(100.0, -400.0, -0.05))
    gnd = bpy.context.active_object
    gnd.name = "QA_ConcreteApron"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.44, 0.45, 0.44, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    gnd.data.materials.append(gmat)

    views = [
        ("01_jewel_atc_hero.png", (-240.0, -560.0, 195.0), (0.0, -45.0, 26.0), 38.0),
        ("02_jewel_rain_vortex_closeup.png", (155.0, -195.0, 118.0), (0.0, 0.0, 22.0), 42.0),
        ("03_changi_overview_south.png", (-780.0, -1720.0, 620.0), (40.0, -320.0, 20.0), 34.0),
        ("04_t1_t3_t2_north_view.png", (760.0, 1180.0, 480.0), (0.0, -180.0, 20.0), 34.0),
        ("05_atc_tower_boulevard.png", (150.0, -440.0, 96.0), (0.0, -218.0, 48.0), 46.0),
        ("06_top_plan_changi.png", (40.0, -520.0, 2850.0), (40.0, -520.0, 0.0), 30.0),
    ]

    render_dir = Path(render_dir)
    render_dir.mkdir(parents=True, exist_ok=True)
    rendered = []
    for fname, loc, target, lens in views:
        cam_data = bpy.data.cameras.new(f"Cam_{fname}")
        cam_data.lens = lens
        cam_data.clip_start = 1.0
        cam_data.clip_end = 15000.0
        cam_obj = bpy.data.objects.new(f"Cam_{fname}", cam_data)
        cam_obj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        qa_col.objects.link(cam_obj)
        scene.camera = cam_obj
        out_path = str(render_dir / fname)
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        rendered.append(out_path)
    return rendered


def build_all(render_dir=None):
    clear_current_scene()
    col = ensure_collection("WSSS_SIN_Airport")
    mats, m_idx = build_sin_materials()

    jewel_obj = build_sin_jewel_and_tower(mats, m_idx, col)
    term_obj = build_sin_terminals(mats, m_idx, col)
    jb_obj, gate_count = build_sin_jetbridges(mats, m_idx, col)

    set_large_viewport_clip()
    meshes, tris = compute_scene_stats()

    # 1. Export pure Draco GLB (BEFORE QA studio!)
    glb_path = PROJECT_ROOT / "model" / "WSSS_SIN_hq.glb"
    export_sin_glb(glb_path)

    # 2. Save clean .blend file (with 25km viewport clip!)
    blend_path = PROJECT_ROOT / "wsss_sin_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 3. Sync copies to C:\Users\shane\Documents\3D_models\
    EXTERNAL_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(glb_path, EXTERNAL_MODELS_DIR / glb_path.name)
    shutil.copy2(blend_path, EXTERNAL_MODELS_DIR / blend_path.name)

    rendered = []
    if render_dir:
        rendered = setup_qa_environment_and_cameras(render_dir)

    return {
        "meshes": meshes,
        "tris": tris,
        "gates": gate_count,
        "glb_path": str(glb_path),
        "glb_bytes": glb_path.stat().st_size,
        "blend_path": str(blend_path),
        "blend_bytes": blend_path.stat().st_size,
        "external_synced": str(EXTERNAL_MODELS_DIR),
        "renders": rendered,
    }


if __name__ == "__main__":
    print(build_all())
