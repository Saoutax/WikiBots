import { MediaWikiApiError } from 'wiki-saikou';
import Parser from 'wikiparser-node';
import { createTidier } from 'wikitidy';
import { createTarget } from '#api';
import { createRateLimiter, dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';
import { getTimeData, updateTimeData } from '#state';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const getRecentPages = async (
        rcstart: string,
        rcend: string | undefined,
    ): Promise<string[]> => {
        const titles = new Set<string>();

        await collectRecentChanges<{ title: string }>(
            api,
            {
                action: 'query',
                rcprop: 'title',
                rctype: 'edit|new',
                rcnamespace: 0,
                rctoponly: true,
                rcstart,
                rcend,
                rclimit: 'max',
            },
            list => {
                for (const { title } of list) {
                    titles.add(title);
                }
            },
        );

        return [...titles];
    };

    const tidier = createTidier({
        parserConfig: Parser.getConfig(),
        categories: {
            style: 'off',
            lint: 'on',
            hygiene: 'off',
        },
        allowUnsafe: true,
        rules: {
            'lint/blank-alt': 'on',
            'lint/closing-void-tag': 'on',
            'lint/inline-table-pipe': 'on',
            'lint/invalid-conversion-flag': 'on',
            'lint/invalid-image-parameter': 'on',
            'lint/invalid-self-closing-tag': 'on',
            'lint/misplaced-self-closing-tag': 'on',
            'lint/unbalanced-heading-quote': 'on',
            'lint/unescaped-query-equal': 'on',
            'lint/wikilink-in-extlink': 'on',
            'hygiene/redundant-link-pipe': 'on',
        },
    });

    await run(
        loginTarget,
        async () => {
            const scanCutoff = dayjs().tz().toISOString(),
                rcend = await getTimeData('lintFixQW');

            const titles = await getRecentPages(scanCutoff, rcend);
            if (titles.length === 0) {
                logger.info(`Window ${rcend ?? 'initial'} ~ ${scanCutoff}: no recent changes.`);
                await updateTimeData('lintFixQW', scanCutoff);
                return;
            }

            const pageContent = await bot.query.batchPages(titles, 500);
            const edits: Array<{
                title: string;
                text: string;
                revid: number;
                appliedRules: readonly string[];
            }> = [];

            for (const title of titles) {
                const page = pageContent[title];
                if (!page) {
                    logger.warn(`Skipped missing page: ${title}.`);
                    continue;
                }

                const result = tidier.tidy(page.content);
                if (result.warnings.length > 0) {
                    logger.warn(`Tidier warnings for ${title}:`, result.warnings);
                }
                if (result.changed && result.code !== page.content) {
                    edits.push({
                        title,
                        text: result.code,
                        revid: page.revid,
                        appliedRules: result.appliedRules,
                    });
                }
            }

            logger.info(
                `Window ${rcend ?? 'initial'} ~ ${scanCutoff}: queried ${pluralize(titles.length, 'page')}, found ${pluralize(edits.length, 'page')} to edit.`,
            );

            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            await limiter.map(edits, async ({ title, text, revid, appliedRules }) => {
                try {
                    await bot.edit({
                        title,
                        text,
                        baserevid: revid,
                        summary: `[Bot] 自动修复：${appliedRules.join(', ')}`,
                    });
                } catch (error) {
                    if (!MediaWikiApiError.is(error) || error.code !== 'protectedpage') {
                        throw error;
                    }

                    logger.warn(`Skipped protected page: ${title} (protectedpage).`);
                    return;
                }
                logger.success(`Applied lint fixes on ${title} [${appliedRules.join(', ')}].`);
            });

            // 仅推进至本轮查询上界，不跳过任务运行期间出现的新编辑。
            await updateTimeData('lintFixQW', scanCutoff);
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
