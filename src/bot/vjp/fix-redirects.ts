import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, splitAndJoin } from '#lib';
import { run } from '#runner';
import { variantConverter } from '#wikitext';

/**
 * 规范化为解析器中 `CategoryToken.name` 的形式（空格写作下划线、首字母大写等）
 * @param title - 分类标题
 * @returns 规范化后的完整标题
 */
const normalize = (title: string) => Parser.normalizeTitle(title).title;

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(
        loginTarget,
        async () => {
            const original = await bot.query.categoryMembers(
                'Category:尚未清空的已重定向分类',
                false,
                ['subcat'],
            );
            logger.info(
                `Found ${pluralize(original.length, 'non-empty redirected category', 'non-empty redirected categories')}.`,
            );
            const limiter = createRateLimiter();

            for (const titles of splitAndJoin(original)) {
                const {
                    data: {
                        query: { redirects = [] },
                    },
                } = await api.post<ApiQueryResponseWithResult>({
                    action: 'query',
                    titles,
                    redirects: true,
                });

                for (const { from, to } of redirects) {
                    if (!from || !to) {
                        continue;
                    }
                    const pages = await bot.query.categoryMembers(from, false, [
                            'file',
                            'page',
                            'subcat',
                        ]),
                        pageContent = await bot.query.batchPages(pages),
                        names = new Set(variantConverter(from).map(normalize)),
                        edits: Array<{ title: string; text: string; revid: number }> = [];

                    logger.info(
                        `Category redirect [[${from}]] -> [[${to}]]: ${pluralize(pages.length, 'page')}.`,
                    );

                    for (const [title, { content, revid }] of Object.entries(pageContent)) {
                        const root = Parser.parse(content),
                            targets = root
                                .querySelectorAll<Parser.CategoryToken>('category')
                                .filter(oldCat => names.has(oldCat.name));
                        targets.forEach(oldCat => oldCat.setTarget(to));
                        const text = root.toString();
                        if (content !== text) {
                            edits.push({ title, text, revid });
                        }
                    }

                    if (pages.length > 0 && edits.length === 0) {
                        logger.warn(
                            `No direct category links found to fix for [[${from}]] (likely transcluded via a template).`,
                        );
                    }

                    await limiter.map(edits, async ({ title, text, revid }) => {
                        await bot.edit({
                            title,
                            text,
                            baserevid: revid,
                            summary: `修复分类重定向：[[${from}]] → [[${to}]]`,
                            tags: 'Bot',
                        });
                        logger.success(`Updated category redirect on ${title}: ${from} -> ${to}.`);
                    });
                }
            }
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
