# 飞行仪表与 HUD 界面 (`hud/`)

本目录包含纯 Canvas 2D 实现的航空 HUD 抬头显示模块，不依赖任何外部图片或 UI 框架。

## 文件说明

- [hud_config.json](hud_config.json)：HUD 配色（标准绿色、辅助青色、警告黄/危险红）、字体与告警阈值配置。
- [FlightHUD.js](FlightHUD.js)：`FlightHUD` 类，传入 `<canvas>` 即可每帧调用 `hud.render(state)` 绘制：
  - 人工地平仪俯仰梯（Pitch Ladder）与滚转角刻度弧（Roll Arc）
  - 机头十字基准线与飞行路径矢量（FPM）
  - 顶部罗盘航向条（000°–359°）
  - 左侧空速带（节 + km/h）与右侧高度带（海拔 FT + 离地高度 AGL + 垂直速度 V/S）
  - 底部飞机状态栏（机型、油门、起落架、襟翼、刹车、自动驾驶、目标机场距离与方位）
  - `STALL`、`TERRAIN — PULL UP`、`OVERSPEED` 告警提示框
- [hud_preview.html](hud_preview.html)：独立 HUD 交互调试页（通过本地 HTTP 服务打开即可用滑块实时测试 HUD 效果）。
