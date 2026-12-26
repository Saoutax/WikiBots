# AGENTS.md

本文件为在 `Saoutax/WikiBots` 仓库中工作的 AI 编程助手提供项目约束、分层边界与开发约定。

## 项目概览

`WikiBots` 是多站点 MediaWiki 机器人脚本仓库，基于 TypeScript（ESM）+ `pnpm` + `tsx` 直接运行，无构建产物，通过 GitHub Actions 定时或手动执行。

## 常用命令

提交前运行以下检查。Lefthook 在 pre-commit 依次检查远程同步、仅格式化暂存文件并重新暂存修复，然后并行执行 Lint、类型检查和离线测试。暂存 package.json、pnpm-lock.yaml 或 pnpm-workspace.yaml 时同时校验冻结锁文件。合并、变基或切换分支后若 pnpm-lock.yaml 改变，自动安装冻结依赖。CI 仍检查全仓格式。

```bash
pnpm fmt        # oxfmt 格式化（CI 使用 pnpm fmt:check）
pnpm lint       # oxlint 类型感知静态检查
pnpm typecheck  # tsc -p tsconfig.typecheck.json --noEmit（排除 src/bot/tmp）
pnpm test       # vitest run（离线单元测试）
```

## 目录结构与依赖分层

`oxlint.config.ts` 通过 `no-restricted-imports` 强制单向分层与入口收敛：生产模块间通过一级入口导入，模块内部使用 `./`。禁止通过父目录或内部子路径绕过分层。仅测试可使用子路径和加载站点入口。静态 JSON 由任务或站点通过 `#config/*` 读取。

| 目录          | 职责                             | 允许依赖的源码模块                              |
| ------------- | -------------------------------- | ----------------------------------------------- |
| src/infra     | 时间、日志、限速、环境与模拟运行 | 无                                              |
| src/api       | 站点注册表、会话、登录           | infra                                           |
| src/state     | GitHub 存储、状态更新与冲突重试  | infra                                           |
| src/wikitext  | 纯文本、AST 和日期处理           | infra                                           |
| src/lib       | MediaWiki 操作                   | infra、api                                      |
| src/notify    | 飞书通知和脱敏                   | infra、api                                      |
| src/tasks     | 跨站点任务编排                   | infra、state、lib、wikitext                     |
| src/runner.ts | 登录、任务执行与通知             | infra、api、notify                              |
| src/bot       | 站点入口                         | infra、state、api、lib、tasks、wikitext、runner |

`scripts/` 用于仓库维护，禁止依赖机器人脚本。`src/types/` 提供类型声明，`src/bot/tmp/` 仅供本地调试。

## 站点映射

| 脚本目录          | `site` 标识 | 登录目标                                    | 站点                      |
| :---------------- | :---------- | :------------------------------------------ | :------------------------ |
| `src/bot/mgp/`    | `zh` / `cm` | `createTarget('zh')` / `createTarget('cm')` | 萌娘百科（主站 / 共享站） |
| `src/bot/qw/`     | `qw`        | `createTarget('qw')`                        | 求闻百科                  |
| `src/bot/uew/`    | `uew`       | `createTarget('uew')`                       | United Earth Wiki         |
| `src/bot/vjp/`    | `vjp`       | `createTarget('vjp')`                       | Vocawiki                  |
| `src/bot/elaina/` | `elaina`    | `createTarget('elaina')`                    | ElainaWiki（Miraheze）    |

## 编码与类型约束

- **TypeScript 易错项**：项目开启 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` 与 `verbatimModuleSyntax`（纯类型必须用 `import type` 或内联 `type`）。跨目录导入优先使用 `package.json` 的 `imports` 中定义的 `#模块名` 别名；`wikiparser-node` 的 Token 类型（如 `Parser.TranscludeToken`）直接从 `import Parser from 'wikiparser-node'` 获取。
- **Oxlint 强制规则**：
    - `src/state/**`、`src/lib/**`、`src/infra/**`、`src/wikitext/**`、`src/notify/**`、`src/tasks/**` 与 `src/runner.ts` 要求所有导出函数与方法显式标注参数及返回值类型（`typescript/explicit-module-boundary-types`）。
    - 禁止直接导入原始 `dayjs` 或 `consola`（除 `src/infra/time.ts` / `src/infra/logger.ts` 外统一从 `#infra` 导入 `dayjs` / `Dayjs` 与 `logger`）；Node 内置模块必须带 `node:` 前缀；禁止循环依赖。
    - 所有 `if` / `for` / `while` 必须带花括号；禁止浮空或误用 Promise，`try / catch` 内返回 Promise 需写 `return await`；仅抛出 `Error` 实例；联合类型 `switch` 需覆盖全部分支。
