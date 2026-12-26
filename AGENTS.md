# AGENTS.md

本文件为在 `Saoutax/WikiBots` 仓库中工作的 AI 编程助手提供项目约束、分层边界与开发约定。

## 项目概览

`WikiBots` 是多站点 MediaWiki 机器人脚本仓库，基于 TypeScript（ESM）+ `pnpm` + `tsx` 直接运行，无构建产物，通过 GitHub Actions 定时或手动执行。

## 常用命令

提交前必须通过与 `lefthook.yaml` 及 CI 一致的检查：

```bash
pnpm fmt        # oxfmt 格式化（CI 使用 pnpm fmt:check）
pnpm lint       # oxlint 类型感知静态检查
pnpm typecheck  # tsc -p tsconfig.typecheck.json --noEmit（排除 src/bot/tmp）
pnpm test       # vitest run（离线单元测试）
```

## 目录结构与依赖分层

`oxlint.config.ts` 通过 `no-restricted-imports` 强制单向分层与入口收敛：所有非 `src/bot/` 模块均禁止导入 `#bot`；`src/` 内跨模块必须从一级入口（如 `#api`、`#infra`、`#lib`）导入，禁止引用二级子路径（模块内部用相对路径 `./`，`test/` 放行子路径）。

| 目录 / 文件       | 职责                                                                  | 禁止导入                               |
| :---------------- | :-------------------------------------------------------------------- | :------------------------------------- |
| `src/api/`        | 站点配置、API 实例与登录                                              | `#lib`、`#tasks`、`#notify`、`#runner` |
| `src/infra/`      | 限速、延时、`dayjs`、彩色 `logger`、GitHub 读写、状态持久化、日志捕获 | `#lib`、`#tasks`、`#notify`、`#runner` |
| `src/wikitext/`   | 纯 Wikitext / AST 文本处理工具                                        | `#lib`、`#tasks`、`#notify`、`#runner` |
| `src/notify/`     | 飞书运行摘要与日志附件推送（自动脱敏）                                | `#lib`、`#tasks`、`#runner`            |
| `src/lib/`        | MediaWiki API 封装（`BotInstance`、`BaseApi` 等）                     | `#tasks`、`#notify`、`#runner`         |
| `src/tasks/`      | 跨站点复用的通用机器人任务                                            | `#bot`                                 |
| `src/runner.ts`   | 统一脚本入口 `run()`                                                  | `#bot`                                 |
| `src/bot/<site>/` | 各站点可执行脚本（`src/bot/tmp/` 为本地调试目录，已忽略检查）         | —                                      |
| `src/config/`     | 静态 JSON 配置                                                        | —                                      |
| `src/types/`      | 类型声明垫片                                                          | —                                      |
| `scripts/`        | 仓库维护与自动生成脚本                                                | —                                      |
| `data/`           | 运行期状态文件（已被 `oxfmt` 忽略）                                   | —                                      |

## 站点映射

| 脚本目录          | `site` 标识 | API 实例                              | 站点                      |
| :---------------- | :---------- | :------------------------------------ | :------------------------ |
| `src/bot/mgp/`    | `zh` / `cm` | `createApi('zh')` / `createApi('cm')` | 萌娘百科（主站 / 共享站） |
| `src/bot/qw/`     | `qw`        | `createApi('qw')`                     | 求闻百科                  |
| `src/bot/uew/`    | `uew`       | `createApi('uew')`                    | United Earth Wiki         |
| `src/bot/vjp/`    | `vjp`       | `createApi('vjp')`                    | Vocawiki                  |
| `src/bot/elaina/` | `elaina`    | `createApi('elaina')`                 | ElainaWiki（Miraheze）    |

## 编码与类型约束

- **TypeScript 易错项**：项目开启 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` 与 `verbatimModuleSyntax`（纯类型必须用 `import type` 或内联 `type`）。跨目录导入优先使用 `package.json` 的 `imports` 中定义的 `#模块名` 别名；`wikiparser-node` 的 Token 类型（如 `Parser.TranscludeToken`）直接从 `import Parser from 'wikiparser-node'` 获取。
- **Oxlint 强制规则**：
    - `src/lib/**`、`src/infra/**`、`src/wikitext/**`、`src/notify/**`、`src/tasks/**` 与 `src/runner.ts` 要求所有导出函数与方法显式标注参数及返回值类型（`typescript/explicit-module-boundary-types`）。
    - 禁止直接导入原始 `dayjs` 或 `consola`（除 `src/infra/time.ts` / `src/infra/logger.ts` 外统一从 `#infra` 导入 `dayjs` / `Dayjs` 与 `logger`）；Node 内置模块必须带 `node:` 前缀；禁止循环依赖。
    - 所有 `if` / `for` / `while` 必须带花括号；禁止浮空或误用 Promise（允许顶层 IIFE），`try / catch` 内返回 Promise 需写 `return await`；仅抛出 `Error` 实例；联合类型 `switch` 需覆盖全部分支。
- **格式与注释**：代码格式交由 `pnpm fmt` 统一处理；代码注释与 JSDoc 使用中文。

## 机器人脚本开发准则

