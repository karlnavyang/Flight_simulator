"""Blender 5.2 PBR material library for Dubai International Airport (OMDB / DXB).

All materials use Principled BSDF + packed image textures so both Blender EEVEE renders
and Three.js WebGPU glTF 2.0 imports render crisply with accurate day/night lighting.
"""

from pathlib import Path
import bpy

TEX_DIR = Path(__file__).resolve().parent / "textures"


def _load_packed_image(filename, colorspace="sRGB"):
    path = TEX_DIR / filename
    if not path.exists():
        from generate_textures import generate_all_textures
        generate_all_textures()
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


def build_dxb_materials():
    """Create and return the full dictionary of OMDB/DXB PBR materials."""
    mats = {}

    # 1. Concourse A & B Iconic Aerospace Titanium-Silver Curved Roof Shell
    mat, nodes, links, bsdf = _new_mat("DXB_TitaniumRoof")
    t_alb = _add_tex(nodes, links, "dxb_silver_roof_albedo.png", "sRGB", (-440, 180))
    t_rgh = _add_tex(nodes, links, "dxb_silver_roof_roughness.png", "Non-Color", (-440, -120))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    bsdf.inputs["Metallic"].default_value = 0.72
    mats["TitaniumRoof"] = mat

    # 2. Concourse C & Terminal 1 Bright Pearl-Silver Cladding Roof
    mat, nodes, links, bsdf = _new_mat("DXB_ConcourseCRoof")
    t_alb = _add_tex(nodes, links, "dxb_silver_roof_albedo.png", "sRGB", (-440, 180))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.56
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["ConcourseCRoof"] = mat

    # 3. Sculptural Bright Desert-White Fascia, Arch Ribs & ATC Tower Shaft
    mat, nodes, links, bsdf = _new_mat("DXB_WhiteFascia")
    bsdf.inputs["Base Color"].default_value = (0.93, 0.92, 0.89, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.24
    bsdf.inputs["Roughness"].default_value = 0.28
    mats["WhiteFascia"] = mat

    # 4. Warm Arabian Gold Architectural Trim & Canopy Soffit Accents
    mat, nodes, links, bsdf = _new_mat("DXB_GoldTrim")
    bsdf.inputs["Base Color"].default_value = (0.82, 0.66, 0.34, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.78
    bsdf.inputs["Roughness"].default_value = 0.28
    mats["GoldTrim"] = mat

    # 5. Emirates Iconic Crimson-Red Brand Accent Band (Terminal 3 Forecourt & Engineering)
    mat, nodes, links, bsdf = _new_mat("DXB_EmiratesRed")
    bsdf.inputs["Base Color"].default_value = (0.76, 0.10, 0.14, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.25
    bsdf.inputs["Roughness"].default_value = 0.32
    mats["EmiratesRed"] = mat

    # 6. Longitudinal Diagrid Skylight Clerestory Glass
    mat, nodes, links, bsdf = _new_mat("DXB_SkylightGlass")
    t_alb = _add_tex(nodes, links, "dxb_skylight_albedo.png", "sRGB", (-440, 180))
    t_emi = _add_tex(nodes, links, "dxb_skylight_emissive.png", "sRGB", (-440, -160))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.56
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Emission Strength"].default_value = 0.22
    mats["SkylightGlass"] = mat

    # 7. Sapphire-Silver Reflective Terminal Curtain Wall Glass (hooked to night glow in Three.js!)
    mat, nodes, links, bsdf = _new_mat("DXB_CurtainGlass")
    t_alb = _add_tex(nodes, links, "dxb_curtain_albedo.png", "sRGB", (-440, 220))
    t_rgh = _add_tex(nodes, links, "dxb_curtain_roughness.png", "Non-Color", (-440, -20))
    t_emi = _add_tex(nodes, links, "dxb_curtain_emissive.png", "sRGB", (-440, -260))
    links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(t_emi.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Metallic"].default_value = 0.64
    bsdf.inputs["Emission Strength"].default_value = 0.06
    mats["CurtainGlass"] = mat

    # 8. Brushed Silver-White Aerospace Steel (jet bridges, roof trusses, canopies)
    mat, nodes, links, bsdf = _new_mat("DXB_SteelWhite")
    bsdf.inputs["Base Color"].default_value = (0.86, 0.87, 0.89, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.52
    bsdf.inputs["Roughness"].default_value = 0.30
    mats["SteelWhite"] = mat

    # 9. Dark Charcoal Aluminum (mullions, radar mounts, roof louvres)
    mat, nodes, links, bsdf = _new_mat("DXB_DarkAluminum")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.16, 0.20, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.64
    bsdf.inputs["Roughness"].default_value = 0.36
    mats["DarkAluminum"] = mat

    # 10. Warm Sandstone-Tinted Architectural Concrete (viaduct piers, plinths, retaining walls)
    mat, nodes, links, bsdf = _new_mat("DXB_Concrete")
    bsdf.inputs["Base Color"].default_value = (0.74, 0.71, 0.65, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.84
    mats["Concrete"] = mat

    # 11. Forecourt Elevated Viaduct Roadway
    mat, nodes, links, bsdf = _new_mat("DXB_ViaductRoad")
    t_rd = _add_tex(nodes, links, "dxb_viaduct_road.png", "sRGB", (-420, 120))
    links.new(t_rd.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.03
    bsdf.inputs["Roughness"].default_value = 0.84
    mats["ViaductRoad"] = mat

    # 12. Terminal 3 Shaded Rooftop Parking Deck
    mat, nodes, links, bsdf = _new_mat("DXB_ParkingDeck")
    t_pk = _add_tex(nodes, links, "dxb_parking_deck.png", "sRGB", (-420, 120))
    links.new(t_pk.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.82
    mats["ParkingDeck"] = mat

    # 13. Emirates Engineering Hangar Cladding
    mat, nodes, links, bsdf = _new_mat("DXB_HangarWall")
    t_hg = _add_tex(nodes, links, "dxb_hangar_wall.png", "sRGB", (-420, 120))
    links.new(t_hg.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.35
    bsdf.inputs["Roughness"].default_value = 0.48
    mats["HangarWall"] = mat

    # 14. Dubai Oasis Date Palm Foliage
    mat, nodes, links, bsdf = _new_mat("DXB_PalmFoliage")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.34, 0.14, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["PalmFoliage"] = mat

    # 15. Glazed A380 Jet Bridge Corridor Glass
    mat, nodes, links, bsdf = _new_mat("DXB_BridgeGlass")
    bsdf.inputs["Base Color"].default_value = (0.16, 0.30, 0.44, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.62
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.84, 0.56, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.20
    mats["BridgeGlass"] = mat

    # 16. Dark Rubber (jet bridge docking canopies & bogie tires)
    mat, nodes, links, bsdf = _new_mat("DXB_DarkRubber")
    bsdf.inputs["Base Color"].default_value = (0.06, 0.06, 0.07, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.02
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["DarkRubber"] = mat

    # 17. Warm Architectural Floodlight / Signage Glow
    mat, nodes, links, bsdf = _new_mat("DXB_WarmLight")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.95, 0.82, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.86, 0.56, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 2.0
    mats["WarmLight"] = mat

    return mats
