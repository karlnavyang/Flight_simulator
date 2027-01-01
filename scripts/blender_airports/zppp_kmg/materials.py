"""PBR Materials for Kunming Changshui International Airport (ZPPP / KMG)."""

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


def build_zppp_materials():
    """Returns (mat_list, mat_idx_dict) for Kunming Changshui International Airport."""
    specs = [
        # 0: Iconic warm champagne-gold standing-seam roof of T1 & S1
        ("ZPPP_GoldenRoof", dict(base_color=(0.84, 0.68, 0.42, 1.0), metallic=0.55, roughness=0.30, tex_name="zppp_golden_roof.png")),
        # 1: Deeper bronze-gold brushed ribs for the 7 sweeping '七彩云南' arch ribbons
        ("ZPPP_RibbonGold", dict(base_color=(0.78, 0.54, 0.24, 1.0), metallic=0.68, roughness=0.24, tex_name="zppp_ribbon_gold.png", emission=(0.95, 0.72, 0.36), emission_strength=0.08)),
        # 2: Reflective teal-blue solar curtain glass with warm interior glow
        ("ZPPP_CurtainGlass", dict(base_color=(0.20, 0.46, 0.62, 1.0), metallic=0.52, roughness=0.14, tex_name="zppp_curtain_glass.png", emission=(0.50, 0.74, 0.90), emission_strength=0.14)),
        # 3: Checkered skylight glass wells on T1 Main Hall roof
        ("ZPPP_SkylightGlass", dict(base_color=(0.14, 0.28, 0.40, 1.0), metallic=0.60, roughness=0.12, emission=(0.88, 0.76, 0.52), emission_strength=0.24)),
        # 4: Warm off-white architectural cladding (ATC Tower, GTC, jetbridges, piers)
        ("ZPPP_WhiteCladding", dict(base_color=(0.92, 0.91, 0.89, 1.0), metallic=0.10, roughness=0.36)),
        # 5: Architectural concrete (plinths, viaduct parapets, parking garages, tower base)
        ("ZPPP_Concrete", dict(base_color=(0.64, 0.63, 0.60, 1.0), metallic=0.0, roughness=0.86)),
        # 6: Viaduct asphalt roadway
        ("ZPPP_RoadAsphalt", dict(base_color=(0.24, 0.25, 0.27, 1.0), metallic=0.0, roughness=0.82, tex_name="zppp_road_asphalt.png")),
        # 7: Dark bronze-charcoal steel mullions, soffits & bridge cabs
        ("ZPPP_DarkBronze", dict(base_color=(0.22, 0.20, 0.18, 1.0), metallic=0.58, roughness=0.38)),
        # 8: Landscaped Yunnan plateau courtyard turf (inside GTC teardrop viaduct loop)
        ("ZPPP_CourtyardGreen", dict(base_color=(0.26, 0.40, 0.22, 1.0), metallic=0.0, roughness=0.90)),
        # 9: Warm interior / facade architectural accent light
        ("ZPPP_WarmLight", dict(base_color=(1.0, 0.88, 0.60, 1.0), metallic=0.0, roughness=0.25, emission=(1.0, 0.84, 0.48), emission_strength=1.45)),
        # 10: Aviation red obstruction beacon (ATC Tower)
        ("ZPPP_RedBeacon", dict(base_color=(1.0, 0.12, 0.12, 1.0), metallic=0.0, roughness=0.25, emission=(1.0, 0.10, 0.10), emission_strength=2.8)),
    ]
    mats = []
    idx = {}
    for i, (name, kw) in enumerate(specs):
        mats.append(_make_pbr(name, **kw))
        idx[name] = i
    return mats, idx
