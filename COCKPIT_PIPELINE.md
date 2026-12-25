# 多机型 3D WebGPU 动态驾驶舱标准化制作管线（Cockpit Production Pipeline）

本文档沉淀自 **Boeing 787-8 Dreamliner** 3D 动态驾驶舱从 Blender 建模到 Three.js WebGPU 实时模拟器的完整落地流程，可直接复用于 **A350、B737、A320、A380、eVTOL** 等任意后续机型。

---

## 1. 管线总览（5 阶段闭环）

```text
[1. 参考图与尺寸标定] → [2. Blender 分层建模与 PBR 材质] → [3. 规范命名与机械枢轴绑定]
        ↓                                                            ↓
[5. 模拟器注册与实机验收] ← [4. WebGPU 轻量化 GLB 导出 & 动态航电绑定]
```

核心设计原则：**模型与逻辑解耦**——所有机型共享同一套 `Cockpit3DManager.js` 与 `CockpitAvionicsRenderer.js` 驱动框架，新增机型只需遵守统一命名规范与坐标约定，在 `COCKPIT_PROFILES` 中新增一条配置即可自动获得 30–60Hz 动态航电与机械操纵联动。

---

## 2. 坐标系与真实尺寸约定（严格统一，零旋转换算）

| 轴向 | Blender 建模空间（米制 Metric） | glTF / Three.js WebGPU 空间（`export_yup=True`） | 驾驶舱语义 |
| :--- | :--- | :--- | :--- |
| **X** | `+X` | `+X` | 机舱右侧（副驾驶 FO 侧）；`-X` 为机长左侧 |
| **Y** | `+Y` | `-Z` | 机头正前方（风挡朝向） |
| **Z** | `+Z` | `+Y` | 垂直向上（地板 `Z = 0.0 m`） |

- **原点定位**：驾驶舱地板中心 `(0, 0, 0)` 对齐 `aircraft/aircraft_specs.json` 中对应机型的 `geometry.cockpitOffset`。
- **视点高度基准**：飞行员坐姿眼高约 `Z = 1.18–1.28 m`（机长 `X ≈ -0.48..-0.52 m`，中央全景跳座 `X = 0, Y ≈ -0.84 m, Z ≈ 1.36 m`）。
- **相机近裁面**：3D 驾驶舱激活时 `CameraController` 自动将 `camera.near` 降至 `0.06`（开启 `logarithmicDepthBuffer: true` 下与 `440 km` 远景零 Z-fighting）。

---

## 3. Blender 分层集合结构（7 + 2 标准目录）

每个新机型 `.blend` 工程按以下 9 个集合组织（**导出 WebGPU `.glb` 时严格仅勾选 `01`–`07`，排除 `08`–`09`**）：

| 集合名 | 内容 | 是否导出至 `.glb` |
| :--- | :--- | :---: |
| `01_Shell_Windows` | 封闭座舱壳体、全景风挡窗框（非管状放样截面）、支柱、天花板衬板、扬声器、遮阳板滑轨、耳机插盒 | 是 |
| `02_Glareshield_MIP` | 防眩罩皮革帽檐、MCP/FCU 自动驾驶面板、EFIS、主仪表板（MIP）、中央备用仪表、起落架与自动刹车 | 是 |
| `03_Overhead_Panel` | 顶板外壳、丝印背光面板、3D 旋钮/Korry 按键/红盖开关/金属拨动开关 | 是 |
| `04_Pedestal_Throttle` | 中央操纵台、下方 CDU/ECAM 屏、油门台鼓面与刻度限位门、推力/反推/减速板/襟翼杆、无线电与调谐面板 | 是 |
| `05_Yokes_Controls` | 驾驶盘/侧杆（Sidestick）、弯曲驾驶柱、方向舵脚蹬及机械枢轴（`Pivot_*`） | 是 |
| `06_Seats_Consoles` | 飞行员厚实航空座椅（外壳+头枕+坐垫+安全带）、左右控制台、杯架、EFB 平板、前轮转弯手轮 | 是 |
| `07_HUDs_Avionics` | 抬头显示器（HUD）投影盒、支架、二向色半透明玻璃合像器 | 是 |
| `08_Exterior_Sky_Clouds` | 仅用于 Blender 离线预览的窗外云海天幕 | **否** |
| `09_Camera_Lighting` | 仅用于 Blender 离线验收渲染的摄像机与灯光 | **否** |

