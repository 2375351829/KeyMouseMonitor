# 第三方组件许可说明

本应用（键鼠监控 KeyMouseMonitor 3.0.0）基于以下开源组件构建，各组件的版权与许可归其作者所有。

| 组件 | 用途 | 许可 |
|---|---|---|
| Electron | 桌面运行时（Chromium + Node.js） | MIT |
| Node.js / node:sqlite | 主进程运行时与本地 SQLite | MIT |
| React / React DOM | 界面框架 | MIT |
| ECharts | 图表渲染 | Apache-2.0 |
| lucide-react | 图标 | ISC |
| koffi | Win32 FFI（Raw Input / 钩子 / SendInput） | MIT |
| Vite / vite-plugin-electron | 构建工具 | MIT |
| electron-builder | 打包工具 | MIT |
| TypeScript | 类型系统 | Apache-2.0 |
| Sass | 样式编译 | MIT |

## 说明

- 本应用不使用任何网络遥测；AI 增强为可选功能，默认关闭，仅在用户手动确认后发送脱敏统计摘要。
- 本应用仅统计按键次数（虚拟键码），不记录输入内容、不拼接文本。
- 完整依赖树与版本以 `package-lock.json` 为准。
- 如对许可有疑问，请查阅各组件官方仓库中的 LICENSE 文件。
