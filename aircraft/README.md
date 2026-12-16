# 机型物理与性能参数 (`aircraft/`)

本目录存放 `model/` 下所有 7 款机型的物理、气动与几何缩放参数，供飞行模拟程序统一加载。

## 文件说明

- [aircraft_specs.json](aircraft_specs.json)：包含 `B787`、`B737`、`A320`、`A350`、`A380`、`EVTOL`、`drone` 7 款机型的完整配置：
  - `geometry`：真实世界目标翼展/机长/机高（米）、接地高度、追尾相机距离与驾驶舱视角偏移。由于不同 `.glb` 原始导出比例各异，在 Three.js 加载后建议用 `Box3` 计算模型当前最大尺寸，再按 `targetWingspanMeters / maxDim` 统一缩放至真实米制比例。
  - `physics`：质量（kg）、机翼面积（m²）、最大推力（N）、巡航/极速/失速/起降速度（m/s）、气动升阻力系数（`cl0`, `clAlpha`, `cd0`, `inducedDragK`）、三轴角速度上限与阻尼。
  - `vtol`：`EVTOL` 和 `drone` 标记为 `true`，允许零空速垂直起降与悬停；客机类为 `false`，需在跑道滑跑达到 `takeoffSpeedMs` 后拉起升空。
  - `audioProfile`：关联 `audio/` 目录下的喷气引擎（`jet`）或旋翼（`rotor`）声效方案。