---

## 4. 动态航电屏幕命名与 UV 契约（自动绑定 `CanvasTexture`）

`Cockpit3DManager.js` 通过网格名称前缀自动接管材质并绑定实时 Canvas 纹理。新机型建模时**屏幕发光面必须拆为独立矩形网格**，UV 铺满标准 `[0, 1] × [0, 1]`（glTF 下 `flipY = false`）：

| 网格名称前缀 | 自动绑定的动态航电内容 | 适用机型映射示例 |
| :--- | :--- | :--- |
| `MFD_Capt_Outer_Screen` | 机长主飞行显示（PFD + AUX） | B787 左外屏 / A350 Capt Outer / B737 Capt PFD |
| `MFD_Capt_Inner_Screen` | 机长导航显示 + 发动机监控（ND + EICAS） | B787 左内屏 / A350 Capt Inner / A320 ND+ECAM |
| `MFD_FO_Inner_Screen` | 副驾驶导航 + 实时机场地形雷达（ND + MAP） | B787 右内屏 / A350 FO Inner |
| `MFD_FO_Outer_Screen` | 副驾驶主飞行显示（PFD + AUX） | B787 右外屏 / A350 FO Outer |
| `ISFD_Standby_Screen` | 中央综合备用姿态仪（ISFD） | 通用现代客机中央备用表 |
| `Lower_MFD_Screen` | 下方双虚拟 CDU / FMC / 系统状态页 | B787 第5屏 / A350 Lower MFD / B737 双 FMC |
| `MCP_Faceplate` | 自动驾驶面板 7 段数码管（IAS/HDG/VS/ALT） | 波音 MCP / 空客 FCU |
| `HUD_Combiner_Glass_` | 透明绿色矢量 HUD（地平线/俯仰梯/FPV/空速高度） | B787 / A350 / B737 MAX 双侧或单侧 HUD |

> **空客系（A320 / A350 / A380）快速适配提示**：只需在 `CockpitAvionicsRenderer.js` 中按机型风格切换 FMA 配色（如空客青/绿/品红、ECAM 纵排风格）与 FCU 布局，其余屏幕网格命名契约保持 100% 一致。

---

## 5. 可动操纵机构枢轴（Pivot）命名契约

在 Blender 中创建 `Empty (PLAIN_AXES)` 作为机械件父节点，原点精准放在物理旋转轴心，再将对应手柄/握把以 **Keep Transform** 挂到该 Empty 下：

| Empty 节点名 | 驱动飞参字段（`FlightPhysics`） | glTF 旋转轴与方向 | 适配机型差异 |
| :--- | :--- | :--- | :--- |
| `Pivot_Yoke_Pitch_Capt` / `_FO` | `ctrlPitch` (`-1..+1`) | 绕局部 `+X` 轴前后俯仰 | 波音系：地板柱根部；空客系：侧杆底座（`Pivot_Sidestick_Pitch_*` 可直接复用该命名） |
| `Pivot_Yoke_Roll_Capt` / `_FO` | `ctrlRoll` (`-1..+1`) | 绕局部 `-Z` 轴左右滚转 | 波音系：盘心枢纽；空客系：侧杆底座（嵌套在 Pitch Pivot 内） |
| `Pivot_Thrust_1` / `_2` | `throttle` (`0..1`) | 绕局部 `-X` 轴前推加大油门 | 四发机型（A380）可扩展 `_3` / `_4` |
| `Pivot_Speedbrake` | `speedbrakePos` (`0..1`) | 绕局部 `+X` 轴后拉展开 | 通用 |
| `Pivot_Flaps` | `flapAngleDeg` (`0..40`) | 绕局部 `+X` 轴分挡后拉 | 通用 |
| `Pivot_LandingGear` | `gearPos` (`0..1`) | 绕局部 `X` 轴上下收放 | 通用 |
| `Pivot_Tiller_Capt` / `_FO` | `ctrlYaw`（地面滑行权重 1.0） | 绕局部 `-Y` 轴左右转向 | 通用 |

---

## 6. 材质与轻量化导出清单（避免 WebGPU 踩坑）

