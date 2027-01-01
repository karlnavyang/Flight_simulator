"""PBR Principled BSDF materials for Singapore Changi International Airport (WSSS / SIN)."""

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


def build_sin_materials():
    mats = []

    def reg(mat):
        mats.append(mat)
        return len(mats) - 1

    # 0. SIN_JewelDiagrid — Moshe Safdie iconic toroidal glass-and-steel diagrid dome
    m, nt, b = _new_mat("SIN_JewelDiagrid")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("sin_jewel_diagrid_albedo.png", "sRGB")
    tex_e = nt.nodes.new("ShaderNodeTexImage")
    tex_e.image = _load_image("sin_jewel_diagrid_emissive.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_e.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Metallic"].default_value = 0.45
    b.inputs["Roughness"].default_value = 0.16
    b.inputs["Emission Strength"].default_value = 0.12  # Shimmering day, luminous warm jewel at night!
    reg(m)

    # 1. SIN_RainVortex — Glowing 40m indoor waterfall column & pool inside Jewel oculus
    m, nt, b = _new_mat("SIN_RainVortex")
    b.inputs["Base Color"].default_value = (0.58, 0.90, 0.96, 1.0)
    b.inputs["Metallic"].default_value = 0.10
    b.inputs["Roughness"].default_value = 0.08
    b.inputs["Emission Color"].default_value = (0.62, 0.94, 1.0, 1.0)
    b.inputs["Emission Strength"].default_value = 0.85
    reg(m)

    # 2. SIN_T3LouverRoof — SOM Terminal 3 iconic butterfly sun-louver ceiling grid
    m, nt, b = _new_mat("SIN_T3LouverRoof")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("sin_t3_louver_roof.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.48
    b.inputs["Roughness"].default_value = 0.34
    reg(m)

    # 3. SIN_TerminalRoof — Clean architectural pearl-silver metallic roof (T1, T2, T4)
    m, nt, b = _new_mat("SIN_TerminalRoof")
    b.inputs["Base Color"].default_value = (0.78, 0.81, 0.84, 1.0)
    b.inputs["Metallic"].default_value = 0.52
    b.inputs["Roughness"].default_value = 0.34
    reg(m)

    # 4. SIN_CurtainGlass — High-clarity tropical glass curtain wall + warm night departure glow
    m, nt, b = _new_mat("SIN_CurtainGlass")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("sin_curtain_albedo.png", "sRGB")
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image("sin_curtain_rough.png", "Non-Color")
    tex_e = nt.nodes.new("ShaderNodeTexImage")
    tex_e.image = _load_image("sin_curtain_emissive.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(tex_r.outputs["Color"], b.inputs["Roughness"])
    nt.links.new(tex_e.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Metallic"].default_value = 0.30
    b.inputs["Emission Strength"].default_value = 0.06
    reg(m)

    # 5. SIN_SkylightGlass — Luminous skylight strips & T4 petal skylights
    m, nt, b = _new_mat("SIN_SkylightGlass")
    b.inputs["Base Color"].default_value = (0.68, 0.84, 0.92, 1.0)
    b.inputs["Metallic"].default_value = 0.22
    b.inputs["Roughness"].default_value = 0.14
    b.inputs["Emission Color"].default_value = (0.95, 0.98, 1.0, 1.0)
    b.inputs["Emission Strength"].default_value = 0.14
    reg(m)

    # 6. SIN_WhiteFascia — Crisp white structural steel fascia, Jewel ribs & Changi ATC saucer discs
    m, nt, b = _new_mat("SIN_WhiteFascia")
    b.inputs["Base Color"].default_value = (0.90, 0.92, 0.93, 1.0)
    b.inputs["Metallic"].default_value = 0.24
    b.inputs["Roughness"].default_value = 0.32
    reg(m)

    # 7. SIN_TowerGreen — Changi ATC Tower iconic dark emerald-tinted panoramic cab glass
    m, nt, b = _new_mat("SIN_TowerGreen")
    b.inputs["Base Color"].default_value = (0.08, 0.24, 0.22, 1.0)
    b.inputs["Metallic"].default_value = 0.38
    b.inputs["Roughness"].default_value = 0.12
    b.inputs["Emission Color"].default_value = (0.28, 0.72, 0.62, 1.0)
    b.inputs["Emission Strength"].default_value = 0.12
    reg(m)

    # 8. SIN_Concrete — Precast concrete plinths, Skytrain piers & parking structures
    m, nt, b = _new_mat("SIN_Concrete")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("sin_concrete_plinth.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.04
    b.inputs["Roughness"].default_value = 0.84
    reg(m)

    # 9. SIN_RoadAsphalt — Airport Boulevard & Skytrain guideway deck
    m, nt, b = _new_mat("SIN_RoadAsphalt")
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = _load_image("sin_road_asphalt.png", "sRGB")
    nt.links.new(tex_a.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.02
    b.inputs["Roughness"].default_value = 0.80
    reg(m)

    # 10. SIN_DarkTrim — Charcoal louvers, mechanical bays & hangar doors
    m, nt, b = _new_mat("SIN_DarkTrim")
    b.inputs["Base Color"].default_value = (0.14, 0.17, 0.20, 1.0)
    b.inputs["Metallic"].default_value = 0.36
    b.inputs["Roughness"].default_value = 0.48
    reg(m)

    # 11. SIN_Jetbridge — Modern Changi glass-and-silver boarding bridges
    m, nt, b = _new_mat("SIN_Jetbridge")
    b.inputs["Base Color"].default_value = (0.78, 0.82, 0.86, 1.0)
    b.inputs["Metallic"].default_value = 0.36
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    # 12. SIN_ForestGreen — Lush Singapore Shiseido Forest Valley & Airport Boulevard rain trees
    m, nt, b = _new_mat("SIN_ForestGreen")
    b.inputs["Base Color"].default_value = (0.11, 0.36, 0.16, 1.0)
    b.inputs["Roughness"].default_value = 0.78
    reg(m)

    # 13. SIN_WarmLight — Warm golden atrium & Crowne Plaza tropical lattice accent lighting
    m, nt, b = _new_mat("SIN_WarmLight")
    b.inputs["Base Color"].default_value = (1.0, 0.90, 0.70, 1.0)
    b.inputs["Roughness"].default_value = 0.24
    b.inputs["Emission Color"].default_value = (1.0, 0.88, 0.64, 1.0)
    b.inputs["Emission Strength"].default_value = 0.62
    reg(m)

    # 14. SIN_RedBeacon — ATC Tower aviation warning beacon
    m, nt, b = _new_mat("SIN_RedBeacon")
    b.inputs["Base Color"].default_value = (0.96, 0.12, 0.10, 1.0)
    b.inputs["Roughness"].default_value = 0.20
    b.inputs["Emission Color"].default_value = (1.0, 0.14, 0.10, 1.0)
    b.inputs["Emission Strength"].default_value = 2.8
    reg(m)

    # 15. SIN_HangarRoof — SIA Engineering widebody hangar roof
    m, nt, b = _new_mat("SIN_HangarRoof")
    b.inputs["Base Color"].default_value = (0.42, 0.46, 0.52, 1.0)
    b.inputs["Metallic"].default_value = 0.56
    b.inputs["Roughness"].default_value = 0.36
    reg(m)

    idx = {m.name: i for i, m in enumerate(mats)}
    return mats, idx
