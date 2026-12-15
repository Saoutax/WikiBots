import { createHash } from 'node:crypto';
import type { ApiEditResponse, QueryPage } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { zhapi as api } from '@/api';
import { createRateLimiter } from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';

interface Config {
    target: string;
    sectiontitle: string;
    pretext: string;
    summary: string;
}

const bot = new BotInstance(api);

(async () => {
    await run({ api, site: 'zh' }, async () => {
        const { target, sectiontitle, pretext, summary } = await bot.getJson<Config>(
            'User:SaoMikoto/Bot/config/monthly.json',
        );

        const { content } = await bot.getContent('萌娘百科:萌娘百科月报/订阅');

        const root = Parser.parse(content),
            links = root.querySelectorAll<Parser.LinkToken>('list + list-range > link');

        const targets = [
            ...new Set(links.map(item => item.name).filter(name => name.startsWith('User_talk:'))),
        ];

        if (!target?.trim()) {
            throw new Error('Missing monthly target.');
        }
        // 每期以月报页面为键；即使更正标题或摘要，重跑也不重复投递。
        const marker = `<!-- WikiBots:monthly:${createHash('sha256').update(target.trim()).digest('hex')} -->`,
            limiter = createRateLimiter(),
            monthly =
                '{{subst:User:SaoMikoto/Bot/config/monthly}}<span style="display:none">~~~~</span>';

        console.log(`Target monthly: ${target}, subscribers: ${targets.length}.`);
        console.log('Start delivery.');
        for (const title of targets) {
            const { data } = await limiter.run(() =>
                api.post<{ query: { pages: Array<QueryPage<'revisions'>> } }>({
                    action: 'query',
                    prop: 'revisions',
                    rvprop: 'content|ids',
                    titles: title,
                }),
            );
            const page = data.query.pages[0],
                revision = page?.revisions?.[0];
            if (
                !page?.missing &&
                (revision?.content === undefined || revision.revid === undefined)
            ) {
                throw new Error(`Cannot verify delivery to ${title}.`);
            }
            if (revision?.content?.includes(marker)) {
                console.log(`Already delivered: ${title}`);
                continue;
            }

            const user = title.match(/User_talk:([^/\]]+)(?:\/[^\]]*)?/)?.[1],
                text = `${marker}<span style="display:none">${user ? `{{@|${user}}}` : ''}${pretext}</span>${monthly}`;
            // 追加章节不是幂等写入；超时后须重读标记，不能直接重放请求。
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
                        ...(page?.missing
                            ? { createonly: true }
                            : { nocreate: true, baserevid: revision?.revid }),
                    },
                    { retry: 0, noCache: true },
                ),
            );
            console.log(`Done: ${title}`);
        }
        console.log('Delivery successful.');

        console.log('Start editing the current monthly.');
        const mptarget = '萌娘百科:萌娘百科月报';
        const { content: mpContent, revid } = await bot.getContent(mptarget);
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
        console.log(`Done: ${mptarget}`);
    });
})();
