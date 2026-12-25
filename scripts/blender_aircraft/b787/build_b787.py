"""Build the high-precision Boeing 787-9 Dreamliner Draco-compressed GLB & optional 6-view QA renders."""

import argparse
import json
import sys
from pathlib import Path

ROOT_SCRIPTS = Path(__file__).resolve().parent.parent
REPO_ROOT = ROOT_SCRIPTS.parent.parent
sys.path.insert(0, str(ROOT_SCRIPTS))

import bpy
from _shared.export import apply_modifiers_and_stats, export_draco_glb
from _shared.contact_sheet import render_qa_shots
from b787.materials import CENTRE, HALF_SPAN, LENGTH, empty
from b787.hull import build_fuselage
from b787.wing import build_wings_and_tail
from b787.engine import build_engine


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build Boeing 787-9 Dreamliner HQ GLB")
    parser.add_argument("--out", default=str(REPO_ROOT / "model" / "B787_hq.glb"))
    parser.add_argument("--blend", default="")
    parser.add_argument("--renders", default="")
    return parser.parse_args(argv)


def main():
    args = parse_args()

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    airframe = empty("B787_Airframe")
    # Metadata read by Three.js ModelLoader.js for zero-hack HQ integration & swappable liveries!
    airframe["parametricAirframe"] = True
    airframe["aircraftId"] = "B787"
    airframe["lengthM"] = LENGTH
    airframe["wingspanM"] = HALF_SPAN * 2.0
    airframe["liveryMaterials"] = json.dumps(["Fuselage", "Fin", "Nacelle"])
    # Exact aviation light & dual-direction landing gear anchors for elongated 64.52 m fuselage (CENTRE = 32.26 m):
    # - Nose gear at s ~ 6.30m (z = -25.96m, right under Door 1 forward edge at s = 6.75m): belly skin at y = -2.93m
    # - Main gear trunnion on REAR WING SPAR at s ~ 31.50m (z = -0.76m, strictly ahead of flap hinge at s ~ 32.66m!)
    # - Plump conformal belly fairing underside at y = -3.42m (mainBellySkinY = -3.40m)
    airframe["anchors"] = json.dumps(
        {
            "noseAttachY": -2.80,
            "noseSkinY": -2.93,
            "noseAttachZ": 6.30 - CENTRE,
            "mainAttachY": -1.96,
            "mainBellyAttachY": -2.26,
            "mainBellySkinY": -3.40,
            "mainAttachZ": 31.50 - CENTRE,
            "dorsalY": 2.99,
            "ventralY": -3.42,
            "leftNav": [-29.35, 3.68, 41.90 - CENTRE],
            "rightNav": [29.35, 3.68, 41.90 - CENTRE],
            "leftStrobe": [-29.85, 3.82, 43.10 - CENTRE],
            "rightStrobe": [29.85, 3.82, 43.10 - CENTRE],
            "beaconTop": [0.0, 3.05, 24.70 - CENTRE],
            "beaconBot": [0.0, -3.46, 31.10 - CENTRE],
            "landingL": [-3.30, -1.42, 23.90 - CENTRE],
            "landingR": [3.30, -1.42, 23.90 - CENTRE],
        }
    )

    build_fuselage(airframe)
    build_wings_and_tail(airframe)
    build_engine(-1, airframe)
    build_engine(1, airframe)

    bpy.context.view_layer.update()
    mesh_count, tri_count = apply_modifiers_and_stats()
    print(f"B787-8 Built: {mesh_count} meshes, {tri_count:,} triangles", flush=True)
    if tri_count > 320000:
        raise ValueError(f"Triangle budget exceeded: {tri_count:,}")

    if args.blend:
        blend_path = Path(args.blend)
        blend_path.parent.mkdir(parents=True, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
        print(f"Saved blend: {blend_path}", flush=True)

    out_path = export_draco_glb(args.out)
    size_kb = out_path.stat().st_size / 1024.0
    print(f"Exported Draco GLB: {out_path} ({size_kb:.1f} KiB)", flush=True)

    if args.renders:
        # Blender Z-up coordinates: +X starboard, +Y nose forward (CENTRE-s, tail at Y=-32.3), +Z up
        # Exact match to user's United 787 tail & APU reference photo + close-up of fin tip!
        shots = [
            ("01_tail_united_match", (28.0, -25.0, 5.5), (0.0, -26.5, 5.8), 52),
            ("02_fin_tip_closeup", (16.0, -29.5, 11.2), (0.0, -30.5, 11.4), 60),
            ("03_apu_tailcone_closeup", (12.0, -31.0, 1.5), (0.0, -31.5, 1.5), 58),
        ]
        render_qa_shots(args.renders, shots, resolution=(1280, 720))


if __name__ == "__main__":
    main()
