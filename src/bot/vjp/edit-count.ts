import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { createTarget } from '#api';
import { loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const {
            data: {
                query: { allusers = [] },
            },
        } = await api.postWithToken<ApiQueryResponseWithResult>('csrf', {
            list: 'allusers',
            auexcludegroup: 'bot',
            auprop: 'editcount',
            aulimit: 'max',
            auwitheditsonly: 1,
        });

        const count = allusers.map(user => [user.name, user.editcount ?? 0] as const);
        logger.info(`Collected edit counts for ${pluralize(count.length, 'user')}.`);

        let text = '* 本页面是由[[U:MisakaNetwork|机器人]]生成的全站累计编辑统计。\n';
        text += '* 生成时间：{{subst:#time:Y年n月j日 (D) H:i (T)|||1}}\n\n';
        text += '{| class="wikitable sortable"\n|-\n! 用户 !! 编辑数\n';
        for (const [user, editcount] of count) {
            text += `|-\n| {{User Avatar|user=${user}|size=30px|style=border:2px solid white;border-radius:50%;box-shadow:0px 0px 1px gray;}} [[User:${user}|${user}]] || ${editcount}\n`;
        }
        text += '|}\n[[Category:Vocawiki数据报告]]';

        await bot.edit({
            title: 'Vocawiki:全站累计编辑报告',
            text,
            summary: '更新数据报告',
            tags: 'Bot',
            nocreate: true,
        });
        logger.success('Updated Vocawiki:全站累计编辑报告.');
    });
};
if (import.meta.main) {
    await main();
}
