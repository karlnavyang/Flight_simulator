"""PBR Materials for Paris Charles de Gaulle Airport (LFPG / CDG)."""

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


def build_cdg_materials():
    """Returns (mat_list, mat_idx_dict) for Paris Charles de Gaulle Airport."""
    specs = [
        ("CDG_T1Brutalist", dict(base_color=(0.78, 0.76, 0.73, 1.0), metallic=0.04, roughness=0.72, tex_name="cdg_t1_brutalist.png")),
        ("CDG_T2CurvedRoof", dict(base_color=(0.78, 0.81, 0.84, 1.0), metallic=0.45, roughness=0.34, tex_name="cdg_t2_curved_roof.png")),
        ("CDG_CurtainGlass", dict(base_color=(0.24, 0.44, 0.62, 1.0), metallic=0.55, roughness=0.14, tex_name="cdg_glass_curtain.png", emission=(0.45, 0.66, 0.90), emission_strength=0.14)),
        ("CDG_AcrylicTube", dict(base_color=(0.66, 0.84, 0.96, 1.0), metallic=0.30, roughness=0.12, emission=(0.78, 0.90, 1.0), emission_strength=0.35)),
        ("CDG_WhiteCladding", dict(base_color=(0.90, 0.91, 0.92, 1.0), metallic=0.12, roughness=0.38)),
        ("CDG_WarmConcrete", dict(base_color=(0.74, 0.72, 0.68, 1.0), metallic=0.0, roughness=0.78)),
        ("CDG_SteelFrame", dict(base_color=(0.36, 0.42, 0.48, 1.0), metallic=0.72, roughness=0.36)),
        ("CDG_RoadAsphalt", dict(base_color=(0.24, 0.26, 0.28, 1.0), metallic=0.0, roughness=0.82, tex_name="cdg_road_asphalt.png")),
        ("CDG_DarkMetal", dict(base_color=(0.18, 0.22, 0.26, 1.0), metallic=0.58, roughness=0.42)),
        ("CDG_HangarRoof", dict(base_color=(0.64, 0.68, 0.72, 1.0), metallic=0.42, roughness=0.46)),
        ("CDG_WarmLight", dict(base_color=(1.0, 0.90, 0.66, 1.0), metallic=0.0, roughness=0.28, emission=(1.0, 0.86, 0.56), emission_strength=1.35)),
        ("CDG_RedBeacon", dict(base_color=(1.0, 0.12, 0.12, 1.0), metallic=0.0, roughness=0.25, emission=(1.0, 0.10, 0.10), emission_strength=2.8)),
    ]
    mats = []
    idx = {}
    for i, (name, kw) in enumerate(specs):
        mats.append(_make_pbr(name, **kw))
        idx[name] = i
    return mats, idx
