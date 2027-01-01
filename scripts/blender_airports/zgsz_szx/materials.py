"""PBR Materials for Shenzhen Bao'an International Airport (ZGSZ / SZX)."""

from pathlib import Path
import bpy

TEX_DIR = Path(__file__).resolve().parent / "textures"


def _load_tex(filename, colorspace="sRGB"):
    path = TEX_DIR / filename
    img = bpy.data.images.load(str(path), check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    try:
        img.pack()
    except Exception:
        pass
    return img


def _make_pbr(name, base_color=(0.8, 0.8, 0.8, 1.0), metallic=0.0, roughness=0.5, tex_name=None, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    if tex_name:
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = _load_tex(tex_name)
        nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_szx_materials():
    """Returns (mat_list, mat_idx_dict) for Shenzhen Bao'an International Airport."""
    specs = [
        ("SZX_HoneycombRoof", dict(base_color=(0.90, 0.92, 0.94, 1.0), metallic=0.42, roughness=0.28, tex_name="szx_honeycomb_roof.png", emission=(0.78, 0.88, 0.98), emission_strength=0.08)),
        ("SZX_SatelliteRoof", dict(base_color=(0.92, 0.94, 0.96, 1.0), metallic=0.38, roughness=0.30, tex_name="szx_satellite_roof.png")),
        ("SZX_CurtainGlass", dict(base_color=(0.24, 0.50, 0.72, 1.0), metallic=0.52, roughness=0.14, tex_name="szx_curtain_glass.png", emission=(0.48, 0.72, 0.95), emission_strength=0.14)),
        ("SZX_SkylightGlass", dict(base_color=(0.46, 0.74, 0.92, 1.0), metallic=0.44, roughness=0.14, emission=(0.68, 0.86, 1.0), emission_strength=0.22)),
        ("SZX_WhiteCladding", dict(base_color=(0.93, 0.94, 0.96, 1.0), metallic=0.10, roughness=0.34)),
        ("SZX_Concrete", dict(base_color=(0.62, 0.63, 0.62, 1.0), metallic=0.0, roughness=0.86)),
        ("SZX_RoadAsphalt", dict(base_color=(0.24, 0.26, 0.28, 1.0), metallic=0.0, roughness=0.82, tex_name="szx_road_asphalt.png")),
        ("SZX_DarkMetal", dict(base_color=(0.20, 0.24, 0.28, 1.0), metallic=0.55, roughness=0.42)),
        ("SZX_HangarRoof", dict(base_color=(0.68, 0.72, 0.76, 1.0), metallic=0.42, roughness=0.44)),
        ("SZX_WarmLight", dict(base_color=(1.0, 0.90, 0.66, 1.0), metallic=0.0, roughness=0.28, emission=(1.0, 0.86, 0.56), emission_strength=1.35)),
        ("SZX_RedBeacon", dict(base_color=(1.0, 0.12, 0.12, 1.0), metallic=0.0, roughness=0.25, emission=(1.0, 0.10, 0.10), emission_strength=2.8)),
    ]
    mats = []
    idx = {}
    for i, (name, kw) in enumerate(specs):
        mats.append(_make_pbr(name, **kw))
        idx[name] = i
    return mats, idx
