import { union } from 'es-toolkit';
import { z } from 'zod';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const configSchema = z.object({
        categories: z.array(z.string()),
        pages: z.array(z.string()),
    });

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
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
};
if (import.meta.main) {
    await main();
}
