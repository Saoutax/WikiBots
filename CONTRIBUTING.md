# WikiBots 开发指南

## 本地检查

使用 `pnpm install --frozen-lockfile` 安装依赖。合并、变基或切换分支后，Lefthook 会检查 `pnpm-lock.yaml` 是否变化。发生变化时自动执行冻结安装；若安装失败，按提示手动重试。

## 提交前检查

1. 检查当前分支与上游的同步状态。远程领先时暂停提交，拉取失败或超时会警告并继续。合并或变基进行中、分离头指针及没有上游的分支会跳过检查。
2. Oxfmt 只处理 `{staged_files}`，Lefthook 通过 `stage_fixed` 自动暂存修复。部分暂存时 Lefthook 会暂时隐藏未暂存改动，格式化后再还原。若改动与格式修复冲突，请核对 `git diff` 和 `git diff --cached`。
3. 并行执行 `pnpm lint`、`pnpm typecheck` 和 `pnpm test`。暂存 `package.json`、`pnpm-lock.yaml` 或 `pnpm-workspace.yaml` 时还会执行 `pnpm install --frozen-lockfile --lockfile-only`。

CI 会检查全仓格式，本地可用 `pnpm fmt:check` 验证。`pnpm fmt` 会格式化全仓。离线测试无需站点账号。

## 新增站点与任务

1. 在 [站点注册表](src/api/config.ts) 定义地址、显示名、账号和密码环境变量名称。`SiteId`、`SiteAccount` 和模板同步可用站点从注册表派生。凭证只放在本地 .env 或 Actions Secrets 中。
2. 在 `src/bot/<site>/` 顶层直接 `await run(...)`。入口由 `#runner` 统一加载环境、创建客户端、登录、捕获日志并发送通知。导入脚本会立即执行任务。
3. 通过 `BotInstance` 的 `page.getContent` 读取页面，`query.batchPages` 批量读取，`query.categoryMembers` 枚举分类，`edit` 写入。全量写回时传入 `baserevid`。通用任务放在 `#tasks`，站点别名等规则由入口传给 `#wikitext` 的文本处理函数。
4. 状态读写通过 `#state`。冲突重试时将增删应用到最新状态，同一资源共用并发组。仅处理成功后推进水位线。
5. 在工作流中登记脚本、中文说明、手动选项和调度条件。默认只读，仅状态写入任务增加写权限和 `GITHUB_TOKEN`，同时更新工作流权限测试。模板同步需要在对应执行步骤提供所涉及站点的凭证。
6. 在 `test/bot/scripts/<site>/` 添加离线测试。用 `test/helpers/bot.ts` 注册模拟，在 `beforeEach` 调用 `runtime.reset()` 重置模块和模拟数据。用例中配置好响应后执行 `await import('#bot/qw/null-edit')`。顶层等待保证导入完成后可以直接检查 `runtime.result()` 和模拟请求。

## 站点入口

单站点回调只解构需要的字段。`api` 是已登录的客户端，`bot` 是基于同一会话创建的 `BotInstance`。

```ts
import { run } from '#runner';

await run('qw', async ({ bot }) => {
    const { content } = await bot.page.getContent('Example');
    // 处理页面内容
});
```

多站点按声明顺序登录，全部登录成功后调用回调。每个站点只能出现一次。传入数组时始终按站点名访问会话。

```ts
import { run } from '#runner';

await run(
    ['zh', 'cm'],
    async ({ zh, cm }) => {
        const pages = await zh.bot.query.batchPages(['Example']);
        const usage = await cm.bot.query.checkGlobalUsage(['File:Example.jpg']);
        // 处理查询结果
    },
    { notify: true },
);
```

默认使用 bot 账号，按需通过第三个参数 `{ accounts: { zh: 'main' } }` 指定其他账号。默认只在失败时通知，`notify: true` 同时开启成功通知。模拟运行跳过通知。

## 配置与验证

登录时检查当前账号的密码变量。写入 GitHub 前检查 `GITHUB_TOKEN`，公开读取允许匿名。求闻分类零编辑要求 `CATEGORY`。飞书推送可整体关闭，部分配置会提示缺失。`--dry-run`、`DRY_RUN=1` 和 `DRY_RUN=true` 共用同一判断逻辑。模拟运行仍会登录和读取站点，不能代替离线测试。

`pnpm test` 会读取真实工作流，检查站点任务清单、说明、cron、手动选项、运行环境及权限。站点 README 和提交作用域交由 GitHub Actions 维护。更多约束见 [AGENTS.md](AGENTS.md)。
