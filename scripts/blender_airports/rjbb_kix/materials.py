"""PBR Materials for Kansai International Airport (RJBB / KIX)."""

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


def build_kix_materials():
    """Returns (mat_list, mat_idx_dict) for Kansai International Airport."""
    specs = [
        ("KIX_AerofoilRoof", dict(base_color=(0.84, 0.87, 0.90, 1.0), metallic=0.72, roughness=0.28, tex_name="kix_aerofoil_roof.png")),
        ("KIX_CoralRedTrim", dict(base_color=(0.82, 0.16, 0.12, 1.0), metallic=0.18, roughness=0.38)),
        ("KIX_CurtainGlass", dict(base_color=(0.24, 0.48, 0.68, 1.0), metallic=0.55, roughness=0.14, tex_name="kix_curtain_glass.png", emission=(0.45, 0.68, 0.92), emission_strength=0.12)),
        ("KIX_SkylightGlass", dict(base_color=(0.48, 0.72, 0.88, 1.0), metallic=0.45, roughness=0.16, emission=(0.65, 0.82, 1.0), emission_strength=0.18)),
        ("KIX_WhiteCladding", dict(base_color=(0.91, 0.93, 0.95, 1.0), metallic=0.12, roughness=0.36)),
        ("KIX_SteelTruss", dict(base_color=(0.42, 0.48, 0.54, 1.0), metallic=0.68, roughness=0.38)),
        ("KIX_Concrete", dict(base_color=(0.62, 0.63, 0.62, 1.0), metallic=0.0, roughness=0.86)),
        ("KIX_RoadAsphalt", dict(base_color=(0.24, 0.26, 0.28, 1.0), metallic=0.0, roughness=0.82, tex_name="kix_road_asphalt.png")),
        ("KIX_DarkMetal", dict(base_color=(0.20, 0.24, 0.28, 1.0), metallic=0.58, roughness=0.42)),
        ("KIX_HangarRoof", dict(base_color=(0.68, 0.72, 0.76, 1.0), metallic=0.45, roughness=0.44)),
        ("KIX_SolarPanel", dict(base_color=(0.08, 0.16, 0.34, 1.0), metallic=0.45, roughness=0.22, tex_name="kix_solar_farm.png")),
        ("KIX_WarmLight", dict(base_color=(1.0, 0.90, 0.68, 1.0), metallic=0.0, roughness=0.30, emission=(1.0, 0.86, 0.58), emission_strength=1.2)),
        ("KIX_RedBeacon", dict(base_color=(1.0, 0.12, 0.12, 1.0), metallic=0.0, roughness=0.25, emission=(1.0, 0.10, 0.10), emission_strength=2.8)),
        ("KIX_BridgeBlue", dict(base_color=(0.30, 0.44, 0.58, 1.0), metallic=0.62, roughness=0.36)),
    ]
    mats = []
    idx = {}
    for i, (name, kw) in enumerate(specs):
        mats.append(_make_pbr(name, **kw))
        idx[name] = i
    return mats, idx
