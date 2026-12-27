# 飞行模拟项目素材目录结构与空域扩展指南

项目根目录：`c:\Users\shane\vibecoding\Flight Simulator\`

> **扩充新空域数据前必读**：本文件汇总当前素材目录、离线瓦片索引、机场数据库结构与前端接入点。以后新增任何地区/空域的地形、卫星图、夜光或机场数据前，请先查阅本文档的目录树与「新增空域数据标准接入清单」。

## 总体概览

| 目录 | 用途 | 文件数 | 占用体积 |
| :--- | :--- | ---: | ---: |
| `model/` | 飞机与航站楼 3D 模型（含基础 `.glb`、无 Logo 素模、高精度 `*_hq.glb`、Blender 源文件及驾驶舱模型） | 31 | 21.00 MB |
| `assets/` | Draco 几何解压运行时（供高精度 `*_hq.glb` 模型加载） | 3 | 0.73 MB |
| `terrain/` | 离线高程、卫星影像、VIIRS 夜间灯光瓦片及全球/区域商用机场跑道数据库 | 30,169 | 1,241.98 MB |
| `src/data/` | 前端运行时离线瓦片索引 JSON（直接决定哪些本地瓦片被优先加载） | 2 | 0.09 MB |
| `aircraft/` | 机型物理、气动、几何缩放与相机配置 | 2 | 0.01 MB |
| `environment/` | 天空光照预设、云层/水面/跑道沥青贴图及跑道标线生成器 | 7 | 0.25 MB |
| `hud/` | Canvas 2D 航空 HUD 抬头显示模块与调试预览页 | 4 | 0.02 MB |
| `audio/` | Web Audio 飞行声效混音器与 7 个合成 `.wav` 音效 | 9 | 1.26 MB |

---

## 完整目录树

```text
Flight Simulator/
├── ASSETS_STRUCTURE.md                        # 本素材目录结构总览与空域扩展指南（新增空域前必读）
│
├── model/                                     # 3D 飞机与地标航站楼模型（31 个文件，21.00 MB）
│   ├── A320.glb / A320_nologo.glb             # Airbus A320 基础涂装 / 素模
│   ├── A320_hq.glb / A320_hq.blend            # Airbus A320 高精度模型及 Blender 源文件
│   ├── A350.glb / A350_nologo.glb             # Airbus A350 基础涂装 / 素模
│   ├── A350_hq.glb / A350_hq.blend            # Airbus A350 高精度模型及 Blender 源文件
│   ├── A380.glb / A380_nologo.glb             # Airbus A380 基础涂装 / 素模
│   ├── A380_hq.glb / A380_hq.blend            # Airbus A380 高精度模型及 Blender 源文件
│   ├── B737.glb / B737_nologo.glb             # Boeing 737 基础涂装 / 素模
│   ├── B737_hq.glb / B737_hq.blend            # Boeing 737 高精度模型及 Blender 源文件
│   ├── B747_hq.glb / B747_hq.blend            # Boeing 747 高精度模型及 Blender 源文件
│   ├── B787.glb / B787_nologo.glb             # Boeing 787 基础涂装 / 素模
│   ├── B787_hq.glb                            # Boeing 787 高精度模型
│   ├── B787_cockpit.glb                       # Boeing 787 3D 驾驶舱模型 (3.66 MB)
│   ├── B787_cockpit_legacy.glb.bak            # 旧版驾驶舱备份
│   ├── drone.glb / drone_nologo.glb           # 多旋翼无人机标准版 / 素模版
│   ├── EVTOL.glb / EVTOL_nologo.glb           # 电动垂直起降飞行器标准版 / 素模版
│   ├── ZBAA_T3_hq.glb                         # 北京首都 T3 航站楼高精度模型 (1.04 MB)
│   ├── ZBAD_Phoenix_hq.glb                    # 北京大兴凤凰航站楼高精度模型 (0.83 MB)
│   ├── LICENSE                                # 模型开源许可
│   └── README.md                              # 模型来源与说明
│
├── assets/                                    # 静态运行依赖
│   └── draco/                                 # Draco 解码器（供 GLTFLoader 加载 HQ 模型）
│       ├── draco_decoder.js                   # (512,465 bytes)
│       ├── draco_decoder.wasm                 # (192,420 bytes)
│       └── draco_wasm_wrapper.js              # (58,456 bytes)
│
├── src/data/                                  # 运行时离线瓦片索引（新增离线瓦片后必须同步更新）
│   ├── tile_index.json                        # 高程/卫星配对瓦片索引 {"6":["x/y",...],...,"14":[...]}（当前已入索引 9,435 组）
│   └── viirs_index.json                       # VIIRS z=8 夜间灯光瓦片索引 {"z":8,"tiles":["x/y",...]}（当前已入索引 555 张，5,378 bytes）
│
├── terrain/                                   # 离线地理高程、卫星影像、夜光与机场数据库
│   ├── manifest.json                          # 已入索引区域范围、缩放级别、瓦片及机场统计清单
│   ├── README.md                              # 瓦片范围、Terrarium 解码公式与数据来源说明
│   ├── airports/                              # 机场、跑道与导航台数据（来源: OurAirports, Public Domain）
│   │   ├── airports.csv                       # 全球所有机场原始表，86,483 条 (12.18 MB)
│   │   ├── runways.csv                        # 全球所有跑道原始表，49,942 条 (3.90 MB)
│   │   ├── navaids.csv                        # 全球导航台 VOR/NDB/ILS/DME 原始表 (1.45 MB)
│   │   ├── china_airports.json                # 中国全境 789 座机场与跑道结构化 JSON (424,652 bytes)
│   │   ├── north_china_shandong_airports.json # [已接入] 京津冀晋鲁 28 座商业航班机场 JSON（北京仅保留首都/大兴）(26,738 bytes)
│   │   ├── southwest_china_airports.json      # [已接入] 川藏滇 40 座商业航班机场 JSON（四川 17、云南 15、西藏 8）(30,672 bytes)
│   │   ├── french_polynesia_airports.json     # [已接入] 法属波利尼西亚 2 座机场 JSON（NTAA 国际枢纽 + NTTB 波拉波拉观景机场，仅在用跑道）(1,782 bytes)
│   │   └── xinjiang_airports.json             # [未接入] 新疆 27 座商业航班机场 JSON（尚未在 src/world/airports.js 中加载）(19,046 bytes)
│   ├── elevation/                             # AWS Terrarium 高程瓦片（已入索引 9,435 份 / 磁盘实存 14,680 份，957.41 MB）
│   │   └── {z}/{x}/{y}.png                    # Web Mercator XYZ，z=6..14
│   ├── satellite/                             # ESRI World Imagery 卫星贴图（已入索引 9,435 份 / 磁盘实存 14,680 份，223.54 MB）
│   │   └── {z}/{x}/{y}.jpg                    # 与 elevation/{z}/{x}/{y}.png 一一对应
│   └── nightlights/                           # NASA GIBS VIIRS Black Marble 夜间灯光贴图（已入索引 555 份 / 磁盘实存 799 份，42.99 MB）
│       └── 8/{x}/{y}.png                      # 固定 z=8
│
├── aircraft/                                  # 机型物理与气动参数
│   ├── aircraft_specs.json                    # 机型质量、推力、速度包线、升阻力系数及缩放参数
│   └── README.md                              # 参数单位与字段说明
│
├── environment/                               # 天空、云层、水面与跑道贴图资源
│   ├── sky_presets.json                       # 5 套大气散射、光照与雾效预设 (morning/noon/sunset/overcast/night)
│   ├── runwayTextureGenerator.js              # ICAO 跑道标线 Canvas 动态生成器（跑道号/中线/接地带/钢琴键）
│   ├── README.md                              # 环境配置与贴图说明
│   └── textures/
│       ├── cloud_soft.png                     # 256×256 RGBA 积云软粒子贴图 (36,610 bytes)
│       ├── cloud_wispy.png                    # 256×256 RGBA 高空卷云贴图 (20,604 bytes)
│       ├── runway_asphalt.png                 # 512×512 无缝跑道沥青底图 (72,825 bytes)
│       └── water_normal.png                   # 256×256 无缝水面波纹法线图 (117,796 bytes)
│
├── hud/                                       # 飞行仪表与 HUD 抬头显示模块
│   ├── FlightHUD.js                           # Canvas 2D HUD 渲染器（地平仪/空速/高度/航向/FPM/告警）
│   ├── hud_config.json                        # HUD 配色、字体与告警阈值配置
│   ├── hud_preview.html                       # 独立 HUD 交互调试预览页
│   └── README.md                              # HUD 模块说明
│
└── audio/                                     # 飞行音效素材与 Web Audio 混音器
    ├── FlightAudio.js                         # Web Audio 混音控制模块（按油门与空速动态调制）
    ├── jet_engine_loop.wav                    # 喷气涡扇发动机循环音效 (529,244 bytes)
    ├── prop_rotor_loop.wav                    # 旋翼/螺旋桨循环音效 (176,444 bytes)
    ├── wind_loop.wav                          # 气动风噪循环音效 (264,644 bytes)
    ├── touchdown.wav                          # 起落架触地摩擦与撞击音效 (101,472 bytes)
    ├── gear_transit.wav                       # 起落架收放液压机械音效 (88,244 bytes)
    ├── stall_warning.wav                      # 失速告警音 (66,194 bytes)
    ├── terrain_pullup.wav                     # 近地/拉升告警音 (75,014 bytes)
    └── README.md                              # 音效说明
