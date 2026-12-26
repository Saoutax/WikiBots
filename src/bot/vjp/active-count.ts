import { createTarget } from '#api';
import { dayjs, type Dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';

const timestampCST = (ts: Dayjs): string =>
    ts.tz('Asia/Shanghai').format('YYYY-MM-DD HH:mm:ss [(CST)]');

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const getRecentChanges = async (
        start: string,
        end: string,
    ): Promise<Map<string, { count: number; latest: Dayjs }>> => {
        const users = new Map<string, { count: number; latest: Dayjs }>();

        await collectRecentChanges<{ comment?: string; user: string; timestamp: string }>(
            api,
            {
                rcprop: 'user|timestamp|comment',
                rcshow: '!bot',
                rctype: 'edit|new',
                rclimit: 'max',
                rcstart: start,
                rcend: end,
            },
            list => {
                const regex = /文字替换/u;
                for (const revision of list) {
                    const { comment = '', user, timestamp } = revision;
                    if (regex.test(comment)) {
                        continue;
                    }
                    const time = dayjs(timestamp);
                    const userData = users.get(user) ?? { count: 0, latest: time };
                    userData.count++;
                    if (time.isAfter(userData.latest)) {
                        userData.latest = time;
                    }
                    users.set(user, userData);
                }
            },
        );

        return users;
    };

    await run(loginTarget, async () => {
        const now = dayjs.tz(),
            start = now.toISOString(),
            end = now.subtract(30, 'day').toISOString();

        const users = await getRecentChanges(start, end);
        logger.info(
            `Collected ${pluralize(users.size, 'active user')} in the last 30 days (${end} ~ ${start}).`,
        );

        let text = '* 本页面是由[[U:MisakaNetwork|机器人]]生成的活跃用户近30日内编辑统计。\n';
        text += '* 不包含机器人用户组与通过[[Special:ReplaceText|替换文本]]进行的编辑。\n';
        text += '* 生成时间：{{subst:#time:Y年n月j日 (D) H:i (T)|||1}}\n\n';
        text += '{| class="wikitable sortable" width=100%\n|-\n! 用户 !! 编辑数 !! 最后编辑时间\n';

        for (const [user, info] of users.entries()) {
            text += `|-\n| {{User Avatar|user=${user}|size=30px|style=border:2px solid white;border-radius:50%;box-shadow:0px 0px 1px gray;}} [[User:${user}|${user}]] || ${info.count} || ${timestampCST(info.latest)}\n`;
        }

        text += '|}\n[[Category:Vocawiki数据报告]]';

        await bot.edit({
            title: 'Vocawiki:活跃用户编辑报告',
            text,
            summary: '更新数据报告',
            tags: 'Bot',
            nocreate: true,
        });
        logger.success('Updated Vocawiki:活跃用户编辑报告.');
    });
};
if (import.meta.main) {
    await main();
}
