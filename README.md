# TraeGameKit

赤沙已支持 [目标驱动测试](M2.md)。用 `ink-goal` 复测从高原决斗到过桥进入东路的完整流程，按里程碑定位失败。

面向独立 H5 游戏作者的持续测试工具。开发者提交 A 后继续开发 B，测试进程只运行 A，稍后按任务编号取回证据。首个验证对象是《赤沙悬墨》已提交的独立 Web 构建。

**M2.1 耐久测试基础设施** · [独立桌面与任务恢复](M2.md) · [赤沙实测与取证](M1.md) · [设计与验收](DESIGN.md) · [M0 宿主验证](M0.md)

[实测状态](STATUS.md) · [路线图](ROADMAP.md) · [开发约定](AGENTS.md)

已安装两处依赖并配置 Chrome、Playwright FFmpeg、系统 ffmpeg 和 ffprobe 后，运行 `npm run verify:local` 验证本地执行器、队列、发现逻辑、构建、MCP 和浏览器卡片。Windows 用 `.\host-check.ps1 -Diagnose` 单独诊断真实宿主。

本仓库为独立项目。TRAE 应用星球普通安装会话的权限、跨会话执行和报告回传仍待实测。M0 不修改游戏源码，不连接商店账号，不上传、不提审。
