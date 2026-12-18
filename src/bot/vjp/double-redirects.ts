import { vjpapi as api } from '@/api';
import { logger, pluralize } from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';

const bot = new BotInstance(api);

(async () => {
    await run({ api, site: 'vjp' }, async () => {
        const {
            data: {
                query: {
                    querypage: { results },
                },
            },
        } = await api.post({
            action: 'query',
            list: 'querypage',
            qppage: 'DoubleRedirects',
            qplimit: 'max',
        });
        logger.info(`Found ${pluralize(results.length, 'double redirect')}.`);

        for (const {
            title,
            databaseResult: { c_namespace, c_title },
        } of results) {
            const text = `#REDIRECT [[:${c_title}]]${Number(c_namespace) === 14 ? `\n{{分类重定向|${c_title}}}` : ''}`;
            await bot.edit({
                title,
                text,
                tags: 'Bot',
                summary: '修复双重重定向',
            });
            logger.success(`Fixed double redirect: ${title} -> ${c_title}.`);
        }
    });
})();
