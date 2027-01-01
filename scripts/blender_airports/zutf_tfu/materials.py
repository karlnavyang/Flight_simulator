"""PBR Principled BSDF materials for Chengdu Tianfu International Airport (ZUTF / TFU)."""

from pathlib import Path
import bpy

TEX_DIR = Path(__file__).resolve().parent / "textures"


def _load_image(filename, colorspace="sRGB"):
    path = str(TEX_DIR / filename)
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    try:
        img.pack()
    except Exception:
        pass
    return img


def _new_mat(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf


def build_tfu_materials():
    mats = []

    def reg(mat):
        mats.append(mat)
        return len(mats) - 1

    # 0. TFU_SunbirdRoof — Pearl-champagne silver aerodynamic standing-seam roof
    m, nt, b = _new_mat("TFU_SunbirdRoof")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("tfu_sunbird_roof_albedo.png", "sRGB")
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image("tfu_sunbird_roof_rough.png", "Non-Color")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_r.outputs["Color"], b.inputs["Roughness"])
    b.inputs["Metallic"].default_value = 0.54
    reg(m)

    # 1. TFU_WarmGold — Chengdu Jinsha Golden Sunbird brushed gold accent trim
    m, nt, b = _new_mat("TFU_WarmGold")
    b.inputs["Base Color"].default_value = (0.86, 0.70, 0.36, 1.0)
    b.inputs["Metallic"].default_value = 0.78
    b.inputs["Roughness"].default_value = 0.26
    reg(m)

    # 2. TFU_CurtainGlass — High-clarity teal-blue structural glazing + warm night interior glow
    m, nt, b = _new_mat("TFU_CurtainGlass")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("tfu_curtain_albedo.png", "sRGB")
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image("tfu_curtain_rough.png", "Non-Color")
    tex_e = nt.nodes.new("ShaderNodeTexImage")
    tex_e.image = _load_image("tfu_curtain_emissive.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_r.outputs["Color"], b.inputs["Roughness"])
    nt.links.new(tex_e.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Metallic"].default_value = 0.30
    b.inputs["Emission Strength"].default_value = 0.06  # Daytime crisp; Three.js boosts to 1.15 at night
    reg(m)

    # 3. TFU_SkylightGlass — Luminous curved skylight ribbons & GTC capsule dome
    m, nt, b = _new_mat("TFU_SkylightGlass")
    b.inputs["Base Color"].default_value = (0.68, 0.84, 0.94, 1.0)
    b.inputs["Metallic"].default_value = 0.24
    b.inputs["Roughness"].default_value = 0.14
    b.inputs["Emission Color"].default_value = (0.96, 0.98, 1.0, 1.0)
    b.inputs["Emission Strength"].default_value = 0.15
    reg(m)

    # 4. TFU_WhiteFascia — Crisp pearl-white overhanging aerodynamic fascia & arch ribs
    m, nt, b = _new_mat("TFU_WhiteFascia")
    b.inputs["Base Color"].default_value = (0.90, 0.91, 0.92, 1.0)
    b.inputs["Metallic"].default_value = 0.26
    b.inputs["Roughness"].default_value = 0.32
    reg(m)

    # 5. TFU_RoofSoffit — Warm illuminated architectural soffit under cantilevered Sunbird eaves
    m, nt, b = _new_mat("TFU_RoofSoffit")
    b.inputs["Base Color"].default_value = (0.84, 0.78, 0.68, 1.0)
    b.inputs["Metallic"].default_value = 0.18
    b.inputs["Roughness"].default_value = 0.42
    b.inputs["Emission Color"].default_value = (1.0, 0.88, 0.68, 1.0)
    b.inputs["Emission Strength"].default_value = 0.08
    reg(m)

    # 6. TFU_Concrete — Precast architectural concrete plinths, piers & parking decks
    m, nt, b = _new_mat("TFU_Concrete")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("tfu_concrete_plinth.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.04
    b.inputs["Roughness"].default_value = 0.84
    reg(m)

    # 7. TFU_RoadAsphalt — Multi-lane departure viaduct roadway
    m, nt, b = _new_mat("TFU_RoadAsphalt")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("tfu_viaduct_asphalt.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.02
    b.inputs["Roughness"].default_value = 0.80
    reg(m)

    # 8. TFU_DarkTrim — Charcoal frames, mechanical louvers & hangar doors
    m, nt, b = _new_mat("TFU_DarkTrim")
    b.inputs["Base Color"].default_value = (0.15, 0.17, 0.20, 1.0)
    b.inputs["Metallic"].default_value = 0.36
    b.inputs["Roughness"].default_value = 0.48
    reg(m)

    # 9. TFU_Jetbridge — Glass-and-silver modern Tianfu passenger boarding bridges
    m, nt, b = _new_mat("TFU_Jetbridge")
    b.inputs["Base Color"].default_value = (0.80, 0.82, 0.85, 1.0)
    b.inputs["Metallic"].default_value = 0.36
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    # 10. TFU_WarmLight — Warm golden atrium & Sunbird courtyard lighting
    m, nt, b = _new_mat("TFU_WarmLight")
    b.inputs["Base Color"].default_value = (1.0, 0.90, 0.70, 1.0)
    b.inputs["Roughness"].default_value = 0.25
    b.inputs["Emission Color"].default_value = (1.0, 0.88, 0.62, 1.0)
    b.inputs["Emission Strength"].default_value = 0.65
    reg(m)

    # 11. TFU_RedBeacon — ATC Tower aviation warning beacon
    m, nt, b = _new_mat("TFU_RedBeacon")
    b.inputs["Base Color"].default_value = (0.96, 0.12, 0.10, 1.0)
    b.inputs["Roughness"].default_value = 0.20
    b.inputs["Emission Color"].default_value = (1.0, 0.14, 0.10, 1.0)
    b.inputs["Emission Strength"].default_value = 2.8
    reg(m)

    # 12. TFU_ParkGrass — Lush Sichuan emerald lawn inside the Circular Sunbird Courtyard & GTC Plaza
    m, nt, b = _new_mat("TFU_ParkGrass")
    b.inputs["Base Color"].default_value = (0.18, 0.38, 0.16, 1.0)
    b.inputs["Roughness"].default_value = 0.86
    reg(m)

    # 13. TFU_WaterPool — Turquoise reflecting pool inside the Circular Sunbird Courtyard
    m, nt, b = _new_mat("TFU_WaterPool")
    b.inputs["Base Color"].default_value = (0.12, 0.44, 0.56, 1.0)
    b.inputs["Metallic"].default_value = 0.12
    b.inputs["Roughness"].default_value = 0.08
    reg(m)

    # 14. TFU_HangarRoof — Metallic slate-silver roof for Air China / Sichuan Airlines maintenance hangars
    m, nt, b = _new_mat("TFU_HangarRoof")
    b.inputs["Base Color"].default_value = (0.44, 0.48, 0.54, 1.0)
    b.inputs["Metallic"].default_value = 0.56
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    idx = {m.name: i for i, m in enumerate(mats)}
    return mats, idx
