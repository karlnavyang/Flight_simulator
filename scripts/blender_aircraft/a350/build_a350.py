"""Build the high-precision Airbus A350-900 (Trent XWB-84 + Curved Scimitar Winglets + Slender Fin)
Draco-compressed GLB, .blend & 6+2 QA renders.

Supports both:
  1. Interactive Blender MCP execution (calls `build_a350_scene()` — NEVER calls read_factory_settings!)
  2. Headless CLI execution (`blender --background --python scripts/blender_aircraft/a350/build_a350.py`)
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
from a350.materials import CENTRE, HALF_SPAN, LENGTH, empty
from a350.hull import build_fuselage
from a350.wing import build_wings_and_tail
from a350.engine import build_engine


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


def build_a350_scene(out_glb=None, out_blend=None, renders_dir=None, deploy_test_renders=False):
    """Build complete Airbus A350-900 parametric HQ airframe in current Blender session."""
    clear_current_scene()

    airframe = empty("A350_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "A350"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["groundClearance"] = 1.05  # Authentic A350-900 Trent XWB ~1.05 m ground clearance (~2.38 m belly clearance!)
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle", "Winglet"])

    # Exact aviation light & dual-direction landing gear anchors for 66.80 m A350-900 fuselage (CENTRE = 33.40 m):
    # - Nose gear at s ~ 4.75 m (calibrated directly to Korean Air HL8598!): belly skin at y = -2.92 m
    # - Main gear trunnion on rear wing spar at s = 31.10 m (1.06 m ahead of s = 32.16 m flap hinge -> ZERO flap clipping!)
    # - Belly fairing underside at y = -3.52 m
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -2.72,
            "noseSkinY": -2.92,
            "noseAttachZ": 4.75 - CENTRE,
            "mainAttachY": -2.05,
            "mainBellyAttachY": -2.30,
            "mainBellySkinY": -3.50,
            "mainAttachZ": 31.10 - CENTRE,
            "dorsalY": 3.05,
            "ventralY": -3.52,
            "leftNav": [-29.85, 0.94, 39.58 - CENTRE],
            "rightNav": [29.85, 0.94, 39.58 - CENTRE],
            "leftStrobe": [-30.25, 1.08, 40.15 - CENTRE],
            "rightStrobe": [30.25, 1.08, 40.15 - CENTRE],
            "beaconTop": [0.0, 3.12, 23.00 - CENTRE],
            "beaconBot": [0.0, -3.56, 31.50 - CENTRE],
            "landingL": [-3.40, -1.65, 22.80 - CENTRE],
            "landingR": [3.40, -1.65, 22.80 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    build_engine(-1, airframe)
    build_engine(1, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"A350-900 Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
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
        # Pipeline v3.0 Step 4: 6 stowed QA shots (including mandatory 85mm nose side close-up & slender fin profile!)
        # Note: Blender coords -> +X starboard, +Y forward (CENTRE - s), +Z up
        # Starboard (+X) camera shows nose facing RIGHT — exact same orientation as Korean Air HL8598 & HL8746!
        shots = [
            ("01_side_profile_starboard", (104.0, 0.0, 3.5), (0.0, 0.0, 3.5), 54),
            ("02_nose_side_profile_closeup", (26.0, 28.4, 0.30), (0.0, 28.4, 0.30), 85),
            ("03_front_3q_nose", (21.0, 46.5, 3.6), (0.0, 26.5, 0.4), 56),
            ("04_tail_side_profile_closeup", (48.0, -27.0, 6.4), (0.0, -27.0, 6.4), 68),
            ("05_engine_wing_root", (24.0, 18.0, -6.2), (8.2, 7.2, -2.5), 52),
            ("06_winglet_closeup", (46.0, -16.0, 4.2), (30.5, -7.5, 2.2), 50),
            ("09_front_headon_nose_closeup", (0.0, 56.0, 0.15), (0.0, 30.0, 0.20), 95),
            ("10_front_headon_full_wingspan", (0.0, 128.0, 3.2), (0.0, 0.0, 1.2), 56),
        ]
        rendered_paths.extend(str(p) for p in render_qa_shots(renders_dir, shots, resolution=(1280, 720)))

        if deploy_test_renders:
            saved = []
            for obj in bpy.data.objects:
                ctype = obj.get("controlType")
                if ctype in ("spoiler", "flap", "reverser"):
                    saved.append((obj, obj.location.copy(), obj.rotation_mode, obj.rotation_quaternion.copy(), obj.rotation_euler.copy()))
                    if ctype == "reverser":
                        # slideAxis is in Three.js space [0, -0.012, 1] -> Blender [0, -1, -0.012]
                        obj.location += Vector((0.0, -0.72, -0.0086))
                    elif ctype in ("spoiler", "flap"):
                        h = obj["hinge"]
                        b_axis = Vector((h[0], -h[2], h[1])).normalized()
                        ang = math.radians(-50.0) if ctype == "spoiler" else math.radians(28.0)
                        obj.rotation_mode = "QUATERNION"
                        obj.rotation_quaternion = Quaternion(b_axis, ang)
                        if ctype == "flap":
                            obj.location += Vector((0.0, -0.26, -0.12))
            bpy.context.view_layer.update()
            deployed_shots = [
                ("07_deployed_spoilers_flaps_reverser", (28.0, 19.0, 8.2), (11.5, -1.5, -1.0), 50),
                ("08_reverser_cascades_closeup", (20.5, 2.8, -1.8), (10.20, 8.2, -2.56), 62),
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
    parser = argparse.ArgumentParser(description="Build Airbus A350-900 HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "A350_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    parser.add_argument("--deploy-test", action="store_true")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_a350_scene(
        out_glb=args.out,
        out_blend=args.blend or None,
        renders_dir=args.renders or None,
        deploy_test_renders=args.deploy_test,
    )
