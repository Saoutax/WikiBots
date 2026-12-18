import type { ApiQueryResponseWithResult, InfoPage, QueryPage } from 'types-mediawiki-response';
import { createRateLimiter, logger, pluralize } from '@/infra';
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
        logger.start(`Checking ${pluralize(Object.keys(pageMap).length, 'sandbox page')}...`);
        await limiter.map(pages, async ({ title, revisions, touched }) => {
            const rev = revisions?.[0];
            if (!title || !rev) {
                skipped++;
                logger.warn(`Skipped ${title ?? '(unknown)'}: missing revision info.`);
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
                logger.success(
                    `Cleaned sandbox ${title} (last edited ${minutes.toFixed(1)} min ago).`,
                );
            } else {
                skipped++;
                logger.info(`Skipped sandbox ${title}: edited ${minutes.toFixed(1)} min ago.`);
            }
        });
        logger.success(`Sandbox cleanup finished: ${cleaned} cleaned, ${skipped} skipped.`);
    };
}

export { CleanSandbox };
