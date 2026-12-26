import { union } from 'es-toolkit';
import { z } from 'zod';
import { createRateLimiter, logger, pluralize } from '#infra';
import { run } from '#runner';

await run('vjp', async ({ bot }) => {
    const configSchema = z.object({
        categories: z.array(z.string()),
        pages: z.array(z.string()),
    });

    const { categories, pages } = await bot.page.getJson(
        'User:SaoMikoto/Bot/config/nullEdit.json',
        configSchema,
    );

    const needEdit = union(
        await bot.query.categoryMembers(categories, false, ['page', 'file', 'subcat']),
        pages,
    );
    logger.info(`Found ${pluralize(needEdit.length, 'page')} to null-edit.`);

    await createRateLimiter().map(needEdit, async title => {
        await bot.edit({
            title,
            appendtext: '',
            summary: '批量空编辑',
            tags: 'Bot',
            nocreate: true,
        });
        logger.success(`Null-edited page: ${title}.`);
    });
    if (needEdit.length > 0) {
        logger.success(`Completed: null-edited ${pluralize(needEdit.length, 'page')}.`);
    }
});
