# TraeGameKit

面向独立 H5 游戏作者的持续测试工具。开发者提交 A 后继续开发 B，测试进程只运行 A，稍后按任务编号取回证据。首个验证对象是《赤沙悬墨》已提交的独立 Web 构建。

**阶段 M0** · [设计与验收](DESIGN.md) · [本地运行和 TRAE Beta 验证](M0.md)

[实测状态](STATUS.md) · [路线图](ROADMAP.md) · [开发约定](AGENTS.md)

已安装两处依赖后，运行 `npm run verify:local` 验证本地执行器、发现逻辑、构建、MCP 和浏览器卡片。Windows 用 `.\host-check.ps1 -Diagnose` 单独诊断真实宿主。

本仓库为独立项目。TRAE 应用星球普通安装会话的权限、跨会话执行和报告回传仍待实测。M0 不修改游戏源码，不连接商店账号，不上传、不提审。
