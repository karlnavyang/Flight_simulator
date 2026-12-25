"""Build the high-precision Boeing 737-8 (737 MAX 8) Draco-compressed GLB, .blend & 6-view QA renders.

Supports both:
  1. Interactive Blender MCP execution (calls `build_scene(clear_scene=True)` — NEVER calls read_factory_settings!)
  2. Headless CLI execution (`blender --background --python scripts/blender_aircraft/b737/build_b737.py`)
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
from b737.materials import CENTRE, HALF_SPAN, LENGTH, empty
from b737.hull import build_fuselage
from b737.wing import build_wings_and_tail
from b737.engine import build_engine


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


def build_b737_scene(out_glb=None, out_blend=None, renders_dir=None, deploy_test_renders=False):
    """Build complete Boeing 737-8 parametric HQ airframe in current Blender session."""
    clear_current_scene()

    airframe = empty("B737_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "B737"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["groundClearance"] = 0.56  # Authentic 737 MAX 8 ~56 cm LEAP-1B ground clearance!
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle", "Winglet"])

    # Exact aviation light & dual-direction landing gear anchors for 39.52 m 737-8 fuselage (CENTRE = 19.76 m):
    # - Nose gear at s ~ 4.45 m (z = -15.31 m, right under cockpit aft edge): belly skin at y = -1.94 m
    # - Main gear trunnion on rear wing spar at s = 18.60 m (0.62 m ahead of s = 19.22 m flap hinge -> ZERO deployed flap clipping!)
    # - Belly fairing underside at y = -2.16 m
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -1.84,
            "noseSkinY": -1.94,
            "noseAttachZ": 4.45 - CENTRE,
            "mainAttachY": -1.31,
            "mainBellyAttachY": -1.48,
            "mainBellySkinY": -2.14,
            "mainAttachZ": 18.60 - CENTRE,
            "dorsalY": 2.04,
            "ventralY": -2.17,
            "leftNav": [-17.28, 0.60, 22.90 - CENTRE],
            "rightNav": [17.28, 0.60, 22.90 - CENTRE],
            "leftStrobe": [-17.34, 0.62, 23.38 - CENTRE],
            "rightStrobe": [17.34, 0.62, 23.38 - CENTRE],
            "beaconTop": [0.0, 2.08, 15.20 - CENTRE],
            "beaconBot": [0.0, -2.20, 19.10 - CENTRE],
            "landingL": [-2.12, -1.06, 14.70 - CENTRE],
            "landingR": [2.12, -1.06, 14.70 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    build_engine(-1, airframe)
    build_engine(1, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"B737-8 Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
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
    # 01: Full-length Starboard pure side profile + dedicated Nose Side Profile Close-Up!
        shots = [
            ("01_side_profile_stbd", (62.0, -0.5, 2.2), (0.0, -0.5, 2.2), 52),
            ("02_nose_side_profile_closeup", (18.5, 16.5, 0.35), (0.0, 16.5, 0.35), 85),
            ("03_front_3q_nose", (14.5, 28.0, 2.8), (0.0, 14.5, 0.4), 56),
            ("04_aft_3q_tail_winglet", (29.0, -28.0, 6.8), (1.0, -10.5, 3.2), 45),
            ("05_engine_wing_root", (13.2, 11.2, -4.4), (3.8, 3.5, -1.6), 52),
            ("06_blended_winglet_closeup", (23.0, -6.5, 2.2), (17.5, -3.5, 1.3), 56),
        ]
        rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, shots, resolution=(1280, 720)))

        if deploy_test_renders:
            # Temporarily deploy flaps, spoilers & thrust reversers for dual-state mechanical QA verification!
            saved = []
            for obj in bpy.data.objects:
                ctype = obj.get("controlType")
                if ctype in ("spoiler", "flap", "reverser"):
                    saved.append((obj, obj.location.copy(), obj.rotation_mode, obj.rotation_quaternion.copy(), obj.rotation_euler.copy()))
                    if ctype == "reverser":
                        # slideAxis is in Three.js space [0, -0.018, 1] -> Blender [0, -1, -0.018]
                        obj.location += Vector((0.0, -0.48, -0.0086))
                    elif ctype in ("spoiler", "flap"):
                        # Right-hand rule around +X-aligned swept hinge:
                        #   -50 deg rotates -Y (aft TE) UPWARD (+Z) -> Spoilers!
                        #   +28 deg rotates -Y (aft TE) DOWNWARD (-Z) -> Flaps!
                        h = obj["hinge"]
                        b_axis = Vector((h[0], -h[2], h[1])).normalized()
                        ang = math.radians(-50.0) if ctype == "spoiler" else math.radians(28.0)
                        obj.rotation_mode = "QUATERNION"
                        obj.rotation_quaternion = Quaternion(b_axis, ang)
                        if ctype == "flap":
                            obj.location += Vector((0.0, -0.18, -0.08))
            bpy.context.view_layer.update()
            deployed_shots = [
                ("07_deployed_spoilers_flaps_reverser", (16.5, 11.0, 5.2), (6.5, -1.5, -0.8), 50),
                ("08_reverser_cascades_closeup", (11.5, 1.5, -1.2), (4.92, 4.2, -1.78), 62),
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
    parser = argparse.ArgumentParser(description="Build Boeing 737-8 (MAX 8) HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "B737_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    parser.add_argument("--deploy-test", action="store_true")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_b737_scene(
        out_glb=args.out,
        out_blend=args.blend or None,
        renders_dir=args.renders or None,
        deploy_test_renders=args.deploy_test,
    )
