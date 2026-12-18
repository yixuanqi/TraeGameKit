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

## 下次接续

1. 当前 Work 只读 .git，GitHub 连接器按父提交更新 main。若本地 HEAD 滞后，先比对远端文件和工作区，保留其他改动，禁止重置或重复提交。
2. 在可启动该扩展的客户端 Agent Window 复验发现及 dev ready。未确认任何具体新版支持。不要改安装文件或伪造记录。
3. 按 M0.md 分别验收实际工具、Skill 读文件、终端、浏览器、会话 A 返回 ID 后继续工作、关闭会话、会话 B 查询两次及最终界面。上述均未通过实机验收。未部署、未送审、未测试普通安装。
