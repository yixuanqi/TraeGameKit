# M0 实测记录 · 2026-12-18

**部分通过。Windows 当前安装包阻塞真实 App Dev 注册。**

## Windows 证据

起始本地及 GitHub main 为 f51bfa8，初始工作区干净。Node 24.15.0，Chrome 158.0.8127.109，TRAE CN Beta 3.4.30。进程计数 23，不能据此推断窗口数。实际安装位置由开始菜单快捷方式定位，进程路径在受限终端不可见。

- 官方 tools 0.1.1 的 hosts list 返回 hosts=[]、reachable_count=0，dev --events 报 No reachable App Dev host found。原版 -HostOnly 和 -ListOnly 已覆盖 Beta 目录，均为 NO_RECORDS。未发现对应命名管道，扩展宿主日志未检出该扩展的激活记录。
- 安装目录 resources/app/extensions/cloudide.icube-app-dev/package.json 声明 onStartupFinished。dist/extension.js 第 9777 行在非 darwin 且非 linux 时直接返回，另要求 icube.isAgentWindow。后面的 openSession、public.sock 和 userDataPath/app-dev/<实例>/discovery.json 写入均无法在此 Windows 构建执行。扩展 SHA-256 为 adc832c019f06b469ef182a5c54b6cf6c0ff866bf30aa494d5eebb1c793cc4bb。
- SDK 客户端支持 Windows 命名管道，合成管道测试通过。客户端支持与宿主启动条件分开判断。85bf3a5 提供脱敏诊断，两个 PowerShell 环境均返回 WINDOWS_EXCLUDED，记录、可达和管道均为 0。该判断限于匹配的安装文件，未知版本需复查。

## 本地回归

- 执行器 4/4，宿主发现及诊断 4/4。App Kit 构建、15 项结构检查通过。复用已有锁定版本依赖。
- fixture 任务 469b3693-0c8a-4b10-b165-64e0d7067cbf，提交 f51bfa8，树 a8255ca4b822e591a89f933da1b83284d1d2fc8c。start 所在命令结束后，独立终端在 8、18、31 秒读到 17、36、61 个样本。35 秒 68 样本，passed，脚本异常和被拦截请求均为 0。
- b5bf2b2 通过真实本地 HTTP MCP、resources/read 和官方 AppBridge 在隔离 iframe 中验证上述任务及 6 秒 12 样本任务 f0d4155e-d796-408c-8a7e-ad51cbcac058。七字段一致，非法摘要拒绝。首次空白页承载沙箱导致 Chrome has_site_ 崩溃，改为路由拦截的固定测试地址。使用 CSP 限制 worker，避免 Playwright 在不透明来源中注入 serviceWorker 访问。

## Windows TRAE Beta 原生项目会话 · 2026-12-18

通过 Computer Use 在 TraeGameKit 项目向 TRAE Agent 发送指令，独立读取任务状态并核对 Git 中 fixture 的入口摘要。测试基于本地 f51bfa8 的 fixture，两个会话均使用同一个临时 TGK_HOME，客户端和执行权限未修改。

- 预期启动后交还任务 ID 并持续采样。start 90 秒任务 0fb58c2f-0b7f-4494-a75a-0a5a3400a300 返回 ID，3 秒后仍 queued，45 秒后 stale，0 样本，无 worker 日志，未确认具体退出原因。不能靠启动命令退出码判断成功。
- 改用独立后台终端运行 node runner.mjs hold . fixture 120 page。任务 89044d5d-6c36-4b84-9349-94bec4ea195b 在会话 A 返回时已有 22 秒、43 样本。保留终端，切换到新会话 B，按 ID 读到 57 秒 111 样本和 63 秒 122 样本，PID 相同。独立读取的 57 秒状态与 B 的首条心跳一致。最终 passed，120 秒 233 样本，异常与拦截均为 0，末帧显示已绘制 7210 帧。此处帧数来自示例页自身计数。
- 两个会话读取的页面标题均为 Game Probe A。另开只提供该提交示例页的临时回环 HTTP 地址，目视确认 TRAE 内置预览从 317 帧增长至 658 帧。该预览与后台浏览器独立。用实际任务 ID 运行 planet/verify.mjs，本地 MCP 及 AppBridge 七字段核验通过。
- 后续优先使用非阻塞独立终端和 hold，跨终端保持任务目录一致。实际验证仅覆盖切换对话且后台终端保留的场景。未关闭整个 IDE，未通过应用星球安装 Skill，未完成真实 App Dev 注册或应用内卡片验收。

- 会话 B 用内置浏览器报告 199 → 269 帧，间隔 1159 ms。回环服务收到页面请求后已自动退出。B 最终回传的七字段与独立读取的 summary 一致。

## 下次接续

1. 当前 Work 只读 .git，GitHub 连接器按父提交更新 main。若本地 HEAD 滞后，先比对远端文件和工作区，保留其他改动，禁止重置或重复提交。
2. 在可启动该扩展的客户端 Agent Window 复验发现及 dev ready。未确认任何具体新版支持。不要改安装文件或伪造记录。
3. 按 M0.md 复验应用 Skill 的权限、实际开发并行、关闭原会话后的存活和最终界面。未部署、未送审、未测试普通安装。
