"""Headless Blender 5.2 EEVEE multi-angle QA studio renderer."""

from pathlib import Path
import math
import bpy
from mathutils import Vector


def _setup_studio_world(scene):
    world = bpy.data.worlds.new("QAStudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_disc = True
    sky.sun_elevation = math.radians(14.0)  # Golden-hour grazing sun to expose any surface crease!
    sky.sun_rotation = math.radians(125.0)
    sky.air_density = 1.1
    bg.inputs["Strength"].default_value = 0.85

    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def _add_fill_lights(scene):
    # Soft sky-fill directional light from opposite side so shadow side details stay inspectable
    fill_data = bpy.data.lights.new("FillSun", type="SUN")
    fill_data.energy = 1.2
    fill_data.color = (0.82, 0.90, 1.0)
    fill_obj = bpy.data.objects.new("FillSun", fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.rotation_euler = (math.radians(52), math.radians(-18), math.radians(-45))


def render_qa_shots(output_dir, shots, resolution=(1280, 720)):
    """
    Render multi-angle inspection PNGs via Blender 5.2 EEVEE.
    `shots`: list of (name, cam_pos_blender, look_at_blender, lens_mm)
    """
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = resolution[0]
    scene.render.resolution_y = resolution[1]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.35

    _setup_studio_world(scene)
    _add_fill_lights(scene)

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.clip_start = 0.1
    cam_data.clip_end = 1000.0
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    rendered = []
    for name, cam_pos, target, lens in shots:
        cam_data.lens = lens
        cam_obj.location = Vector(cam_pos)
        direction = Vector(target) - Vector(cam_pos)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        out_path = out_dir / f"{name}.png"
        scene.render.filepath = str(out_path)
        bpy.ops.render.render(write_still=True)
        rendered.append(out_path)
        print(f"Rendered QA shot: {out_path}", flush=True)

    return rendered
