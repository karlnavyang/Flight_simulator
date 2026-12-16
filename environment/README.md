# 环境、天空、云层与机场跑道素材 (`environment/`)

本目录存放飞行模拟器所需的环境配置与程序化生成的无缝贴图素材。

## 目录内容

- [sky_presets.json](sky_presets.json)：5 套大气散射与光照预设（`morning` 清晨、`noon` 正午、`sunset` 黄昏、`overcast` 阴天、`night` 夜晚），可直接驱动 Three.js `Sky` 着色器、主方向光、半球环境光与指数雾 `FogExp2`。
- [runwayTextureGenerator.js](runwayTextureGenerator.js)：ICAO 标准机场跑道标线生成器，输入 `terrain/airports/*.json` 中的跑道编号（如 `18L`/`36R`）与长宽，叠加沥青底图即可动态画出跑道接地带、瞄准点、中线与端头钢琴键标线。
- `textures/`：
  - `cloud_soft.png`（256×256 RGBA）：积云软粒子贴图，适合 Billboard 粒子云层。
  - `cloud_wispy.png`（256×256 RGBA）：高空卷云稀薄条纹贴图。
  - `runway_asphalt.png`（512×512 无缝 RGB）：跑道沥青颗粒与轻微胎痕底图。
  - `water_normal.png`（256×256 无缝法线贴图）：水面波纹法线图，用于渤海湾与内陆湖泊。
