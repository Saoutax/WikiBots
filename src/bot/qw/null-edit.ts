import { createRateLimiter, logger, pluralize, requireEnv } from '#infra';
import { run } from '#runner';

await run('qw', async ({ bot }) => {
    const category = requireEnv('CATEGORY').trim();
    const pages = await bot.query.categoryMembers(`Category:${category}`, false, [
        'page',
        'file',
        'subcat',
    ]);
    logger.info(`Found ${pluralize(pages.length, 'page')} to null-edit in Category:${category}.`);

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
