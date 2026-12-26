"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Beijing Daxing International Airport Terminal (ZBAD 'Golden Phoenix').

MCP-SAFE: Never calls bpy.ops.wm.read_factory_settings().
Export order: Build pure architecture -> Export Draco GLB -> Save .blend -> Add QA studio/sky & render views.
"""

import math
import sys
from pathlib import Path
import bpy
from mathutils import Vector

THIS_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = THIS_DIR.parents[2]
if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from geometry_utils import ensure_collection
from materials import build_zbad_materials
from phoenix_shell import build_phoenix_terminal
from phoenix_landside import build_landside_and_viaducts
from phoenix_jetbridges import build_zbad_jetbridges


def clear_current_scene():
    """MCP-safe scene cleanup (removes objects, collections, and orphaned datablocks without unloading addons)."""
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


def export_zbad_glb(out_glb):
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
    """Add Beijing golden-afternoon sky, concrete apron ground (QA only, NOT exported!),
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

    world = bpy.data.worlds.get("ZBAD_QA_World") or bpy.data.worlds.new("ZBAD_QA_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    w_out = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.085
    sky = wn.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            continue
    for attr, val in (
        ("sun_disc", True),
        ("sun_elevation", math.radians(26.0)),
        ("sun_rotation", math.radians(142.0)),
        ("air_density", 1.15),
        ("dust_density", 1.05),
    ):
        if hasattr(sky, attr):
            try:
                setattr(sky, attr, val)
            except Exception:
                pass
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], w_out.inputs["Surface"])

    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.94, 0.84)
    sun_data.angle = math.radians(1.0)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(64.0), math.radians(8.0), math.radians(38.0))
    qa_col.objects.link(sun_obj)

    # Poured concrete apron ground plane for QA renders only (NOT exported!)
    bpy.ops.mesh.primitive_plane_add(size=4000.0, location=(0.0, 0.0, -0.05))
    gnd = bpy.context.active_object
    gnd.name = "QA_ApronGround"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.34, 0.34, 0.32, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("QA_Camera")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 10000.0
    cam_obj = bpy.data.objects.new("QA_Camera", cam_data)
    qa_col.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_from(pos, target, lens=35.0, ortho_scale=None):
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
        # 1. Iconic Full Starfish Aerial Overview from South-West
        ("01_aerial_starfish_sw.png", (-860.0, -880.0, 620.0), (15.0, 35.0, 18.0), 34.0, None),
        # 2. North Landside U-Shaped Viaduct Severing the North Arm + Parking Complexes Hero View
        ("02_north_landside_hero.png", (-520.0, 1180.0, 390.0), (0.0, 320.0, 18.0), 32.0, None),
        # 3. South-East International Pier C & Pier B Airside 3/4 Hero View
        ("03_airside_se_hero.png", (620.0, -760.0, 210.0), (35.0, -140.0, 16.0), 34.0, None),
        # 4. Pilot Apron Close-Up: Curved Golden Canopy, White Fascia, Glass Curtain & Jet Bridges!
        ("04_pilot_apron_closeup.png", (215.0, -490.0, 16.0), (35.0, -320.0, 18.0), 36.0, None),
        # 5. Departure Curbside Viaduct Close-Up under Soaring North Canopy & C-Columns!
        ("05_departure_curb_closeup.png", (-240.0, 365.0, 22.0), (-75.0, 215.0, 22.0), 32.0, None),
        # 6. Full Orthographic Top-Down Plan (direct comparison vs Z=14 satellite image!)
        ("06_topdown_plan.png", (0.0, 35.0, 2400.0), (0.0, 35.0, 0.0), 35.0, 1650.0),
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

    root_col = ensure_collection("ZBAD_GoldenPhoenix")
    mats = build_zbad_materials()

    term_obj, wall_info = build_phoenix_terminal(mats, root_col)
    land_obj = build_landside_and_viaducts(mats, root_col)
    jb_obj, gate_count = build_zbad_jetbridges(mats, root_col, wall_info=wall_info)

    term_obj["airportIcao"] = "ZBAD"
    term_obj["terminal"] = "GoldenPhoenix"
    term_obj["anchorLat"] = 39.50945
    term_obj["anchorLon"] = 116.41036
    term_obj["headingDeg"] = 353.1

    meshes, tris = compute_scene_stats()

    # 1. Export PURE architecture Draco GLB BEFORE adding QA studio!
    glb_path = PROJECT_ROOT / "model" / "ZBAD_Phoenix_hq.glb"
    export_zbad_glb(glb_path)
    glb_size = glb_path.stat().st_size

    # 2. Save clean .blend file in workspace root
    blend_path = PROJECT_ROOT / "zbad_phoenix_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 3. Render 6 multi-angle QA shots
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
        "renders": renders,
    }


if __name__ == "__main__":
    print(build_all())