1. **统一入口**：站点脚本先调用 #infra 的 loadEnvironment()，再通过 #api 的 createApi(site) 为本次运行创建所需客户端。站点脚本一律通过 `#runner` 的 `run(targets, task, notify?)` 在顶层异步 IIFE `(async () => { ... })();` 中启动；需要飞书运行报告时传入 `notify = true`。
2. **防编辑冲突**：基于已拉取内容全量写回页面时，必须传入 `baserevid`（来自 `getContent` 或 `batchQuery` 的 `revid`）。
3. **请求限速**：批量编辑或高频请求必须使用 `#infra` 的 `createRateLimiter()`（默认并发 3、每秒最多 2 个任务），不要无限制 `Promise.all`。
4. **统一时区**：时间处理一律从 `#infra` 导入预配置好的 `dayjs`（默认 `Asia/Shanghai`），不要直接导入原始 `dayjs`。
5. **增量水位线**：基于 `recentchanges` 的增量脚本使用 `#infra` 的 `getTimeData(name)` / `updateTimeData(name, isoTime)` 维护独立 `bot-state` 分支下的 `<name>.json`，仅在处理完成后更新。
6. **Wikitext 优先使用 AST**：优先使用 `wikiparser-node` AST 或 `#wikitext` 辅助函数；页面级自动修复优先使用 `wikitidy`，避免脆弱的正则替换。
7. **统一英文彩色日志**：日志输出一律使用 `#infra` 导出的 `logger`（`start` / `info` / `success` / `warn` / `error`），避免直接使用 `console.*`。所有日志消息与抛出的 `Error` 文案必须使用清晰、自然的英语，准确表达操作内容与结果（计数使用 `pluralize()` 处理单复数；MediaWiki 页面标题保留原文）。

## 测试规范

- 测试位于 `test/`，目录结构与 `src/` 对应（站点脚本测试位于 `test/bot/scripts/<site>/<script>.test.ts`）。
- **完全离线**：所有单元测试禁止发起真实 MediaWiki、GitHub 或飞书网络请求；禁止提交 `.only` 或无断言测试。
- **公共库与任务测试**：使用 `test/helpers/api.ts` 的 `createApiStub()` mock `post`、`postWithToken` 与 `login`。
- **站点脚本测试**：使用 `test/helpers/bot.ts` 的 `runtime`（已自动 mock `#api`、`#runner`、`#infra/env`、`#infra/logger`、`#infra/dry-run`、`#infra/rate-limit`、`#infra/state`）与 `editedPage`；在 `beforeEach` 中调用 `vi.resetModules()` 和 `runtime.reset()`，测试体中动态 `await import('#bot/<site>/<script>')`，通过 `await runtime.drain()` 断言结果。
- 新增或修改逻辑时，同步补充或更新对应测试。

## 自动生成文件与工作流约定

以下文件由 GitHub Actions 或机器人自动维护，除非修改生成器本身，否则不要手工编辑：

- **`src/bot/*/README.md`**：由 `.github/workflows/Generate READMEs.yaml` 调用 `pnpm readme` 生成（**`pnpm readme` 仅供 GitHub Actions 使用，不应手动执行**）。在 `.github/workflows/*.yaml` 中新增或修改 job 时，须在 job 键上方添加 `# 说明: <任务描述>` 注释。
- **`.vscode/settings.json` 中的 `conventionalCommits.scopes`**：由 `.github/workflows/Generate Scopes.yaml` 自动同步。
- **`bot-state` 分支下的 `<name>.json`**：运行期状态文件（包含各任务 `time` 水位线及 `deleteRedirect.json` 的 `inUsedRedirect` 字段），由机器人与维护任务自动读写。

## 操作安全与提交约定

- **严禁擅自运行机器人脚本**：未经用户明确允许，**不得运行 `src/bot/` 内的任何脚本**（包括 `npx tsx src/bot/<site>/<script>.ts` 与 `pnpm test:live`）。
- **凭证安全**：严禁硬编码 `.env`、密码、Token 或自定义请求头，也不要在日志中打印敏感环境变量。
- **Git Commit**：提交信息统一使用**英文**并遵循 Conventional Commits 规范，Scope 遵循 `scripts/lib/scopes.ts` 规则：
    - 核心模块用小写前缀：`api/<name>`、`infra/<name>`、`lib/<name>`、`notify/<name>`、`tasks/<name>`、`wikitext/<name>`。
    - 站点脚本用大写前缀：`MGP/<name>`、`QW/<name>`、`UEW/<name>`、`VJP/<name>`、`ELAINA/<name>`。

## 运行环境与并发

- 所有任务使用 .node-version 指定的 Node 26。普通站点和本地调试使用 tsx。仅 MGP、UEW（含手动任务）和涉及萌百的跨站模板同步沿用 pnpm start。新增站点默认使用普通 tsx，禁止在单个工作流覆盖 Node 版本。
- 工作流默认 contents 只读，写入 bot-state 或自动提交的任务单独声明写权限。机器人检出时禁用凭证持久化，先执行 setup-bot，凭证仅注入 run-bot 或对应脚本步骤。模板同步新增站点时同步调整其凭证。
- 修改同一状态文件的任务必须共用并发组并排队。updateTaskState 的回调可能因冲突重试，必须基于最新状态重放增删，禁止直接覆盖预先获取的完整快照。