- **格式与注释**：代码格式交由 `pnpm fmt` 统一处理；代码注释与 JSDoc 使用中文。

## 机器人脚本开发准则

1. **统一入口**：导出异步 `main()`，仅在 `if (import.meta.main) { await main(); }` 中直接启动。`main` 内调用 `#infra` 的 `loadEnvironment()`，通过 `#api` 的 `createTarget(site)` 获取目标，传给 `#runner` 的 `run(targets, task, notify?)`。任务复用目标的 `api`。成功时也需要通知则传 `true`。
2. **防编辑冲突**：基于已拉取内容全量写回页面时，必须传入 `baserevid`（来自 `getContent` 或 `bot.query.batchPages` 的 `revid`）。
3. **请求限速**：批量编辑或高频请求必须使用 `#infra` 的 `createRateLimiter()`（默认并发 3、每秒最多 2 个任务），不要无限制 `Promise.all`。
4. **统一时区**：时间处理一律从 `#infra` 导入预配置好的 `dayjs`（默认 `Asia/Shanghai`），不要直接导入原始 `dayjs`。
5. **增量水位线**：基于 `recentchanges` 的增量脚本使用 `#state` 的 `getTimeData(name)` / `updateTimeData(name, isoTime)` 维护独立 `bot-state` 分支下的 `<name>.json`，仅在处理完成后更新。
6. **Wikitext 优先使用 AST**：优先使用 `wikiparser-node` AST 或 `#wikitext` 辅助函数；页面级自动修复优先使用 `wikitidy`，避免脆弱的正则替换。
7. **统一英文彩色日志**：日志输出一律使用 `#infra` 导出的 `logger`（`start` / `info` / `success` / `warn` / `error`），避免直接使用 `console.*`。所有日志消息与抛出的 `Error` 文案必须使用清晰、自然的英语，准确表达操作内容与结果（计数使用 `pluralize()` 处理单复数；MediaWiki 页面标题保留原文）。

## 测试规范

- 测试位于 `test/`，目录结构与 `src/` 对应（站点脚本测试位于 `test/bot/scripts/<site>/<script>.test.ts`）。
- **完全离线**：所有单元测试禁止发起真实 MediaWiki、GitHub 或飞书网络请求；禁止提交 `.only` 或无断言测试。
- **公共库与任务测试**：使用 `test/helpers/api.ts` 的 `createApiStub()` mock `post`、`postWithToken` 与 `login`。
- **站点脚本测试**：先导入 `test/helpers/bot.ts` 的 `runtime`，再在测试模块顶层动态导入一次站点 `main`。`beforeEach` 调用 `runtime.reset()`，用例内 `await main()` 后通过 `runtime.result()` 断言。辅助模块模拟 `#api`、`#runner`、`#state` 及环境加载、日志和限速，dry-run 使用真实参数解析。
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
    - 核心模块用小写前缀：`api/<name>`、`state/<name>`、`infra/<name>`、`lib/<name>`、`notify/<name>`、`tasks/<name>`、`wikitext/<name>`。
    - 站点脚本用大写前缀：`MGP/<name>`、`QW/<name>`、`UEW/<name>`、`VJP/<name>`、`ELAINA/<name>`。

## 运行环境与并发

- 所有任务使用 .node-version 指定的 Node 26。普通站点和本地调试使用 tsx。仅 MGP、UEW（含手动任务）和涉及萌百的跨站模板同步沿用 pnpm start。新增站点默认使用普通 tsx，禁止在单个工作流覆盖 Node 版本。
- 工作流默认 contents 只读，写入 bot-state 或自动提交的任务单独声明写权限。机器人检出时禁用凭证持久化，先执行 setup-bot，凭证仅注入 run-bot 或对应脚本步骤。模板同步新增站点时同步调整其凭证。
- 修改同一状态文件的任务必须共用并发组并排队。updateTaskState 的回调可能因冲突重试，必须基于最新状态重放增删，禁止直接覆盖预先获取的完整快照。
