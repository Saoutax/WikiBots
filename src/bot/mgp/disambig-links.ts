import { groupBy, mapValues, omitBy } from 'es-toolkit';
import { pinyin } from 'pinyin-pro';
import { toRomaji } from 'wanakana';
import { createTarget } from '#api';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

const processObject = (arr: string[], obj: Record<string, string[]>): Record<string, string[]> => {
    const exclude = new Set(arr);
    const filtered = mapValues(obj, value => value.filter(item => !exclude.has(item)));
    return omitBy(filtered, value => value.length === 0) as Record<string, string[]>;
};

const format = (text: string) => {
    const py = pinyin(text, { toneType: 'none', separator: '' }),
        rm = toRomaji(py, { passRomaji: true });
    return rm.toUpperCase();
};

const generateReport = (
    obj: Record<string, Record<string, string[]>>,
): Array<{ title: string; text: string }> => {
    const reports: Array<{ title: string; text: string }> = [];

    for (const [page, entries] of Object.entries(obj)) {
        let text = '* 本页面是由[[U:机娘亚衣琴|机器人]]生成的疑似链入消歧义页面的条目报告。\n';
        text += '* 生成时间：{{subst:#time:Y年n月j日 (D) H:i (T)|||1}}\n\n';
        text += '{| class="wikitable"\n';
        text += '|+\n! width="10%" | 消歧义页面\n! width="90%" | 链入消歧义页面的条目\n';
        for (const [key, arr] of Object.entries(entries)) {
            const values = arr.map(v => `[[${v}]]`).join('、');
            text += '|-\n';
            text += `| [[${key}]] || ${values}\n`;
        }
        text += '|}\n\n[[Category:萌娘百科数据报告]]';
        reports.push({ title: page, text });
    }

    return reports;
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('zh');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const LETTER_RANGES = [
        ['A', 'C', 'A-C'],
        ['D', 'F', 'D-F'],
        ['G', 'I', 'G-I'],
        ['J', 'L', 'J-L'],
        ['M', 'O', 'M-O'],
        ['P', 'R', 'P-R'],
        ['S', 'U', 'S-U'],
        ['V', 'X', 'V-X'],
        ['Y', 'Z', 'Y-Z'],
    ] as const;

    const getGroupLabel = (key: string): string => {
        const firstChar = format(key).charAt(0);
        const matched = LETTER_RANGES.find(
            ([start, end]) => firstChar >= start && firstChar <= end,
        );
        return matched ? matched[2] : '其它';
    };

    const grouping = (obj: Record<string, string[]>): Record<string, Record<string, string[]>> => {
        const grouped = groupBy(Object.entries(obj), ([key]) => getGroupLabel(key));
        return mapValues(grouped, entries => Object.fromEntries(entries));
    };

    await run(loginTarget, async () => {
        const disambig = await bot.query.categoryMembers('Category:消歧义页', false, ['page']);
        logger.info(`Found ${pluralize(disambig.length, 'disambiguation page')}.`);

        const linkPages = await bot.query.getLinked(disambig, [0], false);

        const deDuplicate = processObject(disambig, linkPages);
        logger.info(
            `Found ${pluralize(Object.keys(deDuplicate).length, 'disambiguation page')} with incoming links.`,
        );

        const reports = generateReport(grouping(deDuplicate));
        logger.info(`Generated ${pluralize(reports.length, 'report page')} to update.`);
        const limiter = createRateLimiter();

        await limiter.map(reports, async ({ title, text }) => {
            await bot.edit({
                title: `萌娘百科:疑似链入消歧义页面的条目/${title}`,
                text,
                summary: '更新数据报告',
                tags: 'Bot',
            });
            logger.success(`Updated report page: ${title}.`);
        });
    });
};
if (import.meta.main) {
    await main();
}
