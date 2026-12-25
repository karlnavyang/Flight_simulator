# Terrain & Airport Data (`terrain/`)

本目录包含用于飞行模拟程序的离线地理数据：覆盖**北京、天津、河北、山西、山东**（华北/山东）及**四川、云南、西藏**（西南/青藏高原）的多级高程瓦片、卫星影像贴图与 NASA GIBS VIIRS 夜间灯光贴图，以及全球与八省市商用民航机场/跑道/导航台数据（严格仅保留可起降定期商业航班的机场）。

## 目录结构

```
terrain/
├── manifest.json                           # 区域范围、缩放级别、瓦片数与机场统计清单
├── README.md                               # 本说明文档
├── airports/
│   ├── airports.csv                        # OurAirports 全球所有机场数据（86,483 条）
│   ├── runways.csv                         # OurAirports 全球所有跑道数据（49,942 条）
│   ├── navaids.csv                         # OurAirports 全球导航台（VOR/NDB/ILS/DME）
│   ├── north_china_shandong_airports.json  # 京津冀晋鲁商业航班民航机场与跑道结构化 JSON（28 座，仅保留可起降商业航班的机场）
│   ├── southwest_china_airports.json       # 四川、云南、西藏商业航班民航机场与跑道结构化 JSON（40 座，仅保留可起降商业航班的机场）
│   └── china_airports.json                 # 中国全境机场与跑道结构化 JSON（789 座）
├── elevation/                              # AWS Terrarium 高程瓦片（PNG，7,627 份，498.94 MB）
│   └── {z}/{x}/{y}.png
├── satellite/                              # ESRI World Imagery 卫星贴图（JPG，7,627 份，128.42 MB）
│   └── {z}/{x}/{y}.jpg
└── nightlights/                            # NASA GIBS VIIRS Black Marble 夜间灯光（PNG，z=8，520 份，30.83 MB）
    └── 8/{x}/{y}.png
```

## 覆盖范围（Web Mercator XYZ 瓦片）

- **北京、天津与河北全境**（`36.0°N – 42.7°N`, `113.4°E – 119.9°E`）：`z = 6` ~ `10`
- **山西全境**（`34.5°N – 40.8°N`, `110.2°E – 114.6°E`）：`z = 6` ~ `10`
- **山东全境**（`34.3°N – 38.5°N`, `114.6°E – 122.8°E`）：`z = 6` ~ `10`
- **大北京及周边山地**（`39.35°N – 40.65°N`, `115.65°E – 117.25°E`）：`z = 11` ~ `12`
- **京津冀晋鲁十大枢纽机场近景加密**（`z = 11` ~ `14` / `z = 13` ~ `14`）：
  - 北京首都 `ZBAA`、北京大兴 `ZBAD`（`z = 13` ~ `14`，含于 `greater_beijing` `z = 11` ~ `12`）
  - 天津滨海 `ZBTJ`、石家庄正定 `ZBSJ`、太原武宿 `ZBYN`、大同云冈 `ZBDT`、运城盐湖 `ZBYC`、济南遥墙 `ZSJN`、青岛胶东 `ZSQD`、烟台蓬莱 `ZSYT`（`z = 11` ~ `14`）

- **四川全境**（`26.0°N – 34.4°N`, `97.3°E – 108.6°E`）：`z = 6` ~ `10`
- **云南全境**（`21.1°N – 29.3°N`, `97.5°E – 106.2°E`）：`z = 6` ~ `10`
- **西藏全境**（`26.8°N – 36.5°N`, `78.4°E – 99.1°E`）：`z = 6` ~ `9`，南/中/东藏及喜马拉雅主航道走廊（`27.5°N – 32.8°N`, `79.2°E – 99.1°E`）加密至 `z = 10`
- **成渝滇藏三大城市盆地/河谷加密**（`z = 11` ~ `12`）：大成都盆地、大昆明滇池盆地、拉萨河谷
- **川藏滇十六大商业枢纽与高原奇观机场近景加密**（`z = 11` ~ `14`）：
  - 四川：成都天府 `ZUTF`、成都双流 `ZUUU`、九寨黄龙 `ZUJZ`、稻城亚丁 `ZUDC`、康定 `ZUKD`
  - 云南：昆明长水 `ZPPP`、丽江三义 `ZPLJ`、大理凤仪 `ZPDL`、迪庆香格里拉 `ZPDQ`、西双版纳嘎洒 `ZPJH`
  - 西藏：拉萨贡嘎 `ZULS`、林芝米林 `ZUNZ`、日喀则和平 `ZURK`、日喀则定日 `ZUDR`、昌都邦达 `ZUBD`、阿里昆莎 `ZUAL`
- **NASA GIBS VIIRS 夜间灯光**：覆盖华北/山东、川藏滇及阿尔卑斯/珠峰全域（`z = 8`，520 份）

## 区域机场筛选规则（`north_china_shandong_airports.json` + `southwest_china_airports.json`）

- 覆盖行政区：
  - **华北与山东（28 座）**：北京 `CN-11`（2 座：首都 `ZBAA`、大兴 `ZBAD`）、天津 `CN-12`（1 座）、河北 `CN-13`（6 座）、山西 `CN-14`（8 座）、山东 `CN-37`（11 座）。
  - **川藏滇西南高原（40 座）**：四川 `CN-51`（17 座）、云南 `CN-53`（15 座）、西藏 `CN-54`（8 座）。
  - 以上 8 省市合计 **68 座**定期商业航班民航机场（另内置 3 座世界奇观机场）。
- 永久筛选规则：**仅保留可起降定期商业客运航班的民航机场**（`scheduled_service = true`，含大中型商业枢纽及具备定期民航客运航线的支线商业机场，如唐山三女河 `ZBSN`、长治王村 `ZBCZ`、忻州五台山 `ZBXZ`、枣庄翼云 `ZSZF`）；**严禁收录**小型通用机场（GA）、军用场站（Air Base）、无定期商业航班的专机/非商业机场（如北京西郊/南郊/沙河/通县/良乡/永宁等）、直升机场（`heliport`）、水上机场（`seaplane_base`）、已关闭机场（`closed`）及重复条目。以后新增或扩展其它地区机场数据时，统一遵循此标准。

## 高程数据解码（Terrarium PNG）

每张 `elevation/{z}/{x}/{y}.png` 为 256×256 的 RGB PNG 图像，像素对应的真实海拔高度（米）计算公式为：

```js
elevationMeters = R * 256 + G + B / 256 - 32768
```

## 数据来源与许可

- **高程数据**：[Mapzen / AWS Terrarium Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)（公开地形数据汇总，无需 API Key）
- **卫星影像**：[ESRI World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9)（遵守 Esri 使用条款，限非商业个人/学习用途并保留来源署名）
- **机场与跑道数据**：[OurAirports](https://ourairports.com/data/)（Public Domain 公共领域数据）
- **夜间灯光数据**：[NASA GIBS VIIRS Black Marble](https://gibs.earthdata.nasa.gov/)（Level 8 离线 + 在线流式补全）
