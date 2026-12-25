"""Headless Blender 5.2 glTF 2.0 + Draco exporter & scene utilities."""

from pathlib import Path
import bpy


def apply_modifiers_and_stats():
    """Evaluate all modifiers and return (mesh_count, triangle_count)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh_count = 0
    tri_count = 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        mesh_count += 1
        eval_obj = obj.evaluated_get(depsgraph)
        eval_mesh = eval_obj.to_mesh()
        eval_mesh.calc_loop_triangles()
        tri_count += len(eval_mesh.loop_triangles)
        eval_obj.to_mesh_clear()
    return mesh_count, tri_count


def export_draco_glb(
    filepath,
    position_quantization=16,
    normal_quantization=12,
    texcoord_quantization=14,
    compression_level=6,
):
    """Export current scene to Draco-compressed binary .glb preserving custom extras."""
    out = Path(filepath)
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=compression_level,
        export_draco_position_quantization=position_quantization,
        export_draco_normal_quantization=normal_quantization,
        export_draco_texcoord_quantization=texcoord_quantization,
    )
    return out
