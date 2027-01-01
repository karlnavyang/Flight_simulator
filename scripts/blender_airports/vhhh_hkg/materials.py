"""PBR Principled BSDF materials for Hong Kong International Airport (VHHH / HKG)."""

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


def build_hkg_materials():
    """Return ordered list of PBR materials and name->index mapping for BMesh material indices."""
    mats = []

    def reg(mat):
        mats.append(mat)
        return len(mats) - 1

    # 0. HKG_T1VaultRoof — Norman Foster bright silver-grey corrugated aerospace vault roof
    m, nt, b = _new_mat("HKG_T1VaultRoof")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_t1_vault_roof_albedo.png", "sRGB")
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image("hkg_t1_vault_roof_rough.png", "Non-Color")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_r.outputs["Color"], b.inputs["Roughness"])
    b.inputs["Metallic"].default_value = 0.56
    reg(m)

    # 1. HKG_WaveRoof — Sleek titanium blue-silver roof (T2, Midfield Concourse, 3RS T2 Concourse)
    m, nt, b = _new_mat("HKG_WaveRoof")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_wave_roof_albedo.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.65
    b.inputs["Roughness"].default_value = 0.30
    reg(m)

    # 2. HKG_NSCRoof — Architectural coastal slate-metallic roof (NSC, HAECO hangars, HACTL)
    m, nt, b = _new_mat("HKG_NSCRoof")
    b.inputs["Base Color"].default_value = (0.28, 0.34, 0.40, 1.0)
    b.inputs["Metallic"].default_value = 0.52
    b.inputs["Roughness"].default_value = 0.38
    reg(m)

    # 3. HKG_CurtainGlass — Structural coastal teal-blue glazing with crisp night interior glow
    m, nt, b = _new_mat("HKG_CurtainGlass")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_curtain_albedo.png", "sRGB")
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image("hkg_curtain_rough.png", "Non-Color")
    tex_e = nt.nodes.new("ShaderNodeTexImage")
    tex_e.image = _load_image("hkg_curtain_emissive.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_r.outputs["Color"], b.inputs["Roughness"])
    nt.links.new(tex_e.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Metallic"].default_value = 0.32
    b.inputs["Emission Strength"].default_value = 0.06  # Subtle daytime, Three.js boosts to 1.15 at night
    reg(m)

    # 4. HKG_SkylightGlass — Iconic Foster longitudinal skylight glass ribbons
    m, nt, b = _new_mat("HKG_SkylightGlass")
    b.inputs["Base Color"].default_value = (0.64, 0.80, 0.90, 1.0)
    b.inputs["Metallic"].default_value = 0.22
    b.inputs["Roughness"].default_value = 0.14
    b.inputs["Emission Color"].default_value = (0.94, 0.97, 1.0, 1.0)
    b.inputs["Emission Strength"].default_value = 0.14
    reg(m)

    # 5. HKG_SkyBridgeGlass — Panoramic steel-truss diagrid glazing for the 200m Sky Bridge
    m, nt, b = _new_mat("HKG_SkyBridgeGlass")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_skybridge_glass.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.42
    b.inputs["Roughness"].default_value = 0.22
    b.inputs["Emission Color"].default_value = (0.78, 0.88, 0.96, 1.0)
    b.inputs["Emission Strength"].default_value = 0.10
    reg(m)

    # 6. HKG_WhiteFascia — Clean Foster aerospace white structural fascia & vault ribs
    m, nt, b = _new_mat("HKG_WhiteFascia")
    b.inputs["Base Color"].default_value = (0.86, 0.88, 0.90, 1.0)
    b.inputs["Metallic"].default_value = 0.28
    b.inputs["Roughness"].default_value = 0.34
    reg(m)

    # 7. HKG_SteelTruss — Exposed light steel trusses, columns & Sky Bridge frame
    m, nt, b = _new_mat("HKG_SteelTruss")
    b.inputs["Base Color"].default_value = (0.62, 0.66, 0.70, 1.0)
    b.inputs["Metallic"].default_value = 0.68
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    # 8. HKG_Concrete — Coastal precast concrete plinths, piers & service decks
    m, nt, b = _new_mat("HKG_Concrete")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_concrete_plinth.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.04
    b.inputs["Roughness"].default_value = 0.84
    reg(m)

    # 9. HKG_RoadAsphalt — Hong Kong Airport Express / departure viaduct roadway
    m, nt, b = _new_mat("HKG_RoadAsphalt")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("hkg_viaduct_asphalt.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.02
    b.inputs["Roughness"].default_value = 0.80
    reg(m)

    # 10. HKG_DarkTrim — Dark charcoal window frames, mechanical louvers & rail tracks
    m, nt, b = _new_mat("HKG_DarkTrim")
    b.inputs["Base Color"].default_value = (0.14, 0.16, 0.19, 1.0)
    b.inputs["Metallic"].default_value = 0.35
    b.inputs["Roughness"].default_value = 0.50
    reg(m)

    # 11. HKG_Jetbridge — Glass-and-silver modern HKIA boarding bridges
    m, nt, b = _new_mat("HKG_Jetbridge")
    b.inputs["Base Color"].default_value = (0.76, 0.80, 0.84, 1.0)
    b.inputs["Metallic"].default_value = 0.38
    b.inputs["Roughness"].default_value = 0.38
    reg(m)

    # 12. HKG_WarmLight — Interior atrium / apron warm architectural accent lighting
    m, nt, b = _new_mat("HKG_WarmLight")
    b.inputs["Base Color"].default_value = (1.0, 0.90, 0.72, 1.0)
    b.inputs["Roughness"].default_value = 0.25
    b.inputs["Emission Color"].default_value = (1.0, 0.88, 0.66, 1.0)
    b.inputs["Emission Strength"].default_value = 0.58
    reg(m)

    # 13. HKG_RedBeacon — ATC Tower red aviation obstruction beacon
    m, nt, b = _new_mat("HKG_RedBeacon")
    b.inputs["Base Color"].default_value = (0.95, 0.12, 0.10, 1.0)
    b.inputs["Roughness"].default_value = 0.20
    b.inputs["Emission Color"].default_value = (1.0, 0.14, 0.10, 1.0)
    b.inputs["Emission Strength"].default_value = 2.8
    reg(m)

    # 14. HKG_Foliage — Subtropical Hong Kong palm & green landscape strips at GTC/SkyPlaza
    m, nt, b = _new_mat("HKG_Foliage")
    b.inputs["Base Color"].default_value = (0.14, 0.34, 0.15, 1.0)
    b.inputs["Roughness"].default_value = 0.72
    reg(m)

    # 15. HKG_HotelWarm — Regal Airport Hotel champagne-silver curtain wall facade
    m, nt, b = _new_mat("HKG_HotelWarm")
    b.inputs["Base Color"].default_value = (0.72, 0.70, 0.66, 1.0)
    b.inputs["Metallic"].default_value = 0.28
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    idx = {m.name: i for i, m in enumerate(mats)}
    return mats, idx
