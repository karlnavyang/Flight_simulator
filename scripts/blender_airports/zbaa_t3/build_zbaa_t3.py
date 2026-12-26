"""Master Blender 5.2 build, export, and multi-angle QA render pipeline for
Beijing Capital International Airport Terminal 3 (ZBAA T3).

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
from materials import build_t3_materials
from t3_concourses import build_t3c, build_t3d, build_t3e
from t3_gtc_roads import build_gtc_and_roads
from t3_jetbridges import build_jetbridges_and_apron_props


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
    # Ensure unit scale is metric meters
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


def export_t3_glb(out_glb):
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
    """Add realistic Beijing golden-afternoon sky, ground concrete apron (for QA renders only),
    and render 5 multi-angle QA views!"""
    scene = bpy.context.scene
    qa_col = ensure_collection("QA_Studio")

    # Configure EEVEE for crisp architectural sunlight & soft shadows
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

    # Procedural physical sky world calibrated for realistic Beijing clear afternoon daylight!
    world = bpy.data.worlds.get("T3_QA_World") or bpy.data.worlds.new("T3_QA_World")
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
        ("sun_elevation", math.radians(24.0)),
        ("sun_rotation", math.radians(135.0)),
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

    # Warm afternoon Sun lamp for crisp EEVEE architectural highlights & deep soffit shadows
    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.93, 0.82)
    sun_data.angle = math.radians(1.0)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    sun_obj.rotation_euler = (math.radians(66.0), math.radians(10.0), math.radians(42.0))
    qa_col.objects.link(sun_obj)

    # Realistic mid-tone weathered concrete apron ground plane for QA visual context (NOT exported!)
    bpy.ops.mesh.primitive_plane_add(size=7000.0, location=(0.0, -250.0, -0.05))
    gnd = bpy.context.active_object
    gnd.name = "QA_ApronGround"
    for c in list(gnd.users_collection):
        c.objects.unlink(gnd)
    qa_col.objects.link(gnd)
    gmat = bpy.data.materials.new("QA_ApronMat")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.24, 0.25, 0.26, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gmat)

    # Camera helper
    cam_data = bpy.data.cameras.new("QA_Camera")
    cam_data.clip_start = 1.0
    cam_data.clip_end = 12000.0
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
        # 1. Iconic Full Aerial Overview from South-West looking North along the entire 3.4km Dragon!
        ("01_aerial_overview.png", (-1380.0, -2580.0, 940.0), (0.0, -320.0, 15.0), 38.0, None),
        # 2. T3C Grand Check-in Hall & GTC 'Dragon's Pearl' Hero 3/4 View
        ("02_t3c_gtc_hero.png", (-640.0, -2140.0, 220.0), (15.0, -1420.0, 18.0), 34.0, None),
        # 3. T3E North International Y-Head 'Dragon Head' Hero 3/4 View
        ("03_t3e_dragon_head.png", (-610.0, 1810.0, 235.0), (0.0, 1140.0, 20.0), 34.0, None),
        # 4. Pilot Apron-Level Close-up: Crimson-to-Gold Overhanging Canopy, Red V-Columns & Jet Bridges!
        ("04_pilot_apron_closeup.png", (-225.0, -960.0, 14.0), (-25.0, -1210.0, 22.0), 38.0, None),
        # 5. Departure Viaduct Hero Close-up under T3C's 44.5m Cantilevered Crimson-Gold Canopy!
        ("05_t3c_departure_curb.png", (-210.0, -1535.0, 18.0), (20.0, -1445.0, 22.0), 32.0, None),
        # 6. Full Orthographic Top-Down Plan (all 3.4km of T3E + T3D + T3C + GTC!)
        ("06_topdown_plan.png", (0.0, -320.0, 3600.0), (0.0, -320.0, 0.0), 35.0, 5800.0),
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

    root_col = ensure_collection("ZBAA_Terminal3")
    mats = build_t3_materials()

    t3c_obj, t3c_info = build_t3c(mats, root_col)
    t3d_obj = build_t3d(mats, root_col)
    t3e_obj, t3e_info = build_t3e(mats, root_col)
    gtc_obj = build_gtc_and_roads(mats, root_col)
    jb_obj = build_jetbridges_and_apron_props(mats, root_col, t3c_info=t3c_info, t3e_info=t3e_info)

    # Tag root architectural metadata on T3C for downstream inspection
    t3c_obj["airportIcao"] = "ZBAA"
    t3c_obj["terminal"] = "T3"
    t3c_obj["anchorLat"] = 40.0665
    t3c_obj["anchorLon"] = 116.60738
    t3c_obj["headingDeg"] = 353.2

    meshes, tris = compute_scene_stats()

    # 1. Export PURE architecture Draco GLB BEFORE adding QA lights/cameras/ground!
    glb_path = PROJECT_ROOT / "model" / "ZBAA_T3_hq.glb"
    export_t3_glb(glb_path)
    glb_size = glb_path.stat().st_size

    # 2. Save clean .blend file in workspace root (matching aircraft .blend convention)
    blend_path = PROJECT_ROOT / "zbaa_t3_hq.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 3. Render multi-angle QA shots
    renders = []
    if render_dir is not None:
        renders = setup_qa_environment_and_cameras(render_dir)

    return {
        "meshes": meshes,
        "triangles": tris,
        "glb_path": str(glb_path),
        "glb_size_kb": round(glb_size / 1024.0, 1),
        "blend_path": str(blend_path),
        "renders": renders,
    }


if __name__ == "__main__":
    print(build_all())
