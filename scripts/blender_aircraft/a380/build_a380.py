"""Build the high-precision Airbus A380-800 (4x Trent 900 + UP/DOWN Wingtip Fences + Full Double-Deck)
Draco-compressed GLB, .blend & 8+2 QA renders.

Supports both:
  1. Interactive Blender MCP execution (calls `build_a380_scene()` — NEVER calls read_factory_settings!)
  2. Headless CLI execution (`blender --background --python scripts/blender_aircraft/a380/build_a380.py`)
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
from a380.materials import CENTRE, HALF_SPAN, LENGTH, empty
from a380.hull import build_fuselage
from a380.wing import build_wings_and_tail
from a380.engine import build_engine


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


def build_a380_scene(out_glb=None, out_blend=None, renders_dir=None, deploy_test_renders=False):
    """Build complete Airbus A380-800 parametric HQ airframe in current Blender session."""
    clear_current_scene()

    airframe = empty("A380_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "A380"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["groundClearance"] = 1.15  # Authentic A380-800 Trent 900 ~1.15 m ground clearance (~2.14 m belly!)
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle", "Winglet"])

    # Exact aviation light & landing gear anchors for 72.72 m A380-800 double-deck fuselage (CENTRE = 36.36 m):
    # - Nose gear at s ~ 6.20 m: belly skin at y = -3.92 m
    # - Wing main gear trunnion tucked cleanly under the thick center wingbox rear spar at s = 32.80 m
    #   (t = 0.645, 1.15 m FORWARD of the s = 33.95 m inboard flap hinge!) with lower wing skin at y = -3.066 m
    #   and spoiler bay floor at y = -1.821 m -> mainAttachY = -2.92 m sits flush inside lower wing box (ZERO flap/wing poke!)
    # - Body 6-wheel bogies automatically sit at s = 32.80 + 2.15 = 34.95 m cleanly inside belly fairing (y = -4.54 m)!
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -3.65,
            "noseSkinY": -3.92,
            "noseAttachZ": 6.20 - CENTRE,
            "mainAttachY": -2.92,
            "mainBellyAttachY": -3.05,
            "mainBellySkinY": -4.52,
            "mainAttachZ": 32.80 - CENTRE,
            "dorsalY": 4.36,
            "ventralY": -4.55,
            "leftNav": [-39.72, -1.17, 45.60 - CENTRE],
            "rightNav": [39.72, -1.17, 45.60 - CENTRE],
            "leftStrobe": [-39.78, -1.17, 46.25 - CENTRE],
            "rightStrobe": [39.78, -1.17, 46.25 - CENTRE],
            "beaconTop": [0.0, 4.44, 24.50 - CENTRE],
            "beaconBot": [0.0, -4.60, 34.00 - CENTRE],
            "landingL": [-4.20, -2.25, 22.50 - CENTRE],
            "landingR": [4.20, -2.25, 22.50 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    # Four Rolls-Royce Trent 900 engines (1 = inboard w/ authentic A380 reverser, 2 = outboard clean nacelle)
    build_engine(-1, 1, airframe)
    build_engine(-1, 2, airframe)
    build_engine(1, 1, airframe)
    build_engine(1, 2, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"A380-800 Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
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
        # Pipeline v3.0 Step 4: 8 stowed QA shots (side, 85mm nose side, front 3/4, bottom-3/4 matching Malaysia photo,
        # towering tail, 4 engines + wingtip fence, head-on nose & full 79.75 m head-on wingspan!)
        # Note: Blender coords -> +X starboard, +Y forward (CENTRE - s), +Z up
        shots = [
            ("01_side_profile_port", (-118.0, 0.0, 5.2), (0.0, 0.0, 5.2), 54),
            ("02_nose_side_profile_closeup", (-32.0, 30.2, 0.35), (0.0, 30.2, 0.35), 85),
            ("03_front_3q_nose", (24.0, 52.0, 4.2), (0.0, 28.0, 0.5), 56),
            ("04_tail_side_profile_closeup", (-56.0, -29.0, 9.6), (0.0, -29.0, 9.6), 62),
            ("11_ths_flat_cheek_closeup", (-16.5, -26.5, 0.8), (-1.4, -28.0, 1.9), 65),
            ("05_bottom_3q_engines_fence", (38.0, -32.0, -14.0), (8.0, 4.0, -1.0), 46),
            ("06_wingtip_fence_closeup", (49.5, -16.0, -0.2), (39.8, -10.5, -1.0), 58),
            ("09_front_headon_nose_closeup", (0.0, 62.0, 0.3), (0.0, 32.0, 0.3), 88),
            ("10_front_headon_full_wingspan", (0.0, 148.0, -0.8), (0.0, 0.0, 0.8), 54),
            ("12_wing_root_belly_closeup", (4.8, 30.0, -3.2), (3.6, 8.0, -3.2), 75),
        ]
        rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, shots, resolution=(1280, 720)))

        if deploy_test_renders:
            saved = []
            for obj in bpy.data.objects:
                ctype = obj.get("controlType")
                if ctype in ("spoiler", "flap", "reverser"):
                    saved.append((obj, obj.location.copy(), obj.rotation_mode, obj.rotation_quaternion.copy(), obj.rotation_euler.copy()))
                    if ctype == "reverser":
                        obj.location += Vector((0.0, -0.70, -0.0084))
                    elif ctype in ("spoiler", "flap"):
                        h = obj["hinge"]
                        b_axis = Vector((h[0], -h[2], h[1])).normalized()
                        ang = math.radians(-50.0) if ctype == "spoiler" else math.radians(28.0)
                        obj.rotation_mode = "QUATERNION"
                        obj.rotation_quaternion = Quaternion(b_axis, ang)
                        if ctype == "flap":
                            obj.location += Vector((0.0, -0.32, -0.14))
            bpy.context.view_layer.update()
            deployed_shots = [
                ("07_deployed_spoilers_flaps_reverser", (36.0, 22.0, 11.5), (16.5, -2.5, -1.5), 48),
                ("08_inboard_reverser_cascades", (20.2, 4.2, -3.0), (14.8, 10.0, -3.45), 55),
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
    parser = argparse.ArgumentParser(description="Build Airbus A380-800 HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "A380_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    parser.add_argument("--deploy-test", action="store_true")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_a380_scene(
        out_glb=args.out,
        out_blend=args.blend or None,
        renders_dir=args.renders or None,
        deploy_test_renders=args.deploy_test,
    )
