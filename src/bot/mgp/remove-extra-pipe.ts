import { createTidier } from 'wikitidy';
import { createTarget } from '#api';
import { createRateLimiter, dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';
import { getTimeData, updateTimeData } from '#state';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('zh');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const tidier = createTidier({
        categories: {
            style: 'off',
            lint: 'off',
            hygiene: 'off',
        },
        rules: {
            'hygiene/redundant-link-pipe': 'on',
        },
    });

    const getPages = async (rcstart: string, rcend: string | undefined): Promise<string[]> => {
        const titles = new Set<string>();

        await collectRecentChanges<{ title: string }>(
            api,
            {
                rcstart,
                rcend,
                rcnamespace: '0|10', // (main), Template
                rclimit: 'max',
            },
            list => {
                for (const page of list) {
                    titles.add(page.title);
                }
            },
        );

        return [...titles];
    };

    await run(loginTarget, async () => {
        const now = dayjs.tz(),
            rcstart = now.toISOString(),
            rcend = await getTimeData('removeExtraPipe');

        const pages = await getPages(rcstart, rcend),
            pageContent = await bot.query.batchPages(pages);

        const edits: Array<{ title: string; text: string; revid: number }> = [];
        for (const [title, { content, revid }] of Object.entries(pageContent)) {
            const result = tidier.tidy(content);
            if (result.warnings.length > 0) {
                logger.warn(`Tidier warnings for ${title}:`, result.warnings);
            }
            if (result.changed && result.code !== content) {
                edits.push({ title, text: result.code, revid });
            }
        }
        logger.info(
            `Window ${rcend ?? 'initial'} ~ ${rcstart}: scanned ${pluralize(pages.length, 'page')}, found ${pluralize(edits.length, 'page')} to fix.`,
        );

        const limiter = createRateLimiter();
        await limiter.map(edits, async ({ title, text, revid }) => {
            await bot.edit({
                title,
                text,
                baserevid: revid,
                summary: '移除多余管道符',
                tags: 'Bot',
            });
            logger.success(`Removed extra pipes on ${title}.`);
        });
        if (edits.length > 0) {
            logger.success(`Completed: fixed ${pluralize(edits.length, 'page')}.`);
        } else {
            logger.info('No pages need extra pipe fixes.');
        }

        await updateTimeData('removeExtraPipe', rcstart);
    });
};
if (import.meta.main) {
    await main();
}
