import { isEqual, partition } from 'es-toolkit';
import type { ApiDeleteResponse, ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { z } from 'zod';
import { cmapi, zhapi } from '@/api';
import {
    createRateLimiter,
    dayjs,
    getTimeData,
    logger,
    pluralize,
    readTaskState,
    updateTaskState,
    updateTimeData,
} from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';

const inUsedRedirectSchema = z.record(z.string(), z.array(z.string()));

const partitionFlags = (flags: Record<string, boolean>): [string[], string[]] =>
    partition(Object.keys(flags), key => Boolean(flags[key]));

const cmbot = new BotInstance(cmapi);

const getRecentMoves = async (lestart: string, leend: string | undefined): Promise<string[]> => {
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
const marked = (value: unknown) => value === true || value === '';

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
        record[lestart] = inUsed;
    }

    for (const [timestamp, files] of Object.entries(record)) {
        if (files.length === 0) {
            delete record[timestamp];
            continue;
        }

        const usage = await cmbot.checkGlobalUsage(files),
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
        await updateTaskState(
            'deleteRedirect',
            'chore: auto update inUsedRedirect record',
            currentState => ({
                ...currentState,
                inUsedRedirect: record,
            }),
        );
        logger.success(
            `Updated deleteRedirect state: tracking ${pluralize(Object.keys(record).length, 'timestamp group')}.`,
        );
    }
};

(async () => {
    await run(
        [
            { api: zhapi, site: 'zh' },
            { api: cmapi, site: 'cm' },
        ],
        async () => {
            const now = dayjs.tz(),
                lestart = now.toISOString(),
                leend = await getTimeData('deleteRedirect');

            const movedFiles = await getRecentMoves(lestart, leend);
            logger.info(
                `Move log window ${leend ?? 'initial'} ~ ${lestart}: found ${pluralize(movedFiles.length, 'moved file')}.`,
            );

            const redirects = await cmbot.checkRedirect(movedFiles),
                [isRedirect] = partitionFlags(redirects);

            const usage = await cmbot.checkGlobalUsage(isRedirect),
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
        },
    );
})();
