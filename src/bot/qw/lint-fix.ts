import { createTidier } from 'wikitidy';
import { qwapi as api } from '@/api';
import { createRateLimiter, dayjs, getTimeData, updateTimeData } from '@/infra';
import { BotInstance, collectRecentChanges } from '@/lib';
import { run } from '@/runner';

const bot = new BotInstance(api);

const getRecentPages = async (rcstart: string, rcend: string | undefined): Promise<string[]> => {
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
    categories: {
        style: 'off',
        lint: 'on',
        hygiene: 'off',
    },
    allowUnsafe: true,
    rules: {
        'lint/blank-alt': 'on',
        'lint/inline-table-pipe': 'on',
        'lint/invalid-conversion-flag': 'on',
        'lint/invalid-image-parameter': 'on',
        'lint/misplaced-self-closing-tag': 'on',
        'lint/unbalanced-heading-quote': 'on',
        'lint/unescaped-query-equal': 'on',
        'lint/wikilink-in-extlink': 'on',
        'hygiene/redundant-link-pipe': 'on',
    },
});

(async () => {
    await run(
        { api, site: 'qw' },
        async () => {
            const now = dayjs().tz(),
                rcstart = now.toISOString(),
                rcend = await getTimeData('lintFixQW');

            const titles = await getRecentPages(rcstart, rcend);
            if (titles.length === 0) {
                console.log(`Window ${rcend ?? 'initial'} ~ ${rcstart}: no recent changes.`);
                await updateTimeData('lintFixQW', rcstart);
                return;
            }

            const pageContent = await bot.batchQuery(titles, 500);
            const edits: Array<{
                title: string;
                text: string;
                revid: number;
                appliedRules: readonly string[];
            }> = [];

            for (const title of titles) {
                const page = pageContent[title];
                if (!page) {
                    console.warn(`Missing page: ${title}`);
                    continue;
                }

                const result = tidier.tidy(page.content);
                if (result.warnings.length > 0) {
                    console.warn(`Warnings for ${title}:`, result.warnings);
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

            console.log(
                `Window ${rcend ?? 'initial'} ~ ${rcstart}: queried ${titles.length} page(s), ${edits.length} page(s) to edit.`,
            );

            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            await limiter.map(edits, async ({ title, text, revid, appliedRules }) => {
                await bot.edit({
                    title,
                    text,
                    baserevid: revid,
                    summary: `[Bot] 自动修复：${appliedRules.join(', ')}`,
                });
                console.log(`Done: ${title} [${appliedRules.join(', ')}]`);
            });

            await updateTimeData('lintFixQW', rcstart);
        },
        true,
    );
})();
