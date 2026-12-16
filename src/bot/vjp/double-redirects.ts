import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { vjpapi as api } from '@/api';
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
        console.log(`Found ${results.length} double redirect(s).`);

        // 特殊页面可能使用旧缓存；先锁定源版本，再由 API 解析当前链及本地化标题。
        for (const { title } of results) {
            if (!title) {
                continue;
            }
            const source = (await bot.batchQuery([title]))[title];
            if (!source?.revid) {
                continue;
            }
            const link = /^(\s*#(?:redirect|重定向|重新導向|重新导向)\s*:?\s*\[\[)[^\]\n|]+(\]\])/i;
            if (!link.test(source.content)) {
                continue;
            }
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
                !second?.to ||
                !target?.pageid ||
                target.redirect ||
                target.title !== second.to ||
                target.title === title
            ) {
                continue;
            }

            const fragment = first.tofragment ?? second.tofragment;
            const destination = target.title + (fragment ? `#${fragment}` : '');
            if (/[[\]{}|<>\r\n]/.test(destination)) {
                continue;
            }
            let text = source.content.replace(
                link,
                (_, start: string, end: string) => `${start}:${destination}${end}`,
            );
            if (target.ns === 14) {
                const category = target.title.slice(target.title.indexOf(':') + 1);
                const template = `{{分类重定向|${category.includes('=') ? '1=' : ''}${category}}}`;
                const existing = /\{\{\s*分类重定向\s*\|[^{}]*\}\}/;
                if (existing.test(text)) {
                    text = text.replace(existing, () => template);
                } else {
                    text += `\n${template}`;
                }
            }
            const { data } = await bot.edit({
                title,
                text,
                baserevid: source.revid,
                nocreate: true,
                tags: 'Bot',
                summary: '修复双重重定向',
            });
            if (data.edit?.result !== 'Success') {
                throw new Error(`Failed to edit ${title}`);
            }
            console.log(`Done: ${title} → ${destination}`);
        }
    });
})();
