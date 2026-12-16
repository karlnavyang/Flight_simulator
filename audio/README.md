# 飞行音效素材与混音器 (`audio/`)

本目录包含程序合成的无缝循环及单次触发飞行音效（44.1 kHz 16-bit PCM `.wav`），以及配套的 Web Audio 控制模块。

## 文件说明

- `jet_engine_loop.wav`：喷气涡扇发动机循环声（适合 `B787`、`B737`、`A320`、`A350`、`A380`）
- `prop_rotor_loop.wav`：旋翼/螺旋桨循环声（适合 `EVTOL`、`drone`）
- `wind_loop.wav`：气动风噪循环声（随空速增大增强）
- `touchdown.wav`：起落架触地轮胎摩擦与减震撞击声
- `gear_transit.wav`：起落架收放液压机械声
- `stall_warning.wav`：失速驾驶舱告警提示音
- `terrain_pullup.wav`：近地/拉升告警提示音
- [FlightAudio.js](FlightAudio.js)：Web Audio 混音器，自动预加载以上全部音频，并根据油门、空速、失速/近地状态实时平滑调节音高与音量。
