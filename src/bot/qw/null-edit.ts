import { createApi } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

loadEnvironment();
const api = createApi('qw');

const bot = new BotInstance(api);

(async () => {
    await run({ api, site: 'qw' }, async () => {
        const pages = await bot.queryCategory(`Category:${process.env.CATEGORY}`, false, [
            'page',
            'file',
            'subcat',
        ]);
        logger.info(
            `Found ${pluralize(pages.length, 'page')} to null-edit in Category:${process.env.CATEGORY}.`,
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
})();
