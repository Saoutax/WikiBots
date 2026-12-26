import { partition } from 'es-toolkit';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { archiveDiscussion, statusList } from '#tasks';
import { findTemplatesByTitle, getLatestTimestamp } from '#wikitext';

interface ParsedResult {
    preface: string;
    requests: string[];
}

const parseSignatureRequests = (text: string): ParsedResult => {
    const root = Parser.parse(text);
    const headings = root.querySelectorAll('heading');
    const targetHeading = headings.find(h => h.level === 2 && h.innerText === '条目署名申请');

    if (!targetHeading) {
        return { preface: text, requests: [] };
    }

    const headingEnd = targetHeading.getAbsoluteIndex() + targetHeading.toString().length;

    const h3Headings = headings.filter(h => h.level === 3 && h.getAbsoluteIndex() >= headingEnd);

    return {
        preface: text.slice(0, headingEnd),
        requests: h3Headings
            .map(h => {
                const sec = h.section();
                return sec ? text.slice(sec.startIndex, sec.endIndex) : '';
            })
            .filter(Boolean),
    };
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(
        loginTarget,
        async () => {
            const target = 'Qiuwen_talk:条目署名申请';

            const { content, revid } = await bot.page.getContent(target);
            const parsed = parseSignatureRequests(content);
            logger.start(`Checking ${target} (${pluralize(parsed.requests.length, 'request')})...`);
            const currentTime = dayjs().tz();

            const [archiveArr, remaining] = partition(parsed.requests, request => {
                const root = Parser.parse(request),
                    template = findTemplatesByTitle(root, ...qwTemplates.Status)[0],
                    status = template?.getValue('1');
                return Boolean(
                    status &&
                    statusList.includes(status) &&
                    currentTime.utc().diff(getLatestTimestamp(request), 'day') >= 3,
                );
            });

            if (archiveArr.length > 0) {
                logger.info(
                    `Archiving ${pluralize(archiveArr.length, 'request')} from ${target}...`,
                );
                await archiveDiscussion(api, {
                    target,
                    archiveTitle: `${target}/存档/${currentTime.format('YYYY年')}`,
                    discussion: `${parsed.preface}\n${remaining.join('')}`,
                    archive: archiveArr.join(''),
                    summary: '[Bot] 存档讨论',
                    baserevid: revid,
                });
                logger.success(
                    `Archived ${pluralize(archiveArr.length, 'request')} from ${target}.`,
                );
            } else {
                logger.info(`No requests need to be archived in ${target}.`);
            }
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
