import pRetry from 'p-retry';
import { MediaWikiApiError, WikiSaikouError } from 'wiki-saikou';
import { createTarget } from '#api';
import { createRateLimiter, dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';
import { getTimeData, updateTimeData } from '#state';
import { normaliseIsbnInWikitext } from '#wikitext';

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

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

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

    await run(
        loginTarget,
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

            const pageContent = await bot.query.batchPages(titles, 500);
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
            const settled = await Promise.allSettled(
                edits.map(async edit => {
                    const { title } = edit;
                    try {
                        await pRetry(
                            async attemptNumber => {
                                if (attemptNumber === 1) {
                                    await limiter.run(() => saveEdit(edit));
                                    return;
                                }
                                const current = (await bot.query.batchPages([title]))[title];
                                if (!current) {
                                    throw new Error(
                                        `Page disappeared during conflict retry: ${title}`,
                                    );
                                }
                                const retryEdit = prepareEdit(title, current);
                                if (retryEdit) {
                                    await limiter.run(() => saveEdit(retryEdit));
                                }
                            },
                            {
                                retries: 1,
                                minTimeout: 0,
                                shouldRetry: ({ error }) =>
                                    MediaWikiApiError.is(error) && error.code === 'editconflict',
                            },
                        );
                    } catch (error) {
                        logger.error(`Failed to update ${title}:`, error);
                        throw error;
                    }
                }),
            );
            const failures = settled
                .filter((item): item is PromiseRejectedResult => item.status === 'rejected')
                .map(item => item.reason);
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
};
if (import.meta.main) {
    await main();
}
