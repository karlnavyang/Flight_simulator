# Terrain & Airport Data (`terrain/`)

本目录包含用于飞行模拟程序的离线地理数据：覆盖**北京、天津、河北、山西、山东**（京津冀晋鲁）的多级高程瓦片与卫星影像贴图，以及全球与京津冀晋鲁大中型机场/跑道/导航台数据（已过滤小型通用机场、直升机场、水上基地及关闭机场）。

## 目录结构

```
terrain/
├── manifest.json                           # 区域范围、缩放级别、瓦片数与机场统计清单
├── README.md                               # 本说明文档
├── airports/
│   ├── airports.csv                        # OurAirports 全球所有机场数据（86,483 条）
│   ├── runways.csv                         # OurAirports 全球所有跑道数据（49,942 条）
│   ├── navaids.csv                         # OurAirports 全球导航台（VOR/NDB/ILS/DME）
│   ├── north_china_shandong_airports.json  # 京津冀晋鲁大中型/定期航线机场与跑道结构化 JSON（47 座，已忽略小型通用机场）
│   └── china_airports.json                 # 中国全境机场与跑道结构化 JSON（789 座）
├── elevation/                              # AWS Terrarium 高程瓦片（PNG，2,750 份，140.17 MB）
│   └── {z}/{x}/{y}.png
└── satellite/                              # ESRI World Imagery 卫星贴图（JPG，2,750 份，45.38 MB）
    └── {z}/{x}/{y}.jpg
```

## 覆盖范围（Web Mercator XYZ 瓦片）

- **北京、天津与河北全境**（`36.0°N – 42.7°N`, `113.4°E – 119.9°E`）：`z = 6` ~ `10`
- **山西全境**（`34.5°N – 40.8°N`, `110.2°E – 114.6°E`）：`z = 6` ~ `10`
- **山东全境**（`34.3°N – 38.5°N`, `114.6°E – 122.8°E`）：`z = 6` ~ `10`
- **大北京及周边山地**（`39.35°N – 40.65°N`, `115.65°E – 117.25°E`）：`z = 11` ~ `12`
- **京津冀晋鲁十大枢纽机场近景加密**（`z = 11` ~ `14` / `z = 13` ~ `14`）：
  - 北京首都 `ZBAA`、北京大兴 `ZBAD`（`z = 13` ~ `14`，含于 `greater_beijing` `z = 11` ~ `12`）
  - 天津滨海 `ZBTJ`、石家庄正定 `ZBSJ`、太原武宿 `ZBYN`、大同云冈 `ZBDT`、运城盐湖 `ZBYC`、济南遥墙 `ZSJN`、青岛胶东 `ZSQD`、烟台蓬莱 `ZSYT`（`z = 11` ~ `14`）

## 区域机场筛选规则（`north_china_shandong_airports.json`）

- 覆盖行政区：北京 `CN-11`（8 座）、天津 `CN-12`（3 座）、河北 `CN-13`（11 座）、山西 `CN-14`（10 座，已修正原 CSV 误标为 `CN-61` 的吕梁 `ZBLL` 与运城 `ZBYC`）、山东 `CN-37`（15 座），共 **47 座**。
- 筛选规则：保留 `large_airport`、`medium_airport` 以及具备定期客运航线（`scheduled_service = yes`）的支线运输机场（如唐山三女河 `ZBSN`、长治王村 `ZBCZ`、忻州五台山 `ZBXZ`、枣庄翼云 `ZSZF`）；忽略无定期航班的小型通用机场（`small_airport`）、直升机场（`heliport`）、水上机场（`seaplane_base`）、已关闭机场（`closed`）及重复条目。

## 高程数据解码（Terrarium PNG）

每张 `elevation/{z}/{x}/{y}.png` 为 256×256 的 RGB PNG 图像，像素对应的真实海拔高度（米）计算公式为：

```js
elevationMeters = R * 256 + G + B / 256 - 32768
```

## 数据来源与许可

- **高程数据**：[Mapzen / AWS Terrarium Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)（公开地形数据汇总，无需 API Key）
- **卫星影像**：[ESRI World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9)（遵守 Esri 使用条款，限非商业个人/学习用途并保留来源署名）
- **机场与跑道数据**：[OurAirports](https://ourairports.com/data/)（Public Domain 公共领域数据）
