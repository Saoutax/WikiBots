import { isEqual, partition } from 'es-toolkit';
import type { ApiDeleteResponse, ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { z } from 'zod';
import { createTarget } from '#api';
import { createRateLimiter, dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { getTimeData, readTaskState, updateTaskState, updateTimeData } from '#state';

const partitionFlags = (flags: Record<string, boolean>): [string[], string[]] =>
    partition(Object.keys(flags), key => Boolean(flags[key]));

const marked = (value: unknown) => value === true || value === '';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const cmTarget = createTarget('cm');
    const cmapi = cmTarget.api;
    const zhTarget = createTarget('zh');

    const inUsedRedirectSchema = z.record(z.string(), z.array(z.string()));

    const cmbot = new BotInstance(cmapi);

    const getRecentMoves = async (
        lestart: string,
        leend: string | undefined,
    ): Promise<string[]> => {
        const files = new Set<string>();
        let cursor: ApiQueryResponseWithResult['continue'];
        do {
            const { data } = await cmapi.post<ApiQueryResponseWithResult>({
                action: 'query',
                list: 'logevents',
                letype: 'move',
                lenamespace: 6,
                lelimit: 500,
                lestart,
                leend,
                ...cursor,
            });
            if (!Array.isArray(data.query?.logevents)) {
                throw new Error('Incomplete move log response.');
            }
            for (const event of data.query.logevents) {
                if (event.title) {
                    files.add(event.title);
                }
            }
            if (
                data.continue &&
                (!data.continue.lecontinue || data.continue.lecontinue === cursor?.lecontinue)
            ) {
                throw new Error('Invalid move log continuation cursor.');
            }
            cursor = data.continue;
        } while (cursor);
        return [...files];
    };

    // 兼容 formatversion=1 的空字符串标记；不把任意真值视为有效标记。

    const deleteRedirect = async (titles: string[]): Promise<void> => {
        const limiter = createRateLimiter();
        await limiter.map(titles, async title => {
            // 历史记录中的标题可能已被重新上传；在限速队列出队后核实当前页面。
            const { data } = await cmapi.post<ApiQueryResponseWithResult>(
                {
                    action: 'query',
                    prop: 'info|globalusage',
                    titles: title,
                    gulimit: 1,
                },
                { cache: 'no-store' },
            );
            const page = data.query.pages?.[0];
            if (page?.title !== title || page.ns !== 6) {
                throw new Error(`Unable to verify file page: ${title}.`);
            }
            if (!marked(page.redirect) || Object.hasOwn(page, 'missing')) {
                return;
            }
            // 不把属性缺失或模块警告当作可删除的依据。
            if (
                !Array.isArray(page.globalusage) ||
                page.globalusage.length !== 0 ||
                data.continue ||
                data.warnings
            ) {
                throw new Error(`Unable to verify redirect usage: ${title}.`);
            }
            const { data: result } = await cmapi.postWithToken<ApiDeleteResponse>(
                'csrf',
                {
                    action: 'delete',
                    title,
                    reason: '自动删除文件移动残留重定向',
                    tags: 'Bot',
                    bot: true,
                },
                { retry: 1, noCache: true },
            );
            if (result.delete?.title !== title) {
                throw new Error(`Failed to confirm deletion of ${title}.`);
            }
            logger.success(`Deleted unused redirect: ${title}.`);
        });
    };

    const processRecord = async (lestart: string, inUsed: string[]): Promise<void> => {
        const state = await readTaskState('deleteRedirect'),
            record = inUsedRedirectSchema.parse(state.inUsedRedirect ?? {}),
            original = structuredClone(record);

        if (inUsed.length > 0) {
            record[lestart] = [...new Set([...(record[lestart] ?? []), ...inUsed])];
        }

        for (const [timestamp, files] of Object.entries(record)) {
            if (files.length === 0) {
                delete record[timestamp];
                continue;
            }

            const usage = await cmbot.query.checkGlobalUsage(files),
                [stillInUsed, notInUsed] = partitionFlags(usage);

            if (notInUsed.length > 0) {
                await deleteRedirect(notInUsed);
            }

            if (stillInUsed.length > 0) {
                record[timestamp] = stillInUsed;
            } else {
                delete record[timestamp];
            }
        }

        if (!isEqual(record, original)) {
            const updated = await updateTaskState(
                'deleteRedirect',
                'chore: auto update inUsedRedirect record',
                currentState => {
                    // 每次冲突重试都将本次增删应用于最新记录，避免恢复已清理的分组。
                    const latest = inUsedRedirectSchema.parse(currentState.inUsedRedirect ?? {});
                    const merged = { ...latest };
                    for (const key of new Set([...Object.keys(original), ...Object.keys(record)])) {
                        const before = new Set(original[key]);
                        const after = new Set(record[key]);
                        const files = new Set(latest[key]);
                        for (const file of before) {
                            if (!after.has(file)) {
                                files.delete(file);
                            }
                        }
                        for (const file of after) {
                            if (!before.has(file)) {
                                files.add(file);
                            }
                        }
                        if (files.size > 0) {
                            merged[key] = [...files];
                        } else {
                            delete merged[key];
                        }
                    }
                    return isEqual(latest, merged)
                        ? undefined
                        : { ...currentState, inUsedRedirect: merged };
                },
            );
            if (updated) {
                logger.success('Updated the tracked redirect records.');
            }
        }
    };

    await run([zhTarget, cmTarget], async () => {
        const now = dayjs.tz(),
            lestart = now.toISOString(),
            leend = await getTimeData('deleteRedirect');

        const movedFiles = await getRecentMoves(lestart, leend);
        logger.info(
            `Move log window ${leend ?? 'initial'} ~ ${lestart}: found ${pluralize(movedFiles.length, 'moved file')}.`,
        );

        const redirects = await cmbot.page.checkRedirect(movedFiles),
            [isRedirect] = partitionFlags(redirects);

        const usage = await cmbot.query.checkGlobalUsage(isRedirect),
            [isTrue, isFalse] = partitionFlags(usage);
        logger.info(
            `Checked ${pluralize(isRedirect.length, 'redirect')}: ${isFalse.length} unused, ${isTrue.length} still in use.`,
        );

        if (isTrue.length > 0) {
            logger.warn(
                `${pluralize(isTrue.length, 'redirect')} still in use:\n${isTrue.join('\n')}`,
            );
        }

        if (isFalse.length > 0) {
            await deleteRedirect(isFalse);
        } else {
            logger.info('No unused redirects need to be deleted.');
        }

        await processRecord(lestart, isTrue);

        await updateTimeData('deleteRedirect', lestart);
    });
};
if (import.meta.main) {
    await main();
}
