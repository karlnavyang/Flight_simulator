"""Blender 5.2 PBR material library for Beijing Capital Airport Terminal 3.

All materials use clean Principled BSDF + packed image textures so both
Blender EEVEE/Cycles renders and Three.js WebGPU glTF 2.0 imports render identically.
"""

from pathlib import Path
import bpy

TEX_DIR = Path(__file__).resolve().parent / "textures"


def _load_packed_image(filename, colorspace="sRGB"):
    path = TEX_DIR / filename
    if not path.exists():
        raise FileNotFoundError(f"Missing texture {path}. Run generate_textures.py first.")
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = colorspace
    try:
        img.pack()
    except Exception:
        pass
    return img


def _new_mat(name):
    if name in bpy.data.materials:
        mat = bpy.data.materials[name]
        mat.node_tree.nodes.clear()
    else:
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        mat.node_tree.nodes.clear()
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nodes, links, bsdf


def _add_tex(nodes, links, filename, colorspace="sRGB", loc=(-450, 0)):
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = _load_packed_image(filename, colorspace)
    tex.location = loc
    return tex


def build_t3_materials():
    """Create and return the full dictionary of ZBAA T3 architectural PBR materials."""
    mats = {}

    # 1. Iconic Dragon Roof Exterior Cladding (champagne-gold / sunlit bronze aluminum)
    mat, nodes, links, bsdf = _new_mat("T3_DragonRoof")
    t_alb = _add_tex(nodes, links, "t3_roof_albedo.png", "sRGB", (-420, 180))
    t_rgh = _add_tex(nodes, links, "t3_roof_roughness.png", "Non-Color", (-420, -120))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    bsdf.inputs["Metallic"].default_value = 0.62
    mats["DragonRoof"] = mat

    # 2. Iconic Crimson-to-Gold Under-Roof Linear Baffle Soffit
    mat, nodes, links, bsdf = _new_mat("T3_DragonSoffit")
    t_sof = _add_tex(nodes, links, "t3_soffit_albedo.png", "sRGB", (-420, 140))
    links.new(t_sof.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.38
    bsdf.inputs["Roughness"].default_value = 0.42
    # Warm subtle architectural bounce light under overhanging eaves
    links.new(t_sof.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.14
    mats["DragonSoffit"] = mat

    # 3. Imperial Crimson-Red Structural Steel Fascia & Columns (Forbidden City Red)
    mat, nodes, links, bsdf = _new_mat("T3_ImperialRed")
    bsdf.inputs["Base Color"].default_value = (0.48, 0.055, 0.045, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.35
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["ImperialRed"] = mat

    # 4. Architectural Brushed Silver-White Structural Steel (V-columns, ribs, frames, jet bridges)
    mat, nodes, links, bsdf = _new_mat("T3_SteelWhite")
    bsdf.inputs["Base Color"].default_value = (0.82, 0.84, 0.87, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.48
    bsdf.inputs["Roughness"].default_value = 0.32
    mats["SteelWhite"] = mat

    # 5. Dark Anodized Charcoal Aluminum (skylight frames, mullions, roof fascia trim)
    mat, nodes, links, bsdf = _new_mat("T3_DarkAluminum")
    bsdf.inputs["Base Color"].default_value = (0.11, 0.13, 0.16, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.65
    bsdf.inputs["Roughness"].default_value = 0.36
    mats["DarkAluminum"] = mat

    # 6. Sloped Multi-Story Glass Curtain Wall (hooked to night glow in Three.js!)
    mat, nodes, links, bsdf = _new_mat("T3_CurtainGlass")
    t_alb = _add_tex(nodes, links, "t3_curtain_albedo.png", "sRGB", (-440, 220))
    t_rgh = _add_tex(nodes, links, "t3_curtain_roughness.png", "Non-Color", (-440, -20))
    t_emi = _add_tex(nodes, links, "t3_curtain_emissive.png", "sRGB", (-440, -260))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.58
    bsdf.inputs["Emission Strength"].default_value = 0.28
    mats["CurtainGlass"] = mat

    # 7. Triangular Dragon-Scale Skylight Glass (reflective cool sky-blue + faint warm interior)
    mat, nodes, links, bsdf = _new_mat("T3_SkylightGlass")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.24, 0.34, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.72
    bsdf.inputs["Roughness"].default_value = 0.12
    bsdf.inputs["Emission Color"].default_value = (0.85, 0.62, 0.32, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.18
    mats["SkylightGlass"] = mat

    # 8. GTC 'Dragon's Pearl' Pale Aquamarine-Silver Space-Frame Glass Shell
    mat, nodes, links, bsdf = _new_mat("T3_GtcGlass")
    t_alb = _add_tex(nodes, links, "t3_gtc_albedo.png", "sRGB", (-440, 200))
    t_rgh = _add_tex(nodes, links, "t3_gtc_roughness.png", "Non-Color", (-440, -30))
    t_emi = _add_tex(nodes, links, "t3_gtc_emissive.png", "sRGB", (-440, -260))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.45
    bsdf.inputs["Emission Strength"].default_value = 0.24
    mats["GtcGlass"] = mat

    # 9. Architectural Concrete (viaduct decks, piers, curbs, foundations, parking structure)
    mat, nodes, links, bsdf = _new_mat("T3_Concrete")
    bsdf.inputs["Base Color"].default_value = (0.58, 0.57, 0.54, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.86
    mats["Concrete"] = mat

    # 10. GTC Plaza / Parking Roof Deck Pavers
    mat, nodes, links, bsdf = _new_mat("T3_PlazaDeck")
    t_plz = _add_tex(nodes, links, "t3_plaza_deck.png", "sRGB", (-420, 120))
    links.new(t_plz.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["PlazaDeck"] = mat

    # 11. Viaduct Expressway Asphalt Roadway
    mat, nodes, links, bsdf = _new_mat("T3_ViaductRoad")
    t_rd = _add_tex(nodes, links, "t3_viaduct_road.png", "sRGB", (-420, 120))
    links.new(t_rd.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.03
    bsdf.inputs["Roughness"].default_value = 0.84
    mats["ViaductRoad"] = mat

    # 12. Landscaped GTC Courtyard Greenery / Trees
    mat, nodes, links, bsdf = _new_mat("T3_Foliage")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.27, 0.11, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.90
    mats["Foliage"] = mat

    # 13. Jet Bridge Side Glass (tinted passenger boarding bridge windows)
    mat, nodes, links, bsdf = _new_mat("T3_BridgeGlass")
    bsdf.inputs["Base Color"].default_value = (0.20, 0.34, 0.48, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.52
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Emission Color"].default_value = (0.95, 0.82, 0.56, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.22
    mats["BridgeGlass"] = mat

    # 14. Jet Bridge Rubber Canopy / Wheel Bogies / Dark Hardware
    mat, nodes, links, bsdf = _new_mat("T3_DarkRubber")
    bsdf.inputs["Base Color"].default_value = (0.06, 0.065, 0.075, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.08
    bsdf.inputs["Roughness"].default_value = 0.82
    mats["DarkRubber"] = mat

    # 15. Illuminated Architectural Accent / Warm Apron Floodlight Bulbs
    mat, nodes, links, bsdf = _new_mat("T3_WarmLight")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.95, 0.82, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.90, 0.68, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 2.8
    bsdf.inputs["Roughness"].default_value = 0.25
    mats["WarmLight"] = mat

    # 16. Illuminated '北京首都国际机场 3号航站楼 T3' Entrance Fascia Signage
    mat, nodes, links, bsdf = _new_mat("T3_Signage")
    t_sa = _add_tex(nodes, links, "t3_signage_albedo.png", "sRGB", (-440, 140))
    t_se = _add_tex(nodes, links, "t3_signage_emissive.png", "sRGB", (-440, -140))
    links.new(t_sa.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_se.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.45
    bsdf.inputs["Metallic"].default_value = 0.25
    bsdf.inputs["Roughness"].default_value = 0.35
    mats["Signage"] = mat

    return mats
