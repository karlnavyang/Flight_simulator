"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Hong Kong International Airport Terminal Complex (VHHH / HKG, Chek Lap Kok).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Export order:
  1. Generate textures & build pure architecture:
     - Norman Foster Y-shaped Terminal 1 (11-vault East Hall, Central Concourse, NW & SW Y-wings)
     - World's longest 200m Airside Sky Bridge (天际走廊) + North Satellite Concourse (NSC)
     - Terminal 2 (8 undulating wave-wing vaults) + GTC/Airport Express + Viaducts + Regal Airport Hotel
     - Midfield Concourse (MFC) + 82m New & 70m Original ATC Towers
     - 3RS New T2 Concourse (North Reclaimed Island) + HAECO Hangars + HACTL Cargo
     - 104 Contact Jet Bridges (including A380 twin bridges)
  2. Set 3D Viewport clip_start=1.0, clip_end=25000.0 so full 4.5km island never clips in Blender!
  3. Export Draco GLB to model/VHHH_HKG_hq.glb & sync copy to C:/Users/shane/Documents/3D_models/
  4. Save clean vhhh_hkg_hq.blend & sync copy to C:/Users/shane/Documents/3D_models/
  5. Add Hong Kong coastal afternoon QA studio & render 6 multi-angle QA views!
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
from materials import build_hkg_materials
from hkg_t1_complex import build_hkg_t1_complex
from hkg_t2_midfield_3rs import build_hkg_t2_midfield_3rs
from hkg_jetbridges import build_hkg_jetbridges


def clear_current_scene():
    """MCP-safe scene cleanup (never unloads MCP addon)."""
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
    """Prevent 1000m default viewport clipping when inspecting the 4.5km HKIA island in Blender."""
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


def export_hkg_glb(out_glb):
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
    """Add Hong Kong coastal afternoon sky & concrete apron ground (QA only, NOT exported!),
    and render 6 multi-angle QA views!"""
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
    scene.view_settings.exposure = -0.30

    world = bpy.data.worlds.get("HKG_QA_World") or bpy.data.worlds.new("HKG_QA_World")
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
        sky.sun_elevation = math.radians(30.0)
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = math.radians(145.0)
    if hasattr(sky, "air_density"):
        sky.air_density = 1.25
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    # Warm Hong Kong coastal afternoon key sun
    sun_data = bpy.data.lights.new("HKG_QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.96, 0.89)
    sun_data.angle = math.radians(1.2)
    sun_obj = bpy.data.objects.new("HKG_QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(52.0), math.radians(10.0), math.radians(138.0))
    qa_col.objects.link(sun_obj)

    # Coastal concrete apron ground plane for crisp QA shadows
    bpy.ops.mesh.primitive_plane_add(size=8500.0, location=(-200.0, 200.0, -0.05))
    gnd = bpy.context.active_object
    gnd.name = "QA_ConcreteApron"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.44, 0.45, 0.46, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    gnd.data.materials.append(gmat)

    views = [
        ("01_hero_overview.png", (1950.0, -1420.0, 680.0), (520.0, -150.0, 20.0), 34.0),
        ("02_t1_y_wings_midfield.png", (-980.0, -980.0, 420.0), (260.0, -170.0, 20.0), 35.0),
        ("03_skybridge_nsc_closeup.png", (640.0, 460.0, 145.0), (1040.0, -35.0, 28.0), 42.0),
        ("04_t1_t2_gtc_landside.png", (2180.0, -760.0, 280.0), (1490.0, -180.0, 20.0), 38.0),
        ("05_midfield_atc_closeup.png", (-110.0, -760.0, 155.0), (-340.0, -210.0, 32.0), 40.0),
        ("06_top_plan_3rs.png", (180.0, 340.0, 3200.0), (180.0, 340.0, 0.0), 30.0),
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

    col = ensure_collection("VHHH_HKG_Airport")
    mats, m_idx = build_hkg_materials()

    t1_obj = build_hkg_t1_complex(mats, m_idx, col)
    t2_obj = build_hkg_t2_midfield_3rs(mats, m_idx, col)
    jb_obj, gate_count = build_hkg_jetbridges(mats, m_idx, col)

    set_large_viewport_clip()
    meshes, tris = compute_scene_stats()

    # 1. Export pure Draco GLB (BEFORE QA studio!)
    glb_path = PROJECT_ROOT / "model" / "VHHH_HKG_hq.glb"
    export_hkg_glb(glb_path)

    # 2. Save clean .blend file (with 25km viewport clip already configured!)
    blend_path = PROJECT_ROOT / "vhhh_hkg_hq.blend"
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
