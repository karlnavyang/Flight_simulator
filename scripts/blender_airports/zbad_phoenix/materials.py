"""Blender 5.2 PBR material library for Beijing Daxing International Airport Terminal (ZBAD).

All materials use Principled BSDF + packed image textures so both Blender EEVEE renders
and Three.js WebGPU glTF 2.0 imports render accurately and consistently.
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
    out.location = (420, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nodes, links, bsdf


def _add_tex(nodes, links, filename, colorspace="sRGB", loc=(-450, 0)):
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = _load_packed_image(filename, colorspace)
    tex.location = loc
    return tex


def build_zbad_materials():
    """Create and return the full dictionary of ZBAD Golden Phoenix PBR materials."""
    mats = {}

    # 1. Iconic Golden-Bronze / Burnished Champagne-Copper Phoenix Roof Shell
    mat, nodes, links, bsdf = _new_mat("ZBAD_PhoenixRoof")
    t_alb = _add_tex(nodes, links, "zbad_roof_albedo.png", "sRGB", (-440, 180))
    t_rgh = _add_tex(nodes, links, "zbad_roof_roughness.png", "Non-Color", (-440, -120))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    bsdf.inputs["Metallic"].default_value = 0.66
    mats["PhoenixRoof"] = mat

    # 2. Warm Champagne-Ivory Acoustic Roof Soffit (under cantilevered canopy eaves)
    mat, nodes, links, bsdf = _new_mat("ZBAD_RoofSoffit")
    t_sof = _add_tex(nodes, links, "zbad_soffit_albedo.png", "sRGB", (-440, 140))
    links.new(t_sof.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.24
    bsdf.inputs["Roughness"].default_value = 0.48
    links.new(t_sof.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.14
    mats["RoofSoffit"] = mat

    # 3. Iconic Bright Ivory-White Sculptural Roof Fascia & C-Columns (Zaha Hadid signature white!)
    mat, nodes, links, bsdf = _new_mat("ZBAD_WhiteFascia")
    bsdf.inputs["Base Color"].default_value = (0.91, 0.89, 0.85, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.22
    bsdf.inputs["Roughness"].default_value = 0.30
    mats["WhiteFascia"] = mat

    # 4. Warm Bronze-Aluminum Secondary Structural Trim & Mullion Frames
    mat, nodes, links, bsdf = _new_mat("ZBAD_BronzeTrim")
    bsdf.inputs["Base Color"].default_value = (0.36, 0.24, 0.15, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.68
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["BronzeTrim"] = mat

    # 5. Sweeping Diagrid Skylight Ribbons & Central Hexagonal Flower Oculus
    mat, nodes, links, bsdf = _new_mat("ZBAD_SkylightGlass")
    t_alb = _add_tex(nodes, links, "zbad_skylight_albedo.png", "sRGB", (-440, 180))
    t_emi = _add_tex(nodes, links, "zbad_skylight_emissive.png", "sRGB", (-440, -160))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.52
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Emission Strength"].default_value = 0.22
    mats["SkylightGlass"] = mat

    # 6. Sloped Multi-Story Glass Curtain Wall (hooked to night glow in Three.js!)
    mat, nodes, links, bsdf = _new_mat("ZBAD_CurtainGlass")
    t_alb = _add_tex(nodes, links, "zbad_curtain_albedo.png", "sRGB", (-440, 220))
    t_rgh = _add_tex(nodes, links, "zbad_curtain_roughness.png", "Non-Color", (-440, -20))
    t_emi = _add_tex(nodes, links, "zbad_curtain_emissive.png", "sRGB", (-440, -260))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.54
    bsdf.inputs["Emission Strength"].default_value = 0.26
    mats["CurtainGlass"] = mat

    # 7. Brushed Silver-White Steel (jet bridges, balustrades, structural pylons)
    mat, nodes, links, bsdf = _new_mat("ZBAD_SteelWhite")
    bsdf.inputs["Base Color"].default_value = (0.84, 0.85, 0.87, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.45
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["SteelWhite"] = mat

    # 8. Dark Anodized Charcoal Aluminum (mullions, floodlight poles, mechanical louvres)
    mat, nodes, links, bsdf = _new_mat("ZBAD_DarkAluminum")
    bsdf.inputs["Base Color"].default_value = (0.12, 0.14, 0.17, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.62
    bsdf.inputs["Roughness"].default_value = 0.38
    mats["DarkAluminum"] = mat

    # 9. Architectural Concrete (viaduct decks, piers, curbs, foundations, parking walls)
    mat, nodes, links, bsdf = _new_mat("ZBAD_Concrete")
    bsdf.inputs["Base Color"].default_value = (0.64, 0.63, 0.60, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.85
    mats["Concrete"] = mat

    # 10. Multi-Level Departure Viaduct Asphalt Roadway
    mat, nodes, links, bsdf = _new_mat("ZBAD_ViaductRoad")
    t_rd = _add_tex(nodes, links, "zbad_viaduct_road.png", "sRGB", (-420, 120))
    links.new(t_rd.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.03
    bsdf.inputs["Roughness"].default_value = 0.84
    mats["ViaductRoad"] = mat

    # 11. Curved Multi-Level Parking Garage Roof Deck
    mat, nodes, links, bsdf = _new_mat("ZBAD_ParkingDeck")
    t_pk = _add_tex(nodes, links, "zbad_parking_deck.png", "sRGB", (-420, 120))
    links.new(t_pk.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.86
    mats["ParkingDeck"] = mat

    # 12. Chinese Courtyard Garden Foliage (5 Pier Tip Gardens + Parking Courtyard Trees)
    mat, nodes, links, bsdf = _new_mat("ZBAD_Foliage")
    bsdf.inputs["Base Color"].default_value = (0.15, 0.30, 0.12, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.90
    mats["Foliage"] = mat

    # 13. Jet Bridge Side Glass
    mat, nodes, links, bsdf = _new_mat("ZBAD_BridgeGlass")
    bsdf.inputs["Base Color"].default_value = (0.16, 0.28, 0.40, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.58
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Emission Color"].default_value = (0.95, 0.78, 0.48, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.18
    mats["BridgeGlass"] = mat

    # 14. Dark Rubber (jet bridge docking hoods & bogie tires)
    mat, nodes, links, bsdf = _new_mat("ZBAD_DarkRubber")
    bsdf.inputs["Base Color"].default_value = (0.06, 0.06, 0.07, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.02
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["DarkRubber"] = mat

    # 15. Warm Architectural Accent / Floodlight Emissive
    mat, nodes, links, bsdf = _new_mat("ZBAD_WarmLight")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.94, 0.80, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.86, 0.56, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 1.8
    mats["WarmLight"] = mat

    return mats
