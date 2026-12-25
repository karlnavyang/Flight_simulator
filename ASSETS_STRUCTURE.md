# 飞行模拟项目素材目录结构说明

项目根目录：`c:\Users\shane\vibecoding\Flight Simulator\`

## 总体概览

| 目录 | 用途 | 文件数 | 占用体积 |
| :--- | :--- | ---: | ---: |
| `model/` | 7 款飞机 3D 模型（`.glb`，含标准与无 Logo 版） | 16 | 2.90 MB |
| `terrain/` | 京津冀晋鲁及川藏滇离线高程、卫星、VIIRS夜光瓦片及商用机场跑道数据 | 15,782 | ~676 MB |
| `aircraft/` | 机型物理、气动、几何缩放与相机配置 | 2 | 0.01 MB |
| `environment/` | 天空光照预设、云层/水面/跑道沥青贴图及跑道标线生成器 | 7 | 0.24 MB |
| `hud/` | Canvas 2D 航空 HUD 抬头显示模块与调试预览页 | 4 | 0.02 MB |
| `audio/` | Web Audio 飞行声效混音器与 7 个合成 `.wav` 音效 | 9 | 0.96 MB |

---

## 完整目录树

```text
Flight Simulator/
├── ASSETS_STRUCTURE.md                      # 本素材目录结构总览文件
│
├── model/                                   # 3D 飞机模型（来源: amvlab/aircraft-models, CC BY 4.0）
│   ├── A320.glb                             # Airbus A320 标准涂装 (254,400 bytes)
│   ├── A320_nologo.glb                      # Airbus A320 无 Logo 素模 (250,472 bytes)
│   ├── A350.glb                             # Airbus A350 标准涂装 (224,276 bytes)
│   ├── A350_nologo.glb                      # Airbus A350 无 Logo 素模 (221,828 bytes)
│   ├── A380.glb                             # Airbus A380 标准涂装 (241,580 bytes)
│   ├── A380_nologo.glb                      # Airbus A380 无 Logo 素模 (239,072 bytes)
│   ├── B737.glb                             # Boeing 737 标准涂装 (242,480 bytes)
│   ├── B737_nologo.glb                      # Boeing 737 无 Logo 素模 (174,108 bytes)
│   ├── B787.glb                             # Boeing 787 标准涂装 (198,496 bytes)
│   ├── B787_nologo.glb                      # Boeing 787 无 Logo 素模 (200,652 bytes)
│   ├── drone.glb                            # 多旋翼无人机标准版 (204,256 bytes)
│   ├── drone_nologo.glb                     # 多旋翼无人机素模版 (200,704 bytes)
│   ├── EVTOL.glb                            # 电动垂直起降飞行器标准版 (192,712 bytes)
│   ├── EVTOL_nologo.glb                     # 电动垂直起降飞行器素模版 (188,348 bytes)
│   ├── LICENSE                              # CC BY 4.0 开源许可
│   └── README.md                            # 模型来源与画廊说明
│
├── terrain/                                 # 离线地理高程、卫星影像与机场数据库
│   ├── manifest.json                        # 区域范围、缩放级别、瓦片及机场统计清单
│   ├── README.md                            # 瓦片范围、Terrarium 解码公式与数据来源说明
│   ├── airports/                            # 机场、跑道与导航台数据（来源: OurAirports, Public Domain）
│   │   ├── airports.csv                     # 全球所有机场数据，86,483 条 (12.18 MB)
│   │   ├── runways.csv                      # 全球所有跑道数据，49,942 条 (3.90 MB)
│   │   ├── navaids.csv                      # 全球导航台 VOR/NDB/ILS/DME 数据 (1.45 MB)
│   │   ├── north_china_shandong_airports.json # 京津冀晋鲁 28 座商业航班民航机场 JSON，北京仅保留首都与大兴，已过滤小型通用/非商业机场 (26,738 bytes)
│   │   ├── southwest_china_airports.json    # 川藏滇 40 座商业航班民航机场 JSON（四川 17、云南 15、西藏 8），已过滤小型通用/非商业机场 (30,672 bytes)
│   │   └── china_airports.json              # 中国全境 789 座机场与跑道结构化 JSON (424,652 bytes)
│   ├── elevation/                           # AWS Terrarium 高程瓦片（7,627 份 PNG，498.94 MB）
│   │   └── {z}/{x}/{y}.png                  # z=6..10 华北/山东/川藏滇全境；z=11..12 重点城市群；z=11..14 26座枢纽与高原奇观机场近景
│   ├── satellite/                           # ESRI World Imagery 卫星贴图（7,627 份 JPG，128.42 MB）
│   │   └── {z}/{x}/{y}.jpg                  # 与 elevation/{z}/{x}/{y}.png 一一对应
│   └── nightlights/                         # NASA GIBS VIIRS Black Marble 夜间灯光贴图（520 份 PNG，30.83 MB）
│       └── 8/{x}/{y}.png                    # z=8 覆盖华北/山东、川藏滇与世界奇观区域
│
├── aircraft/                                # 机型物理与气动参数
│   ├── aircraft_specs.json                  # 7 款机型的质量、推力、速度包线、升阻力系数及缩放参数
│   └── README.md                            # 参数单位与字段说明
│
├── environment/                             # 天空、云层、水面与跑道贴图资源
│   ├── sky_presets.json                     # 5 套大气散射、光照与雾效预设 (morning/noon/sunset/overcast/night)
│   ├── runwayTextureGenerator.js            # ICAO 跑道标线 Canvas 动态生成器（跑道号/中线/接地带/钢琴键）
│   ├── README.md                            # 环境配置与贴图说明
│   └── textures/
│       ├── cloud_soft.png                   # 256×256 RGBA 积云软粒子贴图 (36,610 bytes)
│       ├── cloud_wispy.png                  # 256×256 RGBA 高空卷云贴图 (20,604 bytes)
│       ├── runway_asphalt.png               # 512×512 无缝跑道沥青底图 (72,825 bytes)
│       └── water_normal.png                 # 256×256 无缝水面波纹法线图 (117,796 bytes)
│
├── hud/                                     # 飞行仪表与 HUD 抬头显示模块
│   ├── FlightHUD.js                         # Canvas 2D HUD 渲染器（地平仪/空速/高度/航向/FPM/告警）
│   ├── hud_config.json                      # HUD 配色、字体与告警阈值配置
│   ├── hud_preview.html                     # 独立 HUD 交互调试预览页
│   └── README.md                            # HUD 模块说明
│
└── audio/                                   # 飞行音效素材与 Web Audio 混音器
    ├── FlightAudio.js                       # Web Audio 混音控制模块（按油门与空速动态调制）
    ├── jet_engine_loop.wav                  # 喷气涡扇发动机循环音效 (264,644 bytes)
    ├── prop_rotor_loop.wav                  # 旋翼/螺旋桨循环音效 (176,444 bytes)
    ├── wind_loop.wav                        # 气动风噪循环音效 (264,644 bytes)
    ├── touchdown.wav                        # 起落架触地摩擦与撞击音效 (61,784 bytes)
    ├── gear_transit.wav                     # 起落架收放液压机械音效 (88,244 bytes)
    ├── stall_warning.wav                    # 失速告警音 (66,194 bytes)
    ├── terrain_pullup.wav                   # 近地/拉升告警音 (75,014 bytes)
    └── README.md                            # 音效说明
```

## 关键数据约定（便于后续开发对接）

1. **高程解码**：`terrain/elevation/{z}/{x}/{y}.png` 使用 Terrarium 编码，真实海拔（米）为 `R * 256 + G + B / 256 - 32768`。
2. **模型尺寸归一化**：`model/*.glb` 原始导出尺度各不相同，加载后需用 Three.js `Box3` 计算实际包围盒并结合 `aircraft/aircraft_specs.json` 中的 `targetWingspanMeters` 缩放到统一米制世界尺度。
3. **机场数据检索与创建规范**：开发京津冀晋鲁起降时优先读取 `terrain/airports/north_china_shandong_airports.json`（内含 `ZBAA`、`ZBAD`、`ZBTJ`、`ZBSJ`、`ZBYN`、`ZSJN`、`ZSQD` 等 28 座可起降商业航班的民航机场，其中北京仅保留首都与大兴两座大型商业机场）；以后扩展其它地区或全球机场数据时，统一仅创建能起降定期商业航班的民航机场（`scheduled_service = true`），不创建小型通用机场或非商业/军用场站。
