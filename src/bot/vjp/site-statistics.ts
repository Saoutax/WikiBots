import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import { z } from 'zod';
import { createApi } from '#api';
import { dayjs, loadEnvironment, logger } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';

loadEnvironment();
const api = createApi('vjp');

const statisticsSchema = z
    .object({
        dataset: z
            .object({
                source: z.array(z.array(z.union([z.string(), z.number()]))),
            })
            .loose(),
    })
    .loose();

const bot = new BotInstance(api);

const getLastDayEditCount = async () => {
    const end = dayjs().tz().startOf('day').toISOString(),
        start = dayjs().tz().subtract(1, 'day').startOf('day').toISOString();

    let count = 0;
    await collectRecentChanges(
        api,
        {
            rcprop: 'timestamp',
            rctype: 'edit|new',
            rclimit: 'max',
            rcstart: end,
            rcend: start,
        },
        list => {
            count += list.length;
        },
    );

    return count;
};

(async () => {
    await run({ api, site: 'vjp' }, async () => {
        const {
            data: {
                query: { statistics: siteStats },
            },
        } = await api.get<ApiQueryResponseWithResult>({
            meta: 'siteinfo',
            siprop: 'statistics',
        });
        const { articles, edits, users, activeusers } = siteStats!;

        const editCount = await getLastDayEditCount(),
            title = 'Template:站点数据.json',
            statistics = await bot.getJson(title, statisticsSchema);

        statistics.dataset.source.push([
            dayjs().tz().subtract(1, 'day').format('YYYY-MM-DD'),
            users,
            activeusers,
            editCount,
            articles,
            edits,
        ]);
        const statDate = statistics.dataset.source.at(-1)?.[0];
        logger.info(
            `Site statistics (${statDate}): users=${users}, activeUsers=${activeusers}, dailyEdits=${editCount}, articles=${articles}, totalEdits=${edits}.`,
        );

        const text = JSON.stringify(statistics, null, 4);

        await bot.edit({
            title,
            text,
            summary: '更新统计数据',
            tags: 'Bot',
            nocreate: true,
        });
        logger.success(`Updated statistics page: ${title}.`);
    });
})();
