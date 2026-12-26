import pMap from 'p-map';
import Parser from 'wikiparser-node';
import { createApi } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

loadEnvironment();
const api = createApi('zh');

const bot = new BotInstance(api);

const format = (num: number): string => {
    if (num < 500) {
        return `${num}`;
    } else if (num < 1000) {
        return '500+';
    }
    return `${Math.floor(num / 1000) * 1000}+`;
};

const getNewCount = async (templates: string[]): Promise<Map<string, string>> =>
    new Map(
        await pMap(
            templates,
            async title => [title, format((await bot.getEmbedded(title)).length)] as const,
            { concurrency: 5 },
        ),
    );

(async () => {
    await run({ api, site: 'zh' }, async () => {
        const riskDocs = (await bot.getEmbedded('Template:High-risk', [10]))
                .filter(item => item !== 'Template:High-risk' && item !== 'Template:High-risk/doc')
                .filter(item => item.includes('/doc')),
            risk = riskDocs.map(item => item.replace('/doc', ''));

        const newCount = await getNewCount(risk);
        const pageContent = await bot.batchQuery(riskDocs);
        logger.start(
            `Checking ${pluralize(riskDocs.length, 'high-risk template documentation page')}...`,
        );
        const limiter = createRateLimiter();
        let updated = 0,
            skipped = 0;

        await limiter.map(Object.entries(pageContent), async ([title, { content, revid }]) => {
            const root = Parser.parse(content),
                highRiskTemplate = root.querySelector<Parser.TranscludeToken>(
                    'template[name="Template:High-risk"]',
                ),
                count = highRiskTemplate?.getValue(1),
                newNum = newCount.get(title.replace(/\/doc$/u, ''));
            if (count !== newNum && newNum) {
                highRiskTemplate?.setValue('1', newNum);
                await bot.edit({
                    title,
                    text: root.toString(),
                    baserevid: revid,
                    summary: '更新模板链入数据',
                    tags: 'Bot',
                });
                updated++;
                logger.success(
                    `Updated transclusion count on ${title}: ${count ?? '(unset)'} -> ${newNum}.`,
                );
            } else {
                skipped++;
                logger.info(`Skipped ${title}: transclusion count unchanged.`);
            }
        });
        logger.success(`Completed: ${updated} updated, ${skipped} skipped.`);
    });
})();
