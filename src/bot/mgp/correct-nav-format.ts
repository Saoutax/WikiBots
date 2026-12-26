import { union } from 'es-toolkit';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, type PageContent } from '#lib';
import { run } from '#runner';
import { normalizeTemplateName } from '#wikitext';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('zh');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    interface EditTask {
        title: string;
        text: string;
        revid: number;
    }

    type AstChild = ReturnType<typeof Parser.parse>['childNodes'][number];

    const isNavboxCall = (node: AstChild): boolean => {
        if (node.type === 'template') {
            return normalizeTemplateName((node as Parser.TranscludeToken).name).startsWith(
                'navbox',
            );
        }
        if (node.type === 'magic-word') {
            return /^\{\{\s*#invoke:Nav\|box/iu.test(String(node));
        }
        return false;
    };

    const fixNavWikitext = (content: string): string => {
        const root = Parser.parse(content);

        for (const noinclude of root.querySelectorAll<Parser.NoincludeToken>('noinclude')) {
            if (!/^<\/noinclude/iu.test(noinclude.toString())) {
                continue;
            }
            const gap = noinclude.nextSibling;
            if (gap?.type !== 'text' || !/^\s*\n\s*$/u.test(gap.data)) {
                continue;
            }
            const next = gap.nextSibling;
            if (next && next.type !== 'text' && isNavboxCall(next)) {
                gap.remove();
            }
        }

        for (const link of root.querySelectorAll<Parser.LinkToken>('link')) {
            const next = link.nextSibling;
            if (next?.type === 'text' && next.data.startsWith('•')) {
                next.replaceData(` ${next.data}`);
            }
            const prev = link.previousSibling;
            if (prev?.type === 'text' && prev.data.endsWith('•')) {
                prev.replaceData(`${prev.data} `);
            }
        }

        return root.toString();
    };

    const collectFixes = (obj: Record<string, PageContent>): EditTask[] => {
        const tasks: EditTask[] = [];
        for (const [title, { content, revid }] of Object.entries(obj)) {
            const text = fixNavWikitext(content);

            if (text !== content) {
                tasks.push({ title, text, revid });
            }
        }
        return tasks;
    };

    await run(loginTarget, async () => {
        const navTemplates = await bot.query.getEmbedded('Template:Navbox', [10]),
            navModules = await bot.query.getLinked('Module:Nav', [10]),
            allTemplates = union(navTemplates, Object.values(navModules)[0] ?? []);
        logger.info(`Found ${pluralize(allTemplates.length, 'transcluding template')}.`);

        const tasks = collectFixes(await bot.query.batchPages(allTemplates));
        logger.info(`Found ${pluralize(tasks.length, 'template')} requiring formatting fixes.`);

        const limiter = createRateLimiter();
        await limiter.map(tasks, async ({ title, text, revid }) => {
            await bot.edit({
                title,
                text,
                baserevid: revid,
                summary: '自动修复格式排版',
                tags: 'Bot',
            });
            logger.success(`Fixed navbox formatting in ${title}.`);
        });
        if (tasks.length > 0) {
            logger.success(`Completed: fixed ${pluralize(tasks.length, 'template')}.`);
        } else {
            logger.info('No templates need formatting fixes.');
        }
    });
};
if (import.meta.main) {
    await main();
}
