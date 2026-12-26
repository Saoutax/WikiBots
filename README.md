# WikiBots

[![Code Analysis](https://github.com/Saoutax/WikiBots/actions/workflows/Code%20Analysis.yaml/badge.svg)](https://github.com/Saoutax/WikiBots/actions/workflows/Code%20Analysis.yaml)

用于多站点的MediaWiki机器人

## 开发环境

使用 .node-version 指定的 Node 26及 package.json 指定的 pnpm。安装依赖使用 pnpm install --frozen-lockfile。提交前运行 pnpm fmt、pnpm fmt:check、pnpm lint、pnpm typecheck 和 pnpm test。单元测试使用离线模拟，无需配置真实账户。

站点任务和跨站模板同步统一通过 pnpm start 启动。参考 [lovelyCARDINAL/WikiBots 的启动方式](https://github.com/lovelyCARDINAL/WikiBots/blob/HEAD/package.json)，Node 使用 --tls-cipher-list=DEFAULT 选择 OpenSSL 默认套件列表，保留运行环境的安全级别与证书校验。套件列表会随 OpenSSL 版本变化，离线测试无法验证目标站点是否接受实际握手。

## 运行配置

机器人入口先调用 loadEnvironment() 读取本地 .env，已有环境变量优先。GitHub Actions 只使用工作流注入的变量。createApi(site) 每次创建独立会话，登录和任务共用该实例。导入公共模块不会创建站点或 GitHub 客户端。

- 设置 API_USER_AGENT 及任务所需的 ZH_BOT、CM_BOT、QW_BOT、VJP_BOT、UEW_BOT 或 MH_BOT。UEW 可额外配置 UEW_CF。
- 写入状态的任务需要 GITHUB_TOKEN。飞书通知使用 FEISHU_APP_ID、FEISHU_APP_SECRET、FEISHU_RECEIVE_ID 和 FEISHU_RECEIVE_ID_TYPE。
- 工作流先检出并安装依赖，再向执行步骤注入所需凭证。只有写状态和自动提交的任务授予 contents 写权限。新增模板配置时同步更新 Repository.yaml 的站点凭证。

## 共享状态

每个任务在 bot-state 分支维护独立 JSON 文件。定时与手动触发共用任务队列。重定向检查和过期记录清理共用 bot-state-delete-redirect 队列，避免交错执行。发生写入冲突时重新读取最新状态，仅重放本轮新增和移除的文件，保留其他任务的修改。水位线仅在处理完成后向前推进。
