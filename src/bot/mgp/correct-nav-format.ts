import { zhapi as api } from '@/api';
import { createRateLimiter, logger, pluralize } from '@/infra';
import { BotInstance, type PageContent } from '@/lib';
import { run } from '@/runner';

const bot = new BotInstance(api);

interface EditTask {
    title: string;
    text: string;
    revid: number;
}

const collectFixes = (obj: Record<string, PageContent>): EditTask[] => {
    const tasks: EditTask[] = [];
    for (const [title, { content, revid }] of Object.entries(obj)) {
        const text = content
            .replaceAll(/(<\/noinclude>)\s*\n\s*({{[\s]*navbox)/gi, '$1$2')
            .replaceAll(/(<\/noinclude>)\s*\n\s*({{#invoke:Nav\|box)/gi, '$1$2')
            .replaceAll(/(\]\])•/gu, '$1 •')
            .replaceAll(/•(\[\[)/gu, '• $1');

        if (text !== content) {
            tasks.push({ title, text, revid });
        }
    }
    return tasks;
};

(async () => {
    await run({ api, site: 'zh' }, async () => {
        const navTemplates = await bot.getEmbedded('Template:Navbox', [10]),
            navModules = await bot.getLinked('Module:Nav', [10]),
            allTemplates = [...new Set([...navTemplates, ...(Object.values(navModules)[0] ?? [])])];
        logger.info(`Found ${pluralize(allTemplates.length, 'transcluding template')}.`);

        const tasks = collectFixes(await bot.batchQuery(allTemplates));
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
})();
