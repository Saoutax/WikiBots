import { uniq } from 'es-toolkit';
import type { ApiEditResponse } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { z } from 'zod';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('zh');
    const { api } = loginTarget;

    const configSchema = z.object({
        target: z.string().trim().min(1, 'Missing monthly target.'),
        sectiontitle: z.string(),
        pretext: z.string(),
        summary: z.string(),
    });

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const { target, sectiontitle, pretext, summary } = await bot.page.getJson(
            'User:SaoMikoto/Bot/config/monthly.json',
            configSchema,
        );

        const { content } = await bot.page.getContent('萌娘百科:萌娘百科月报/订阅');

        const root = Parser.parse(content),
            links = root.querySelectorAll<Parser.LinkToken>('list + list-range > link');

        const targets = uniq(
            links.map(item => item.name).filter(name => name.startsWith('User_talk:')),
        );

        const limiter = createRateLimiter(),
            monthly =
                '{{subst:User:SaoMikoto/Bot/config/monthly}}<span style="display:none">~~~~</span>';

        logger.info(
            `Preparing delivery for ${target} to ${pluralize(targets.length, 'subscriber')}.`,
        );
        logger.start('Starting monthly newsletter delivery...');
        for (const title of targets) {
            const user = title.slice('User_talk:'.length).split('/')[0],
                text = `<span style="display:none">${user ? `{{@|${user}}}` : ''}${pretext}</span>${monthly}`;
            // 追加章节可能已写入但未收到响应，不自动重试。
            await limiter.run(() =>
                api.postWithToken<ApiEditResponse>(
                    'csrf',
                    {
                        action: 'edit',
                        title,
                        section: 'new',
                        sectiontitle,
                        text,
                        tags: 'Bot',
                        summary,
                        bot: true,
                        minor: true,
                        watchlist: 'nochange',
                    },
                    { retry: 1, noCache: true },
                ),
            );
            logger.success(`Delivered monthly newsletter to ${title}.`);
        }
        logger.success('Monthly newsletter delivery completed.');

        logger.start('Updating current monthly issue page...');
        const mptarget = '萌娘百科:萌娘百科月报';
        const { content: mpContent, revid } = await bot.page.getContent(mptarget);
        const mproot = Parser.parse(mpContent);
        const template = mproot.querySelector<Parser.TranscludeToken>('template:has(+comment)');
        template?.replaceTemplate(target);

        await bot.edit({
            title: mptarget,
            text: mproot.toString(),
            baserevid: revid,
            summary: '更新当期月报',
            tags: 'Bot',
        });
        logger.success(`Updated monthly issue page: ${mptarget}.`);
    });
};
if (import.meta.main) {
    await main();
}
