import type { MediaWikiApi } from 'wiki-saikou';
import { Login, type SiteAccount } from '@/api';
import {
    getDryRunSummary,
    isDryRun,
    logger,
    pluralize,
    resetDryRunCounter,
    startLogCapture,
} from '@/infra';
import { notifyRun } from '@/notify';

interface BotTarget {
    api: MediaWikiApi;
    site: SiteAccount['site'];
    account?: SiteAccount['account'];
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
 * 统一机器人脚本入口
 *
 * @param targets - 单个或多个登录目标
 * @param task - 任务体
 * @param notify - 是否在任务成功时推送飞书通知，默认 false；失败时始终推送
 */
const run = async (
    targets: BotTarget | BotTarget[],
    task: () => Promise<void>,
    notify = false,
): Promise<void> => {
    const list = Array.isArray(targets) ? targets : [targets];
    const capture = startLogCapture();
    const startedAt = Date.now();
    const dryRun = isDryRun();
    let ok = true;

    if (dryRun) {
        resetDryRunCounter();
        logger.info(
            'Dry-run mode enabled: writes, state updates, and notifications are suppressed.',
        );
    }
    logger.start(`Task started at ${new Date().toISOString()}.`);

    try {
        for (const { api, site, account = 'bot' } of list) {
            await new Login(api).login({ site, account });
        }
        await task();
    } catch (error) {
        ok = false;
        logger.error(`Failed to run task on ${list.map(({ site }) => site).join(', ')}:`, error);
        process.exitCode = 1;
    } finally {
        try {
            if (dryRun) {
                logger.info(formatDryRunSummary());
            }
            logger.info(`Task finished at ${new Date().toISOString()}.`);
            if (!dryRun && (notify || !ok)) {
                await notifyRun({
                    ok,
                    sites: list.map(({ site }) => site),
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
