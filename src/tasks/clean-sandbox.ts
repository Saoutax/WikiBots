import type { ApiQueryResponseWithResult, InfoPage, QueryPage } from 'types-mediawiki-response';
import { createRateLimiter } from '@/infra';
import { BaseApi, BotInstance } from '@/lib';

interface PageMap {
    [title: string]: {
        content: string;
        summary: string;
    };
}

class CleanSandbox extends BaseApi {
    readonly #bot = new BotInstance(this.api);

    main = async (pageMap: PageMap): Promise<void> => {
        const {
            data: {
                query: { pages = [] },
            },
        } = await this.api.post<
            ApiQueryResponseWithResult & {
                query: { pages?: Array<QueryPage<'revisions'> & InfoPage> };
            }
        >({
            prop: 'revisions|info',
            titles: Object.keys(pageMap),
            rvprop: 'timestamp|ids',
            inprop: 'touched',
        });
        const limiter = createRateLimiter();
        let cleaned = 0,
            skipped = 0;
        console.log(`Checking ${Object.keys(pageMap).length} sandbox page(s)...`);
        await limiter.map(pages, async ({ title, revisions, touched }) => {
            const rev = revisions?.[0];
            if (!title || !rev) {
                skipped++;
                console.log(`Skip ${title ?? '(unknown)'}: missing revision info.`);
                return;
            }
            const lastTouched = touched && touched.length > 0 ? touched : (rev.timestamp ?? 0);
            const minutes = (Date.now() - new Date(lastTouched).getTime()) / 60000;
            if (minutes > 180) {
                await this.#bot.edit({
                    title,
                    text: pageMap[title]!.content,
                    ...(rev.revid !== undefined ? { baserevid: rev.revid } : {}),
                    summary: pageMap[title]!.summary,
                    tags: 'Bot',
                });
                cleaned++;
                console.log(`Cleaned: ${title} (last edited ${minutes.toFixed(1)} min ago).`);
            } else {
                skipped++;
                console.log(`${title} 在 ${minutes.toFixed(1)} 分钟前存在编辑，跳过。`);
            }
        });
        console.log(`Sandbox cleanup finished: ${cleaned} cleaned, ${skipped} skipped.`);
    };
}

export { CleanSandbox };
