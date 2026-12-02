# 键鼠监控 KeyMouseMonitor

> 一款面向 Windows 的本地键鼠行为监控与效率分析工具：实时可视化每一次按键与点击，按应用、会话、时段沉淀统计，并在本机生成智能分析报告。数据只存在你自己的电脑里。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-blue)
![Electron](https://img.shields.io/badge/Electron-43-47848F)
![React](https://img.shields.io/badge/React-19-61DAFB)

> 仓库地址：[GitHub](https://github.com/2375351829/KeyMouseMonitor) ｜ [Gitee](https://gitee.com/lfzy/KeyMouseMonitor)

## 简介

KeyMouseMonitor（键鼠监控）用于回答一个很具体的问题：**我每天到底把时间花在了哪些操作上？**

它常驻托盘，采集全局键鼠事件与前台窗口信息，提供仪表盘、趋势、键盘热力图、应用明细、会话记录和本地报告等视图；支持自定义键盘布局、按键映射与键盘宏，还可以用一张键盘照片自动生成布局。

- 只统计**按键次数与虚拟键码**，不记录输入内容、不拼接文本
- 全部数据存放在应用同级 `data\` 目录，可随 U 盘携带
- 无网络遥测；AI 增强为可选功能，默认关闭，发送前必须人工确认脱敏摘要
- 完全开源，采集与存储逻辑可审计

## 功能特性

### 七页工作台

| 页面 | 能力 |
| --- | --- |
| 仪表盘 | 实时输入速率、按键/点击/滚轮/移动距离总览、当前会话与快捷操作 |
| 趋势分析 | 按日/周/月查看键鼠活动变化，对比不同时间段的使用强度 |
| 键盘热力图 | 键帽级按键频次着色、按设备切换统计、实时按键点亮、布局覆盖诊断 |
| 应用明细 | 按前台应用聚合活跃时长、按键数、点击数、移动距离、窗口标题停留 |
| 会话记录 | 以会话为单位回看使用片段，包含锁屏/解锁等系统事件 |
| 分析报告 | 本地规则引擎生成日报/周报/月报，支持 Markdown 预览与导出 |
| 设置 | 采集与隐私、键盘与宏、悬浮窗与外观、数据与导出、AI 与报告、关于与合规 |

### 采集与统计

- **Raw Input 采集**：通过 `koffi` 调用 Win32 Raw Input（独立 worker 线程），记录按键、点击、滚轮与鼠标移动距离
- **前台窗口追踪**：按窗口标题粒度统计应用使用情况，支持标题脱敏
- **多设备识别**：区分笔记本内置键盘、外接键盘与虚拟键盘，可按设备绑定不同布局
- **实时推送**：按键到键帽点亮延迟实测 < 20ms，不使用轮询
- **会话与系统事件**：记录锁屏/解锁，自动切分会话
- **暂停与排除**：全局快捷键暂停采集，支持排除名单与数据保留天数

### 键盘与宏

- 内置 **108 / 104 / 87 / 84 / 78 / 72 / 68 / 61** 八套 ANSI 布局，覆盖全尺寸到 61 键小键盘
- 支持**按设备自动匹配布局**，也可手动改绑
- **键盘照片识别**：导入键盘照片，自动裁剪、透视矫正、行规整并按预设补缺；识别偏差时可用逐行手动录入兜底
- **按键映射**：支持单键、组合键目标（如 `CapsLock → Esc`、`Shift+1`）
- **键盘宏**：多步骤（点击/按下/抬起 + 每步延时），上限 64 步 / 5 秒，带 1.2 秒冷却防长按重复

### 可视化与报告

- 实时键帽高亮 + 点击波纹悬浮层，可调位置、缩放与点击穿透
- ECharts 趋势图与热力图，浅色/深色主题
- 本地规则引擎生成行为分析报告，可选接入 OpenAI 兼容端点（默认 DeepSeek）做增强解读
- 支持 CSV / JSON / Markdown 导出

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面运行时 | Electron 43 |
| 界面 | React 19 + TypeScript 6 + SCSS |
| 构建 | Vite 8 + vite-plugin-electron + electron-builder |
| 图表 | ECharts 6 |
| 图标 | lucide-react |
| 原生调用 | koffi（Raw Input / 低级键盘钩子 / SendInput） |
| 存储 | `node:sqlite`（本地 SQLite，9 表结构） |
| 识别 | tesseract.js（可选 OCR 辅助）+ 自研几何识别 |

## 目录结构

```text
键鼠监控-WeFlow/
├─ electron/                 # 主进程
│  ├─ main.ts                # 入口、窗口、托盘、全局快捷键、报告调度
│  ├─ preload.ts             # window.kmm 桥接
│  ├─ ipc/router.ts          # 39 个 IPC API
│  ├─ services/              # 配置、数据库、聚合、报告、布局、导出、AI
│  ├─ workers/win32Collector.ts  # Raw Input 采集线程
│  └─ windows/               # 主窗口与悬浮层
├─ src/                      # 渲染进程（React）
│  ├─ pages/                 # 仪表盘 / 趋势 / 热力图 / 应用 / 会话 / 报告 / 设置
│  ├─ components/            # 键盘板、图表、键盘布局向导、照片裁剪等
│  ├─ api/bridge.ts          # 前端调用封装
│  ├─ styles/                # SCSS
│  └─ utils/                 # 键名、布局几何、照片键位识别
├─ shared/types.ts           # 主进程 / 渲染进程共享类型
├─ resources/                # 图标与第三方许可说明
├─ overlay-key.html          # 按键悬浮层
└─ overlay-ripple.html       # 点击波纹悬浮层
```

## 快速开始

### 环境要求

- Windows 10 / 11 x64
- Node.js 22 LTS 或更高（开发与构建）
- npm 10+

### 开发运行

```bash
npm install
npm run dev
```

### 类型检查与构建

```bash
npm run typecheck      # TypeScript 检查
npm run build          # 类型检查 + 前端构建 + electron-builder 打包
npm run build:dir      # 仅生成免安装目录版
npm run build:portable # 生成单文件便携版
```

打包产物默认输出到同级 `发布输出-publish/KeyMouseMonitor-WeFlow/`，可在 `package.json` 的 `build.directories.output` 中修改。

## 数据与隐私

- **数据位置**：开发模式为项目下 `data\`；打包版为 exe 同级 `data\`；可通过环境变量 `KMM_DATA_DIR` 指定
- **采集内容**：按键虚拟键码与次数、鼠标点击/滚轮/移动距离、前台窗口标题、会话与锁屏事件
- **不采集**：输入文本、剪贴板、屏幕内容、密码框内容
- **网络**：无遥测、无自动上传；AI 增强默认关闭，仅在手动确认脱敏摘要后调用用户配置的端点
- **删除**：可直接删除 `data\` 目录，或在设置中清理历史数据

> 请仅在**自己拥有或已获得明确授权**的设备上使用本工具。将本工具用于未经同意的他人设备监控可能违反当地法律法规。

## 已知限制

- 仅支持 Windows（依赖 Raw Input 与 Win32 API）
- 部分安全软件会拦截全局键鼠采集。以火绒为例，需将应用加入信任区，并关闭「系统加固」「键盘记录防护」等模块；否则采集进程可能在有输入时被静默结束
- 单文件便携版由 electron-builder 包装，可能被安全软件误报，建议优先使用解压目录版或自行构建
- Electron 架构内存占用高于原生应用，实测 6 进程私有内存合计约 350MB
- 厂商固件接管的按键（如部分键盘的 G1–G6、Fn）无法被系统级采集

## 第三方组件

第三方组件的版权与许可归其作者所有，清单见 [resources/THIRD-PARTY-NOTICES.md](./resources/THIRD-PARTY-NOTICES.md)。完整依赖版本以 `package-lock.json` 为准。

## 许可证

本项目采用 [MIT License](./LICENSE) 开源。

Copyright (c) 2026 KeyMouseMonitor Contributors
