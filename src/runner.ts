import type { MediaWikiApi } from 'wiki-saikou';
import { createApi, Login, type SiteAccount, type SiteId } from '#api';
import {
    getDryRunSummary,
    isDryRun,
    loadEnvironment,
    logger,
    pluralize,
    resetDryRunCounter,
    startLogCapture,
} from '#infra';
import { BotInstance } from '#lib';
import { notifyRun } from '#notify';

interface Context {
    api: MediaWikiApi;
    bot: BotInstance;
}
type SiteList = readonly [SiteId, ...SiteId[]];
type Targets = SiteId | SiteList;
type Selected<T extends Targets> = T extends readonly SiteId[] ? T[number] : T;
type TaskContext<T extends Targets> = T extends SiteId ? Context : Record<Selected<T>, Context>;
interface RunOptions<T extends Targets> {
    notify?: boolean;
    accounts?: Partial<Record<Selected<T>, SiteAccount['account']>>;
}

const formatDryRunSummary = (): string => {
    const entries = Object.entries(getDryRunSummary());
    if (entries.length === 0) {
        return '[dry-run] Summary: no write actions intercepted.';
    }
    const parts = entries.map(([kind, count]) =>
        kind === 'state' ? pluralize(count, 'state update') : pluralize(count, kind),
    );
    return `[dry-run] Summary: intercepted ${parts.join(', ')}.`;
};

/**
 * 为每个站点创建独立会话。单站直接提供上下文，多站以站点标识为键。
 * 默认使用 bot 账号，失败时始终通知，模拟运行时跳过通知。
 */
const run = async <const T extends Targets>(
    targets: T,
    task: (context: TaskContext<T>) => Promise<void>,
    options: RunOptions<T> = {},
): Promise<void> => {
    const sites: SiteList = typeof targets === 'string' ? [targets] : targets;
    const accounts: Partial<Record<SiteId, SiteAccount['account']>> = options.accounts ?? {};
    const capture = startLogCapture();
    const startedAt = Date.now();
    let dryRun = false;
    let ok = true;

    try {
        loadEnvironment();
        dryRun = isDryRun();
        if (dryRun) {
            resetDryRunCounter();
            logger.info(
                'Dry-run mode enabled: writes, state updates, and notifications are suppressed.',
            );
        }
        logger.start(`Task started at ${new Date().toISOString()}.`);

        if (new Set(sites).size !== sites.length) {
            throw new Error('Each site can only be selected once.');
        }
        const sessions: Partial<Record<SiteId, Context>> = {};
        for (const site of sites) {
            const api = createApi(site);
            await new Login(api).login({ site, account: accounts[site] ?? 'bot' });
            sessions[site] = { api, bot: new BotInstance(api) };
        }
        // 所有目标登录成功后才调用任务，此时每个请求的站点都已有上下文。
        await task((typeof targets === 'string' ? sessions[sites[0]] : sessions) as TaskContext<T>);
    } catch (error) {
        ok = false;
        logger.error(`Failed to run task on ${sites.join(', ')}:`, error);
        process.exitCode = 1;
    } finally {
        try {
            if (dryRun) {
                logger.info(formatDryRunSummary());
            }
            logger.info(`Task finished at ${new Date().toISOString()}.`);
            if (!dryRun && (options.notify || !ok)) {
                await notifyRun({
                    ok,
                    sites: [...sites],
                    durationMs: Date.now() - startedAt,
                    log: capture.text(),
                });
            }
        } finally {
            capture.restore();
        }
    }
};

export { run };
