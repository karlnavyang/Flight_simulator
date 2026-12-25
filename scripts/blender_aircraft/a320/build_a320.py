"""Build the high-precision Airbus A320neo (CFM LEAP-1A + Sharklets) Draco-compressed GLB, .blend & 6+2 QA renders.

Supports both:
  1. Interactive Blender MCP execution (calls `build_a320_scene()` — NEVER calls read_factory_settings!)
  2. Headless CLI execution (`blender --background --python scripts/blender_aircraft/a320/build_a320.py`)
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
from a320.materials import CENTRE, HALF_SPAN, LENGTH, empty
from a320.hull import build_fuselage
from a320.wing import build_wings_and_tail
from a320.engine import build_engine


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


def build_a320_scene(out_glb=None, out_blend=None, renders_dir=None, deploy_test_renders=False):
    """Build complete Airbus A320neo parametric HQ airframe in current Blender session."""
    clear_current_scene()

    airframe = empty("A320_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "A320"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["groundClearance"] = 0.62  # Authentic A320neo LEAP-1A ~62 cm ground clearance (~1.71 m belly clearance!)
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle", "Winglet"])

    # Exact aviation light & dual-direction landing gear anchors for 37.57 m A320neo fuselage (CENTRE = 18.785 m):
    # - Nose gear at s ~ 5.05 m (right beneath Door 1, matching StarFlyer JA31MC!): belly skin at y = -2.03 m
    # - Main gear trunnion on rear wing spar at s = 17.05 m (0.60 m ahead of s = 17.65 m flap hinge -> ZERO deployed flap clipping!)
    # - Belly fairing underside at y = -2.29 m
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -1.92,
            "noseSkinY": -2.03,
            "noseAttachZ": 5.05 - CENTRE,
            "mainAttachY": -1.34,
            "mainBellyAttachY": -1.52,
            "mainBellySkinY": -2.26,
            "mainAttachZ": 17.05 - CENTRE,
            "dorsalY": 2.09,
            "ventralY": -2.29,
            "leftNav": [-17.08, 0.42, 20.98 - CENTRE],
            "rightNav": [17.08, 0.42, 20.98 - CENTRE],
            "leftStrobe": [-17.16, 0.45, 21.48 - CENTRE],
            "rightStrobe": [17.16, 0.45, 21.48 - CENTRE],
            "beaconTop": [0.0, 2.13, 14.50 - CENTRE],
            "beaconBot": [0.0, -2.32, 17.80 - CENTRE],
            "landingL": [-2.20, -1.08, 13.00 - CENTRE],
            "landingR": [2.20, -1.08, 13.00 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    build_engine(-1, airframe)
    build_engine(1, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"A320neo Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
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
        # Pipeline v3.0 Step 4: 6 stowed QA shots (including mandatory 85mm nose side close-up!)
        # Note: Blender coords -> +X starboard, +Y forward (CENTRE - s), +Z up
        shots = [
            ("01_side_profile_port", (-60.0, 0.0, 2.0), (0.0, 0.0, 2.0), 54),
            ("02_nose_side_profile_closeup", (-18.0, 15.6, 0.25), (0.0, 15.6, 0.25), 85),
            ("03_front_3q_nose", (14.0, 27.0, 2.6), (0.0, 13.8, 0.3), 56),
            ("04_aft_3q_tail_sharklet", (-27.0, -26.0, 6.2), (-1.0, -10.0, 2.8), 46),
            ("05_engine_wing_root", (13.8, 12.2, -4.4), (4.4, 4.8, -1.8), 52),
            ("06_sharklet_closeup", (23.0, -6.0, 2.2), (17.4, -2.8, 1.3), 56),
        ]
        rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, shots, resolution=(1280, 720)))

        if deploy_test_renders:
            saved = []
            for obj in bpy.data.objects:
                ctype = obj.get("controlType")
                if ctype in ("spoiler", "flap", "reverser"):
                    saved.append((obj, obj.location.copy(), obj.rotation_mode, obj.rotation_quaternion.copy(), obj.rotation_euler.copy()))
                    if ctype == "reverser":
                        # slideAxis is in Three.js space [0, -0.015, 1] -> Blender [0, -1, -0.015]
                        obj.location += Vector((0.0, -0.50, -0.0075))
                    elif ctype in ("spoiler", "flap"):
                        h = obj["hinge"]
                        b_axis = Vector((h[0], -h[2], h[1])).normalized()
                        ang = math.radians(-50.0) if ctype == "spoiler" else math.radians(28.0)
                        obj.rotation_mode = "QUATERNION"
                        obj.rotation_quaternion = Quaternion(b_axis, ang)
                        if ctype == "flap":
                            obj.location += Vector((0.0, -0.18, -0.08))
            bpy.context.view_layer.update()
            deployed_shots = [
                ("07_deployed_spoilers_flaps_reverser", (16.5, 11.5, 5.2), (6.5, -0.5, -0.8), 50),
                ("08_reverser_cascades_closeup", (12.2, 2.2, -1.3), (5.75, 5.2, -1.90), 62),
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
    parser = argparse.ArgumentParser(description="Build Airbus A320neo HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "A320_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    parser.add_argument("--deploy-test", action="store_true")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_a320_scene(
        out_glb=args.out,
        out_blend=args.blend or None,
        renders_dir=args.renders or None,
        deploy_test_renders=args.deploy_test,
    )
