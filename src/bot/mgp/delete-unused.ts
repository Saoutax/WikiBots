import { difference } from 'es-toolkit';
import type { ApiDeleteResponse } from 'types-mediawiki-response';
import { z } from 'zod';
import { createApi } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

loadEnvironment();
const cmapi = createApi('cm');
const zhapi = createApi('zh');

const configSchema = z.object({
    categories: z.array(z.string()),
});

(async () => {
    await run(
        [
            { api: zhapi, site: 'zh' },
            { api: cmapi, site: 'cm' },
        ],
        async () => {
            const zhbot = new BotInstance(zhapi),
                cmbot = new BotInstance(cmapi);

            const { categories } = await zhbot.getJson(
                'User:SaoMikoto/Bot/config/deleteUnused.json',
                configSchema,
            );

            const files = await cmbot.queryCategory(categories, true, ['file']),
                unlink = await cmbot.queryCategory('Category:非链入使用的文件', false, ['file']);

            const usage = await cmbot.checkGlobalUsage(files),
                unused = Object.keys(usage).filter(file => !usage[file]),
                needDel = difference(unused, unlink),
                limiter = createRateLimiter();
            logger.info(
                `Scanned ${pluralize(files.length, 'file')}, excluded ${pluralize(unlink.length, 'non-link-used file')}, found ${pluralize(needDel.length, 'unused file')} to delete.`,
            );

            await limiter.map(needDel, async title => {
                await cmapi.postWithToken<ApiDeleteResponse>('csrf', {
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
        },
    );
})();
