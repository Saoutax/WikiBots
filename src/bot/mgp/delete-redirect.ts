import type { ApiDeleteResponse, ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { z } from 'zod';
import { cmapi, zhapi } from '@/api';
import {
    booleanFilter,
    createRateLimiter,
    dayjs,
    getTimeData,
    readGHFile,
    updateTimeData,
    writeGHFile,
} from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';

const inUsedRedirectSchema = z.record(z.string(), z.array(z.string()));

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
            throw new Error('移动日志响应不完整');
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
            throw new Error('移动日志续查游标异常');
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
            throw new Error(`无法确认文件页面：${title}`);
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
            throw new Error(`无法确认重定向仍未被使用：${title}`);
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
            { retry: 0, noCache: true },
        );
        if (result.delete?.title !== title) {
            throw new Error(`未确认删除结果：${title}`);
        }
        console.log(`Deleted redirect: ${title}`);
    });
};

const processRecord = async (lestart: string, inUsed: string[]): Promise<void> => {
    const filepath = 'data/inUsedRedirect.json',
        { content, sha } = await readGHFile(filepath),
        record = inUsedRedirectSchema.parse(JSON.parse(content)),
        original = JSON.stringify(record);

    if (inUsed.length > 0) {
        record[lestart] = inUsed;
    }

    for (const [timestamp, files] of Object.entries(record)) {
        if (files.length === 0) {
            delete record[timestamp];
            continue;
        }

        const usage = await cmbot.checkGlobalUsage(files),
            { isFalse: notInUsed, isTrue: stillInUsed } = booleanFilter(usage);

        if (notInUsed.length > 0) {
            await deleteRedirect(notInUsed);
        }

        if (stillInUsed.length > 0) {
            record[timestamp] = stillInUsed;
        } else {
            delete record[timestamp];
        }
    }

    if (JSON.stringify(record) !== original) {
        await writeGHFile(
            filepath,
            JSON.stringify(record, null, 4),
            'chore: auto update inUsedRedirect record',
            sha,
        );
        console.log(
            `Updated ${filepath}: tracking ${Object.keys(record).length} timestamp group(s).`,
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
            console.log(
                `Move log window ${leend ?? 'initial'} ~ ${lestart}: ${movedFiles.length} moved file(s).`,
            );

            const redirects = await cmbot.checkRedirect(movedFiles),
                { isTrue: isRedirect } = booleanFilter(redirects);

            const usage = await cmbot.checkGlobalUsage(isRedirect),
                { isFalse, isTrue } = booleanFilter(usage);
            console.log(
                `Redirects: ${isRedirect.length} total (${isFalse.length} unused, ${isTrue.length} in use).`,
            );

            if (isTrue.length > 0) {
                console.log(`共 ${isTrue.length} 个重定向仍存在使用：\n${isTrue.join('\n')}`);
            }

            if (isFalse.length > 0) {
                await deleteRedirect(isFalse);
            } else {
                console.log('没有需要删除的重定向');
            }

            await processRecord(lestart, isTrue);

            await updateTimeData('deleteRedirect', lestart);
        },
    );
})();
