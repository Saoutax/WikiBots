import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { findTemplates } from '#wikitext';

const updateCategory = (root: ReturnType<typeof Parser.parse>, category: string) => {
    const template = findTemplates(root, '分类重定向').find(node => node.parentNode === root);
    if (!template) {
        root.append(`\n{{分类重定向|${category.includes('=') ? '1=' : ''}${category}}}`);
        return;
    }
    const arg = template.getArg('1');
    if (arg?.anon && category.includes('=')) {
        arg.anon = false;
    }
    template.setValue('1', category);
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    // 特殊页面可能有缓存，只接受当前恰好两跳且最终页面存在的站内重定向。
    const resolveTarget = async (title: string) => {
        const {
            data: {
                query: { redirects = [], pages = [] },
            },
        } = await api.post<ApiQueryResponseWithResult>({
            action: 'query',
            titles: title,
            redirects: true,
            prop: 'info',
            formatversion: 2,
        });
        const first = redirects.find(r => r.from === title);
        const second = redirects.find(r => r.from === first?.to);
        const target = pages[0];
        if (
            redirects.length !== 2 ||
            !first?.to ||
            first.to === title ||
            !second?.to ||
            second.to === first.to ||
            first.tointerwiki ||
            second.tointerwiki ||
            !target?.pageid ||
            target.redirect ||
            target.title !== second.to ||
            target.title === title
        ) {
            return undefined;
        }
        const fragment = first.tofragment ?? second.tofragment;
        const destination = target.title + (fragment ? `#${fragment}` : '');
        // setTarget 直接写入文本，不能让章节名引入额外的 Wikitext 语法。
        if (/[[\]{}|<>\r\n]/u.test(destination)) {
            return undefined;
        }
        const category =
            target.ns === 14 ? target.title.slice(target.title.indexOf(':') + 1) : undefined;
        return { destination, category };
    };

    await run(loginTarget, async () => {
        const {
            data: {
                query: {
                    querypage: { results },
                },
            },
        } = await api.post<{ query: { querypage: { results: Array<{ title: string }> } } }>({
            action: 'query',
            list: 'querypage',
            qppage: 'DoubleRedirects',
            qplimit: 'max',
        });
        logger.info(`Found ${pluralize(results.length, 'double redirect')}.`);

        const sources = await bot.query.batchPages(
            results.map(({ title }) => title).filter(Boolean),
        );
        const limiter = createRateLimiter();
        for (const [title, { content, revid }] of Object.entries(sources)) {
            const root = Parser.parse(content);
            const link = root.querySelector('redirect-target');
            if (!link || !revid || root.toString() !== content) {
                continue;
            }
            const resolved = await limiter.run(() => resolveTarget(title));
            if (!resolved) {
                continue;
            }
            const { destination, category } = resolved;
            link.setTarget(`:${destination}`);
            if (category) {
                updateCategory(root, category);
            }
            await limiter.run(() =>
                bot.edit({
                    title,
                    text: root.toString(),
                    baserevid: revid,
                    nocreate: true,
                    tags: 'Bot',
                    summary: '修复双重重定向',
                }),
            );
            logger.success(`Fixed double redirect: ${title} -> ${destination}.`);
        }
    });
};
if (import.meta.main) {
    await main();
}
