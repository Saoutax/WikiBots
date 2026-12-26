import Parser from 'wikiparser-node';
import { z } from 'zod';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('zh');
    const { api } = loginTarget;

    const configSchema = z.object({
        from: z.string(),
        to: z.string(),
        excludepages: z.array(z.string()),
        excludecategory: z.array(z.string()),
        extendsummary: z.string(),
    });

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const { from, to, excludepages, excludecategory, extendsummary } = await bot.page.getJson(
            'User:SaoMikoto/Bot/config/linkModifier.json',
            configSchema,
        );

        const exclude = new Set([
            ...(await bot.query.categoryMembers(excludecategory, false, ['page'])),
            ...excludepages,
        ]);

        const [linkPages] = Object.values(await bot.query.getLinked(from, [0, 10])),
            modify = linkPages!.filter(item => !exclude.has(item)),
            pageContent = await bot.query.batchPages(modify);
        logger.info(
            `Replacing links [[${from}]] -> [[${to}]]: ${pluralize(linkPages?.length ?? 0, 'linked page')}, ${modify.length} remaining after exclusions.`,
        );

        const edits: Array<{ title: string; text: string; revid: number }> = [];
        for (const [title, { content, revid }] of Object.entries(pageContent)) {
            const parsed = Parser.parse(content),
                links = parsed.querySelectorAll<Parser.LinkToken>(`link[name="${from}"]`);
            for (const link of links) {
                const show = link.innerText === from;
                const fragment = link.fragment;
                link.setTarget(to);
                if (fragment !== undefined) {
                    link.fragment = fragment;
                }
                if (show) {
                    link.innerText = from;
                }
            }
            const text = parsed.toString();
            if (text !== content) {
                edits.push({ title, text, revid });
            }
        }

        logger.info(`Found ${pluralize(edits.length, 'page')} requiring link updates.`);

        const summary = `替换链接：[[${from}]] → [[${to}]]${extendsummary ? `：${extendsummary}` : ''}`;
        const limiter = createRateLimiter();
        await limiter.map(edits, async ({ title, text, revid }) => {
            await bot.edit({ title, text, baserevid: revid, summary, tags: 'Bot' });
            logger.success(`Updated links on ${title}.`);
        });
    });
};
if (import.meta.main) {
    await main();
}
