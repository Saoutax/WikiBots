import { qwapi as api } from '@/api';
import { delay, logger, pluralize } from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';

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

        for (const title of pages) {
            await bot.edit({
                title,
                appendtext: '',
                summary: '[Bot] 零编辑',
            });
            logger.success(`Null-edited page: ${title}.`);
            await delay();
        }
        logger.success(`Completed: null-edited ${pluralize(pages.length, 'page')}.`);
    });
})();