```

### 当前已接入索引的瓦片统计（`src/data/tile_index.json`）

| 缩放级别 | `z=6` | `z=7` | `z=8` | `z=9` | `z=10` | `z=11` | `z=12` | `z=13` | `z=14` | 合计 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 配对瓦片数（高程 + 卫星） | 52 | 151 | 339 | 1,212 | 3,614 | 388 | 1,125 | 606 | 1,948 | **9,435** |

- 夜间灯光索引 `src/data/viirs_index.json`：`z=8` 共 **555** 张。
- 磁盘上另有 **5,245 组** `elevation`/`satellite` 与 **244 张** `nightlights` 预存文件尚未写入 `src/data/*_index.json`（及 `xinjiang_airports.json` 尚未接入 `src/world/airports.js`）；扩充新空域时请按需显式合并，避免误把未完成的离线瓦片混入索引。

---

## 关键数据约定

1. **高程解码与海平面**：
   - `terrain/elevation/{z}/{x}/{y}.png` 使用 AWS Terrarium 编码：`elevationMeters = R * 256 + G + B / 256 - 32768`。
   - 保持下载的原始 PNG 不变；海洋负高程（海底地形）由 `ClipmapTextureStack.js` 渲染时统一钳制到 `0.0 m`（平顺衔接海面水体着色器）。
2. **瓦片本地路径与线上 URL 轴序（易错点）**：
   - **高程**（Terrarium）：本地 `terrain/elevation/{z}/{x}/{y}.png` ← `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`
   - **卫星**（ESRI World Imagery）：本地 `terrain/satellite/{z}/{x}/{y}.jpg` ← `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`（**注意 URL 是 `z/y/x`**）
   - **夜间灯光**（NASA GIBS VIIRS Level 8）：本地 `terrain/nightlights/8/{x}/{y}.png` ← `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`（**注意 URL 是 `z/y/x`**）
3. **模型尺寸归一化**：`model/*.glb` 原始导出尺度各不相同，加载后需用 Three.js `Box3` 计算实际包围盒并结合 `aircraft/aircraft_specs.json` 中的 `targetWingspanMeters` 缩放到统一米制世界尺度。
4. **机场筛选永久规则**：新增任何地区或全球机场数据时，**统一仅收录可起降定期商业航班的民航机场**（`scheduled_service = true`，优先 `large_airport` / `medium_airport`，且仅保留 `closed = false` 的在用跑道）；**严禁收录**小型通用机场（GA）、军用场站（Air Base）、无定期商业航班的专机/非商业机场、直升机场（`heliport`）、水上机场（`seaplane_base`）、已关闭机场（`closed`）及重复条目。

---

## 新增空域/区域数据标准接入清单（扩充前必读）

以后每次新增地区/空域时，按以下顺序逐项完成：

1. **提取区域机场 JSON**：
   - 从 `terrain/airports/airports.csv` 与 `terrain/airports/runways.csv` 提取（遵循上述商业航班筛选规则，剔除 `closed = 1` 跑道）。
   - 命名为 `terrain/airports/<region>_airports.json`，字段与 `north_china_shandong_airports.json` / `southwest_china_airports.json` / `french_polynesia_airports.json` 保持一致。
2. **下载离线瓦片（保持 `elevation` 与 `satellite` 严格 1:1 配对）**：
   - 广域底图 / 航道走廊：`z = 6..10`（确保 `MapNavModalUI` 与 `MissionPlannerUI` 缩放时不出现黑边）。
   - 重点岛屿 / 山谷 / 城市群：`z = 11..12`。
   - 核心商业机场近景：`z = 12..14`（至少覆盖机场周边及进近端 10–15 km）。
   - 夜间灯光 `terrain/nightlights/8/{x}/{y}.png`：固定 `z = 8` 覆盖该空域。
3. **更新运行时瓦片索引**：
   - `src/data/tile_index.json`（格式：`{"6":["x/y",...],...,"14":[...]}`，被 `TerrainManager.js`、`MapNavModalUI.js`、`MissionPlannerUI.js`、`RouteProfileEngine.js` 共同读取）。
   - `src/data/viirs_index.json`（格式：`{"z":8,"tiles":["x/y",...]}`，被 `NightLightsStack.js` 读取）。
4. **注册机场与分区元数据（`src/world/airports.js`）**：
   - 在 `PROVINCE_BY_REGION` 添加对应 ISO Region 键。
   - 在 `COUNTRY_SEARCH_ALIASES`、`STATE_SEARCH_ALIASES` 添加中英文检索词。
   - 在 `AIRPORT_CN_META` 添加中文名、`continent`、`country`、`state`、`province`、`city`、`priority`、`archStyle`、`terminalSide`（`+1` 右侧 / `-1` 左侧，按 LE→HE 方向），核心景观机场可选 `isWorldWonder: true` 与 `wonderTag`。
   - 在 `loadBeijingHebeiAirports()` 中新增 `fetch('./terrain/airports/<region>_airports.json')` 并合入 `raw`。
5. **同步任务规划与放大地图的卫星底图（`src/ui/MissionPlannerUI.js` & `src/ui/MapNavModalUI.js`）**：
   - 确认**飞行任务制定界面**（`ESC` → 飞行任务制定，`MissionPlannerUI.js`）与**放大地图/导航视图**（`Ctrl+M`，`MapNavModalUI.js`）均能覆盖新空域的卫星影像：
     - 离线优先：依赖第 3 步更新的 `src/data/tile_index.json`（至少覆盖 `z = 6..10`），确保离线模式下不出现黑屏/缺块。
     - 在线兜底：确认两处均已保留全球缩放范围（`MissionPlannerUI` `Z1.8..12.5`、`MapNavModalUI` `Z1.8..14.5`）及 ESRI World Imagery 在线回退（`ONLINE_ESRI_SAT_URL`），以便阿尔卑斯山（`LOWI`/`LSGS`）等未预置离线瓦片的新空域也能正常显示卫星底图。
     - 跨半球/经纬度边界检查：确认中心点与平移钳制范围覆盖全球（`lat ∈ [-80, 80]`、`lon ∈ [-179.5, 179.5]`），避免硬编码北半球/东半球范围；同时核查网格标签与起降/路点列表中的坐标显示正确区分 `N/S` 与 `E/W`（防止南/西半球如大溪地显示为负值 `°N/°E`）。
     - 航线与机场交互核查：确认目标机场下拉框（`mission-dest-select`）、`centerOnPlayer()`、`centerOnRoute()` 与航线全览缩放均能正确定位到新空域机场及跨区域长航线。
6. **同步清单与文档**：
   - 更新 `terrain/manifest.json`（区域 `regions`、瓦片数、MB 体积、机场统计）。
   - 更新 `terrain/README.md` 与本文件 `ASSETS_STRUCTURE.md`。
7. **验证**：
   - 用 Node ESM 脚本验证 `loadBeijingHebeiAirports()` 与 `resolveAirportRunwaysLocal()` 无重复 ICAO、跑道长度/航向正常。
   - 抽样检查核心机场 `z=14` 瓦片及 `z=8` 夜光瓦片均已命中 `tile_index.json` / `viirs_index.json`。
   - 实际打开 **ESC → 飞行任务制定** 与 **`Ctrl+M` 地图导航** 切换至新空域机场，确认卫星地图底图、网格坐标（`N/S`/`E/W`）、机场图标与航线全览缩放均正常渲染（含在线/离线场景）。
   - 运行 `npm run build` 确认打包无报错。

### 当前已接入区域机场一览（共 73 座）

- **华北与山东**（`north_china_shandong_airports.json`，28 座）：北京 2、天津 1、河北 6、山西 8、山东 11
- **川藏滇西南高原**（`southwest_china_airports.json`，40 座）：四川 17、云南 15、西藏 8
- **法属波利尼西亚 / 大溪地**（`french_polynesia_airports.json`，2 座）：`NTAA`（PPT）大溪地法阿国际机场 + `NTTB`（BOB）波拉波拉观景机场（均列为世界奇观，仅保留在用跑道）
- **全球奇观机场**（内置于 `src/world/airports.js`，3 座）：`LOWI` 因斯布鲁克、`LSGS` 锡永（以上两座已补齐 941 组阿尔卑斯山离线高程/卫星瓦片 + 离线 `z=8` 夜光）、`VNLK` 卢卡拉（在线流式）
