import { MediaWikiApiError, WikiSaikouError } from 'wiki-saikou';
import { qwapi as api } from '@/api';
import { createRateLimiter, dayjs, getTimeData, logger, pluralize, updateTimeData } from '@/infra';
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

const prepareEdit = (title: string, page: { content: string; revid: number }) => {
    const result = normaliseIsbnInWikitext(page.content);
    if (result.changed) {
        return {
            title,
            text: result.code,
            baserevid: page.revid,
            summary: buildSummary(result.templateNormalised, result.booksourceUpdated),
        };
    }
    return undefined;
};

const saveEdit = async (edit: NonNullable<ReturnType<typeof prepareEdit>>) => {
    const { data } = await bot.edit({ ...edit, nocreate: true });
    if (data.edit?.result !== 'Success') {
        const errors = WikiSaikouError.extractMediaWikiApiErrors(data);
        throw errors.length > 0
            ? new MediaWikiApiError(errors)
            : new Error(`Edit failed: ${edit.title}`);
    }
    logger.success(`Normalized ISBNs on ${edit.title} (${edit.summary}).`);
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
                logger.info(`Window ${rcend} ~ ${rcstart}: no recent changes.`);
                await updateTimeData(taskName, rcstart);
                return;
            }

            const pageContent = await bot.batchQuery(titles, 500);
            const edits = titles.flatMap(title => {
                const page = pageContent[title];
                if (!page) {
                    logger.warn(`Skipped missing page: ${title}.`);
                    return [];
                }
                const edit = prepareEdit(title, page);
                return edit ? [edit] : [];
            });

            logger.info(
                `Window ${rcend} ~ ${rcstart}: queried ${pluralize(titles.length, 'page')}, found ${pluralize(edits.length, 'page')} to edit.`,
            );

            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            const failures: unknown[] = [];
            await Promise.all(
                edits.map(async edit => {
                    const { title } = edit;
                    try {
                        try {
                            await limiter.run(() => saveEdit(edit));
                        } catch (error) {
                            if (!MediaWikiApiError.is(error) || error.code !== 'editconflict') {
                                throw error;
                            }
                            const current = (await bot.batchQuery([title]))[title];
                            if (!current) {
                                throw error;
                            }
                            const retry = prepareEdit(title, current);
                            if (retry) {
                                await limiter.run(() => saveEdit(retry));
                            }
                        }
                    } catch (error) {
                        logger.error(`Failed to update ${title}:`, error);
                        failures.push(error);
                    }
                }),
            );
            if (failures.length > 0) {
                throw new AggregateError(
                    failures,
                    `Failed ${pluralize(failures.length, 'ISBN edit')}.`,
                );
            }
            await updateTimeData(taskName, rcstart);
        },
        true,
    );
})();