1. **PBR 材质扁平化（关键！）**：Blender 的 `AmbientOcclusion`、`Noise`、`ValToRGB` 程序化节点无法直接导出至 glTF（会导致 Three.js 中退化为纯白）。导出 `.glb` 前务必先保存母版 `.blend`，再将非贴图材质的程序化连接断开并写入校准后的 `Base Color` / `Roughness` / `Metallic` / `Emission` 常量值，导出完毕后重新加载母版 `.blend` 保持工程无损。
2. **细分与置换预算**：座椅羊皮、皮革枕垫等有机件的 `Subsurf` 在导出前统一压至 `levels = 1`，整舱三角面控制在 **30k–60k** 以内，纹理采用 `JPEG 85%`（透明 HUD 除外），确保最终 `.glb` 体积控制在 **2–5 MB**，实现 Web 秒级加载与 60–120 FPS 稳帧。
3. **标准导出参数**（Blender 4.x / 5.x）：
   ```python
   bpy.ops.export_scene.gltf(
       filepath="model/<AIRCRAFT_ID>_cockpit.glb",
       export_format='GLB',
       use_selection=True,      # 仅选 01..07 集合
       export_apply=True,       # 应用建模修改器
       export_yup=True,         # 转为 Three.js +Y 上 / -Z 前坐标系
       export_normals=True,
       export_texcoords=True,
       export_materials='EXPORT',
       export_cameras=False,
       export_lights=False,
       export_image_format='JPEG',
       export_jpeg_quality=85,
   )
   ```

---

## 7. 接入新机型只需 3 步（代码零入侵）

1. 将导出好的 `model/<AIRCRAFT_ID>_cockpit.glb` 放入 `model/` 目录，并在 `aircraft/aircraft_specs.json` 确认 `cockpitOffset`。
2. 在 [Cockpit3DManager.js](file:///c:/Users/shane/vibecoding/Flight%20Simulator/src/cockpit/Cockpit3DManager.js) 的 `COCKPIT_PROFILES` 中登记新机型条目（模型路径、机长位/全景位眼点坐标、FOV 与操纵杆行程角度）：
   ```js
   A350: {
     modelPath: 'model/A350_cockpit.glb',
     seats: {
       captain:   { label: '机长左座', pos: [-0.50, 1.24, 0.05], pitchDeg: -5.5, fov: 66 },
       panoramic: { label: '中央全景', pos: [ 0.00, 1.36, 0.84], pitchDeg: -12.0, fov: 58 },
     },
     defaultSeat: 'captain',
     yokePitchRad: 15 * DEG2RAD,
     yokeRollRad: 20 * DEG2RAD, // 空客侧杆滚转角较小
     thrustTravelRad: 36 * DEG2RAD,
     speedbrakeTravelRad: 32 * DEG2RAD,
     flapsTravelRad: 34 * DEG2RAD,
     tillerTravelRad: 38 * DEG2RAD,
   },
   ```
3. 启动 `npm run dev`，切到该机型后按 `C` 进入驾驶舱（默认机长左座，`Shift+C` 切换中央全景），完成以下 6 项实机验收：
   - **视点校验**：机长位视线是否自然穿过 HUD 中央并看清 PFD/ND 与跑道；鼠标拖拽环视无裁切。
   - **近裁面与遮挡**：驾驶盘、油门杆、座椅无近平面裁切；外部机身机头壳体已自动隐藏，窗外 3D 地形与云层无遮挡。
   - **动态航电**：推油门（`Shift`）观察 EICAS N1/EGT 指针与模式变化；拉杆/压坡（`W/S/A/D`）观察 PFD/HUD 地平线与 FPV 实时同步；打开自动驾驶（`P`）观察 MCP 数码管与 FMA 亮绿。
   - **机械联动**：打杆确认双驾驶盘/侧杆俯仰与滚转方向正确；操作油门、减速板（`K`）、襟翼（`F/V`）与滑行转向（`Q/E`）确认旋转轴与限位正常。
   - **昼夜光照**：在菜单切换清晨/正午/黄昏/夜晚，确认夜间座舱泛光与屏幕自发光清晰不刺眼。
   - **性能检查**：帧率稳定、控制台无 WebGPU / GLTF / CanvasTexture 报错。
