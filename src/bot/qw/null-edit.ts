import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize, requireEnv } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const category = requireEnv('CATEGORY').trim();
        const pages = await bot.query.categoryMembers(`Category:${category}`, false, [
            'page',
            'file',
            'subcat',
        ]);
        logger.info(
            `Found ${pluralize(pages.length, 'page')} to null-edit in Category:${category}.`,
        );

        const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
        for (const title of pages) {
            await limiter.run(() =>
                bot.edit({
                    title,
                    appendtext: '',
                    summary: '[Bot] 零编辑',
                }),
            );
            logger.success(`Null-edited page: ${title}.`);
        }
        logger.success(`Completed: null-edited ${pluralize(pages.length, 'page')}.`);
    });
};
if (import.meta.main) {
    await main();
}
