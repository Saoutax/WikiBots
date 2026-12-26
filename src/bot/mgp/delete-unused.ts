import { difference } from 'es-toolkit';
import type { ApiDeleteResponse } from 'types-mediawiki-response';
import { z } from 'zod';
import { createRateLimiter, logger, pluralize } from '#infra';
import { run } from '#runner';

await run(['zh', 'cm'], async ({ zh, cm }) => {
    const configSchema = z.object({
        categories: z.array(z.string()),
    });

    const { categories } = await zh.bot.page.getJson(
        'User:SaoMikoto/Bot/config/deleteUnused.json',
        configSchema,
    );

    const files = await cm.bot.query.categoryMembers(categories, true, ['file']),
        unlink = await cm.bot.query.categoryMembers('Category:非链入使用的文件', false, ['file']);

    const usage = await cm.bot.query.checkGlobalUsage(files),
        unused = Object.keys(usage).filter(file => !usage[file]),
        needDel = difference(unused, unlink),
        limiter = createRateLimiter();
    logger.info(
        `Scanned ${pluralize(files.length, 'file')}, excluded ${pluralize(unlink.length, 'non-link-used file')}, found ${pluralize(needDel.length, 'unused file')} to delete.`,
    );

    await limiter.map(needDel, async title => {
        await cm.api.postWithToken<ApiDeleteResponse>('csrf', {
            action: 'delete',
            title,
            reason: '无使用或不再使用的文件',
            tags: 'Bot',
            bot: true,
        });
        logger.success(`Deleted unused file: ${title}.`);
    });

    if (needDel.length > 0) {
        logger.success(`Completed: deleted ${pluralize(needDel.length, 'unused file')}.`);
    } else {
        logger.info('No unused files need to be deleted.');
    }
});
