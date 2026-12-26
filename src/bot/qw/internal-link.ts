import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { findTemplatesByTitle } from '#wikitext';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
        let eicontinue: string | number | undefined;
        let totalEdited = 0;
        do {
            const { data } = await api.post<ApiQueryResponseWithResult>({
                action: 'query',
                list: 'embeddedin',
                eititle: 'Template:Internal_link_helper/en',
                einamespace: '0',
                eilimit: '500',
                eicontinue,
            });

            eicontinue = data?.continue?.eicontinue;

            const group = (data?.query?.embeddedin ?? []).map(page => page.title),
                pageContent = await bot.query.batchPages(group, 500);

            const edits: Array<{ title: string; text: string; revid: number }> = [];
            for (const [title, { content, revid }] of Object.entries(pageContent)) {
                const root = Parser.parse(content),
                    templates = findTemplatesByTitle(
                        root,
                        ...qwTemplates['Internal link helper/en'],
                    );

                for (const template of templates) {
                    const target = template.getValue(1),
                        display = template.getValue(3);
                    template.replaceWith(`[[${target}${display ? `|${display}` : ''}]]`);
                }

                const text = root.toString();
                if (text !== content) {
                    edits.push({ title, text, revid });
                }
            }
            logger.info(
                `Batch summary: queried ${pluralize(group.length, 'page')}, ${pluralize(edits.length, 'page')} to edit.`,
            );

            await limiter.map(edits, async ({ title, text, revid }) => {
                await bot.edit({
                    title,
                    text,
                    baserevid: revid,
                    summary: '[Bot] 移除已弃用模板',
                });
                totalEdited++;
                logger.success(`Updated internal links on ${title}.`);
            });

            if (eicontinue) {
                logger.info('Proceeding to next batch...');
            }
        } while (eicontinue);
        logger.success(`Completed: edited ${pluralize(totalEdited, 'page')}.`);
    });
};
if (import.meta.main) {
    await main();
}
