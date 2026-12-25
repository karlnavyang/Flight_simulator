"""Build the high-precision Boeing 747-8 Intercontinental (4x GEnx-2B67 + Raked Wingtips) Draco GLB,
.blend & 6+2 QA renders.

Supports both:
  1. Interactive Blender MCP execution (calls `build_b747_scene()` — NEVER calls read_factory_settings!)
  2. Headless CLI execution (`blender --background --python scripts/blender_aircraft/b747/build_b747.py`)
"""

import argparse
import json
import math
import sys
from pathlib import Path

ROOT_SCRIPTS = Path(__file__).resolve().parent.parent
REPO_ROOT = ROOT_SCRIPTS.parent.parent
if str(ROOT_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(ROOT_SCRIPTS))

import bpy
from mathutils import Quaternion, Vector
from _shared.export import apply_modifiers_and_stats, export_draco_glb
from _shared.contact_sheet import render_qa_shots
from b747.materials import CENTRE, HALF_SPAN, LENGTH, empty
from b747.hull import build_fuselage
from b747.wing import build_wings_and_tail
from b747.engine import build_engine


def clear_current_scene():
    """Safely clear scene objects & orphan datablocks WITHOUT calling read_factory_settings (keeps MCP add-on alive!)."""
    scene = bpy.context.scene
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for cam in list(bpy.data.cameras):
        if cam.users == 0:
            bpy.data.cameras.remove(cam)
    for light in list(bpy.data.lights):
        if light.users == 0:
            bpy.data.lights.remove(light)
    for world in list(bpy.data.worlds):
        if world.users == 0:
            bpy.data.worlds.remove(world)
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def build_b747_scene(out_glb=None, out_blend=None, renders_dir=None, deploy_test_renders=False):
    """Build complete Boeing 747-8I parametric HQ airframe in current Blender session."""
    clear_current_scene()

    airframe = empty("B747_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "B747"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["groundClearance"] = 1.05  # Authentic Boeing 747-8I ~1.05 m inboard GEnx-2B67 ground clearance!
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle"])

    # Exact aviation light & dual-direction landing gear anchors for 76.25 m 747-8I fuselage (CENTRE = 38.125 m):
    # - Nose gear at s ~ 8.80 m (right under forward lower cabin!): belly skin at y = -3.16 m
    # - Main gear trunnion on rear wing spar at s = 33.90 m (1.29 m ahead of s = 35.19 m flap hinge -> ZERO flap clipping!)
    # - Belly fairing underside at y = -3.56 m
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -3.02,
            "noseSkinY": -3.16,
            "noseAttachZ": 8.80 - CENTRE,
            "mainAttachY": -2.27,
            "mainBellyAttachY": -2.45,
            "mainBellySkinY": -3.52,
            "mainAttachZ": 33.90 - CENTRE,
            "dorsalY": 4.88,
            "ventralY": -3.56,
            "leftNav": [-33.40, 2.18, 46.90 - CENTRE],
            "rightNav": [33.40, 2.18, 46.90 - CENTRE],
            "leftStrobe": [-33.85, 2.26, 47.90 - CENTRE],
            "rightStrobe": [33.85, 2.26, 47.90 - CENTRE],
            "beaconTop": [0.0, 4.92, 19.50 - CENTRE],
            "beaconBot": [0.0, -3.60, 34.50 - CENTRE],
            "landingL": [-4.20, -1.75, 23.90 - CENTRE],
            "landingR": [4.20, -1.75, 23.90 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    # 4x GEnx-2B67 Engines: Inboard (#2/#3 @ x = +-12.15 m) + Outboard (#1/#4 @ x = +-21.15 m)!
    build_engine(-1, 1, 12.15, airframe)
    build_engine(-1, 2, 21.15, airframe)
    build_engine(1, 1, 12.15, airframe)
    build_engine(1, 2, 21.15, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"B747-8I Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
    if tri_count > 320000:
        raise ValueError(f"Triangle budget exceeded: {tri_count:,}")

    glb_size_kb = 0.0
    if out_glb:
        out_path = export_draco_glb(out_glb)
        glb_size_kb = out_path.stat().st_size / 1024.0
        print(f"Exported Draco GLB: {out_path} ({glb_size_kb:.1f} KiB)", flush=True)

    if out_blend:
        blend_path = Path(out_blend)
        blend_path.parent.mkdir(parents=True, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
        print(f"Saved blend: {blend_path}", flush=True)

    rendered_paths = []
    if renders_dir:
        # Pipeline v3.0 Step 4: 6 stowed QA shots (including 85mm nose+hump side profile AND Air China front-3/4 angle!)
        shots = [
            ("01_side_profile_port", (-118.0, 0.0, 3.8), (0.0, 0.0, 3.8), 54),
            ("02_nose_hump_side_closeup", (-48.0, 29.0, 1.2), (0.0, 29.0, 1.2), 75),
            ("03_front_3q_hump_airchina", (26.0, 48.0, 5.2), (0.0, 23.0, 1.4), 52),
            ("04_aft_3q_tail_raked_wing", (-52.0, -48.0, 12.5), (-2.0, -18.0, 5.5), 46),
            ("05_four_engines_wing_root", (26.0, 28.0, -6.5), (14.0, 6.0, -1.8), 48),
            ("06_raked_wingtip_closeup", (44.0, -12.0, 4.5), (32.5, -7.5, 2.0), 56),
        ]
        rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, shots, resolution=(1280, 720)))

        if deploy_test_renders:
            saved = []
            for obj in bpy.data.objects:
                ctype = obj.get("controlType")
                if ctype in ("spoiler", "flap", "reverser"):
                    saved.append((obj, obj.location.copy(), obj.rotation_mode, obj.rotation_quaternion.copy(), obj.rotation_euler.copy()))
                    if ctype == "reverser":
                        obj.location += Vector((0.0, -0.62, -0.0124))
                    elif ctype in ("spoiler", "flap"):
                        h = obj["hinge"]
                        b_axis = Vector((h[0], -h[2], h[1])).normalized()
                        ang = math.radians(-50.0) if ctype == "spoiler" else math.radians(28.0)
                        obj.rotation_mode = "QUATERNION"
                        obj.rotation_quaternion = Quaternion(b_axis, ang)
                        if ctype == "flap":
                            obj.location += Vector((0.0, -0.28, -0.12))
            bpy.context.view_layer.update()
            deployed_shots = [
                ("07_deployed_spoilers_flaps_reversers", (32.0, 20.0, 9.5), (13.0, -1.0, -0.8), 48),
                ("08_genx_reverser_cascades_closeup", (21.5, 6.5, -2.0), (12.15, 10.5, -2.38), 60),
            ]
            rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, deployed_shots, resolution=(1280, 720)))

            # Restore stowed neutral state cleanly!
            for obj, loc, rmode, rq, re in saved:
                obj.location = loc
                obj.rotation_mode = rmode
                obj.rotation_quaternion = rq
                obj.rotation_euler = re
            bpy.context.view_layer.update()

    return {
        "mesh_count": mesh_count,
        "tri_count": tri_count,
        "glb_size_kb": round(glb_size_kb, 1),
        "renders": rendered_paths,
    }


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build Boeing 747-8 Intercontinental HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "B747_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    parser.add_argument("--deploy-test", action="store_true")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_b747_scene(
        out_glb=args.out,
        out_blend=args.blend or None,
        renders_dir=args.renders or None,
        deploy_test_renders=args.deploy_test,
    )
