import { qwapi as api } from '@/api';
import { createRateLimiter, dayjs, getTimeData, updateTimeData } from '@/infra';
import { BotInstance, collectRecentChanges } from '@/lib';
import { run } from '@/runner';
import { normaliseIsbnInWikitext } from '@/wikitext';

const taskName = 'isbnNormaliseQW';
const bot = new BotInstance(api);

const getRecentPages = async (rcstart: string, rcend: string): Promise<string[]> => {
    const titles = new Set<string>();

    await collectRecentChanges<{ title: string }>(
        api,
        {
            action: 'query',
            rcprop: 'title',
            rctype: 'edit|new',
            rcnamespace: 0,
            rctoponly: true,
            rcstart,
            rcend,
            rclimit: 'max',
        },
        list => {
            for (const { title } of list) {
                titles.add(title);
            }
        },
    );

    return [...titles];
};

const buildSummary = (templateNormalised: number, booksourceUpdated: number): string => {
    const parts: string[] = [];
    if (booksourceUpdated > 0) {
        parts.push('规范化书源链接');
    }
    if (templateNormalised > 0) {
        parts.push('规范化 ISBN 模板格式');
    }
    return parts.length > 0 ? `[Bot] ${parts.join('、')}` : '[Bot] 规范化 ISBN';
};

(async () => {
    await run(
        { api, site: 'qw' },
        async () => {
            const now = dayjs().tz(),
                rcstart = now.toISOString(),
                rcend = (await getTimeData(taskName)) ?? now.subtract(1, 'day').toISOString();

            const titles = await getRecentPages(rcstart, rcend);
            if (titles.length === 0) {
                console.log(`Window ${rcend} ~ ${rcstart}: no recent changes.`);
                await updateTimeData(taskName, rcstart);
                return;
            }

            const pageContent = await bot.batchQuery(titles, 500);
            const edits: Array<{
                title: string;
                text: string;
                revid: number;
                summary: string;
            }> = [];

            for (const title of titles) {
                const page = pageContent[title];
                if (!page) {
                    console.warn(`Missing page: ${title}`);
                    continue;
                }

                const result = normaliseIsbnInWikitext(page.content);
                if (result.changed && result.code !== page.content) {
                    edits.push({
                        title,
                        text: result.code,
                        revid: page.revid,
                        summary: buildSummary(result.templateNormalised, result.booksourceUpdated),
                    });
                }
            }

            console.log(
                `Window ${rcend} ~ ${rcstart}: queried ${titles.length} page(s), ${edits.length} page(s) to edit.`,
            );

            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            const failures: unknown[] = [];
            await limiter.map(edits, async ({ title, text, revid, summary }) => {
                try {
                    const { data } = await bot.edit({ title, text, baserevid: revid, summary });
                    if (data.edit?.result !== 'Success') {
                        throw new Error(`Edit failed: ${title}`);
                    }
                    console.log(`Done: ${title} (${summary})`);
                } catch (error) {
                    console.error(`Failed: ${title}`, error);
                    failures.push(error);
                }
            });
            if (failures.length > 0) {
                throw new AggregateError(failures, `${failures.length} ISBN edit(s) failed`);
            }
            await updateTimeData(taskName, rcstart);
        },
        true,
    );
})();
