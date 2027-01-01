"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Dubai International Airport Terminal Complex (OMDB / DXB).

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Export order:
  1. Generate textures & build pure architecture (Concourses A/B/C/D + 87m ATC Tower + T3/T1/T2 + Emirates Hangars + 84 Jet Bridges)
  2. Export Draco GLB to model/OMDB_DXB_hq.glb & sync copy to C:/Users/shane/Documents/3D_models/
  3. Save clean omdb_dxb_hq.blend & sync copy to C:/Users/shane/Documents/3D_models/
  4. Add Dubai desert golden-afternoon QA studio & render 6 multi-angle QA views!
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
from materials import build_dxb_materials
from dxb_concourses import build_dxb_concourses
from dxb_landside_and_north import build_dxb_landside_and_north
from dxb_jetbridges import build_dxb_jetbridges


def clear_current_scene():
    """MCP-safe scene cleanup (removes objects, collections, orphaned datablocks without unloading addons)."""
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


def export_dxb_glb(out_glb):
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
    """Add Dubai golden-afternoon desert sky & concrete apron ground (QA only, NOT exported!),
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
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.get("DXB_QA_World") or bpy.data.worlds.new("DXB_QA_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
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
    for attr, val in (
        ("sun_disc", True),
        ("sun_elevation", math.radians(28.0)),
        ("sun_rotation", math.radians(135.0)),
        ("air_density", 1.15),
        ("dust_density", 1.35),
    ):
        if hasattr(sky, attr):
            try:
                setattr(sky, attr, val)
            except Exception:
                pass
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.4
    sun_data.color = (1.0, 0.94, 0.84)
    sun_data.angle = math.radians(1.0)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(60.0), math.radians(10.0), math.radians(42.0))
    qa_col.objects.link(sun_obj)

    # Poured concrete apron ground plane for QA renders only (NOT exported!)
    bpy.ops.mesh.primitive_plane_add(size=7500.0, location=(-400.0, 0.0, -0.08))
    gnd = bpy.context.active_object
    gnd.name = "QA_ApronGround"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.44, 0.42, 0.37, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("QA_Camera")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 15000.0
    cam_obj = bpy.data.objects.new("QA_Camera", cam_data)
    qa_col.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_from(pos, target, lens=34.0, ortho_scale=None):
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
        # 1. Hero Aerial Overview of Concourses A, B, C, 87m ATC Tower & Terminal 3 Forecourt
        ("01_dxb_aerial_hero.png", (760.0, 480.0, 520.0), (-260.0, -340.0, 22.0), 32.0, None),
        # 2. Concourse B + 87m DXB ATC Control Tower Airside 3/4 Hero Shot
        ("02_concourse_b_tower_hero.png", (-240.0, 120.0, 145.0), (-645.0, -280.0, 42.0), 34.0, None),
        # 3. Concourse A Dedicated A380 Satellite Close-Up (double-deck bridges & titanium wing roof!)
        ("03_concourse_a_a380_closeup.png", (1480.0, -45.0, 95.0), (1010.0, -270.0, 24.0), 36.0, None),
        # 4. Terminal 3 Landside Forecourt, Oval Viaduct, Emirates Canopy & Shaded Car Park
        ("04_terminal3_landside_hero.png", (420.0, -1180.0, 210.0), (-140.0, -760.0, 18.0), 34.0, None),
        # 5. Pilot Apron Eye-Level View along Concourse B & A380 Double-Deck Jet Bridges
        ("05_pilot_apron_closeup.png", (85.0, -175.0, 18.0), (-220.0, -310.0, 22.0), 36.0, None),
        # 6. Full Orthographic Top-Down Plan (direct 1:1 check against Esri satellite map!)
        ("06_topdown_plan.png", (-580.0, -380.0, 4200.0), (-580.0, -380.0, 0.0), 35.0, 4400.0),
    ]

    rendered = []
    for fname, pos, tgt, lens, ortho in shots:
        look_from(pos, tgt, lens=lens, ortho_scale=ortho)
        out_p = render_dir / fname
        scene.render.filepath = str(out_p)
        bpy.ops.render.render(write_still=True)
        rendered.append(str(out_p))

    return rendered


def build_all(render_dir=None):
    clear_current_scene()

    root_col = ensure_collection("OMDB_Dubai_International")
    mats = build_dxb_materials()

    conc_obj, gate_specs = build_dxb_concourses(mats, root_col)
    land_obj = build_dxb_landside_and_north(mats, root_col)
    jb_obj, gate_count = build_dxb_jetbridges(mats, root_col, gate_specs)

    conc_obj["airportIcao"] = "OMDB"
    conc_obj["terminal"] = "DXB_Complex"
    conc_obj["anchorLat"] = 25.2500
    conc_obj["anchorLon"] = 55.3650
    conc_obj["headingDeg"] = 31.513

    meshes, tris = compute_scene_stats()

    # 1. Export PURE architecture Draco GLB BEFORE adding QA studio!
    glb_path = PROJECT_ROOT / "model" / "OMDB_DXB_hq.glb"
    export_dxb_glb(glb_path)
    glb_size = glb_path.stat().st_size

    # 2. Save clean .blend file in workspace root
    blend_path = PROJECT_ROOT / "omdb_dxb_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 3. Sync copies to user's C:\Users\shane\Documents\3D_models folder!
    if EXTERNAL_MODELS_DIR.exists():
        shutil.copy2(glb_path, EXTERNAL_MODELS_DIR / glb_path.name)
        shutil.copy2(blend_path, EXTERNAL_MODELS_DIR / blend_path.name)

    # 4. Render 6 multi-angle QA shots
    renders = []
    if render_dir is not None:
        renders = setup_qa_environment_and_cameras(render_dir)

    return {
        "meshes": meshes,
        "triangles": tris,
        "gate_count": gate_count,
        "glb_path": str(glb_path),
        "glb_size_kb": round(glb_size / 1024.0, 1),
        "blend_path": str(blend_path),
        "synced_3d_models": EXTERNAL_MODELS_DIR.exists(),
        "renders": renders,
    }


if __name__ == "__main__":
    print(build_all())
