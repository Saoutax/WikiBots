import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import { dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { normalizeTemplateName, parsedToString, parseThread } from '#wikitext';

/**
 * 判断章节正文是否仅包含 Template:Movedto 模板（忽略空白与 HTML 注释）
 *
 * @param content - 章节正文（不含标题行）
 */
const isOnlyMovedto = (content: string): boolean => {
    let hasTemplate = false;
    for (const child of Parser.parse(content).childNodes) {
        if (child.type === 'comment') {
            continue;
        }
        if (child.type === 'text') {
            if (child.text().trim() === '') {
                continue;
            }
            return false;
        }
        if (child.type !== 'template' || normalizeTemplateName(child.name ?? '') !== 'movedto') {
            return false;
        }
        hasTemplate = true;
    }
    return hasTemplate;
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const getParsedThread = async () => {
        const { content, revid } = await bot.page.getContent('Vocawiki:讨论版');
        return { thread: parseThread(content), revid };
    };

    await run(
        loginTarget,
        async () => {
            const { thread: discussionThread, revid } = await getParsedThread();

            const today = dayjs().tz(),
                midnight = today.startOf('day').utc(),
                currentYear = today.format('YYYY年');

            logger.start(
                `Checking Vocawiki:讨论版 (${pluralize(discussionThread.sections.length, 'thread')})...`,
            );
            let archive = '';
            let archivedCount = 0,
                removedCount = 0;
            const discussion = {
                ...discussionThread,
                sections: discussionThread.sections.map(section => ({ ...section })),
            };
            discussion.sections = discussion.sections.filter(section => {
                const parsedSection = Parser.parse(section.thread);
                const saved = parsedSection.querySelector('template#Template:Saved');
                if (saved && today.day() === 1) {
                    removedCount++;
                    logger.info(`Removed previously archived thread on Monday: ${section.title}.`);
                    return false;
                }
                const mar = parsedSection.querySelector<Parser.TranscludeToken>(
                    'template#Template:MarkAsResolved',
                );
                let shouldArchive = isOnlyMovedto(section.content);
                if (!shouldArchive && mar) {
                    const longerType = ['s', 'suspended', 'n', 'noreply'],
                        defaultOffset = longerType.includes(mar.getValue().status!) ? 10 : 3,
                        rawOffset = mar.getValue()['archive-offset'],
                        offset = Number(
                            rawOffset && rawOffset.length > 0 ? rawOffset : defaultOffset,
                        );
                    const archiveDate = dayjs
                        .utc(mar.getValue('time')?.trim() ?? '', 'YYYYMMDD', true)
                        .tz()
                        .add(offset, 'day');
                    shouldArchive = archiveDate.isValid() && !today.isBefore(archiveDate, 'day');
                } else if (
                    !shouldArchive &&
                    !mar &&
                    section.timestamp &&
                    midnight.diff(section.timestamp, 'day') >= 10
                ) {
                    shouldArchive = true;
                }
                if (shouldArchive) {
                    archive += section.thread;
                    archivedCount++;
                    section.thread = `== ${section.title} ==\n{{Saved|link=Vocawiki:讨论版/存档/${currentYear}|title=${section.title}}}\n\n`;
                    logger.info(`Queued thread for archive: ${section.title}.`);
                }
                return true;
            });

            const newDiscussion = parsedToString(discussion);

            await bot.edit({
                title: `Vocawiki:讨论版/存档/${currentYear}`,
                appendtext: archive ? `\n\n${archive}` : '',
                summary: '存档过期讨论串',
                tags: 'Bot',
            });
            await bot.edit({
                title: 'Vocawiki:讨论版',
                text: newDiscussion,
                baserevid: revid,
                summary: '存档过期讨论串',
                tags: 'Bot',
            });
            logger.success(
                `Archived ${pluralize(archivedCount, 'thread')} to Vocawiki:讨论版/存档/${currentYear} and removed ${pluralize(removedCount, 'saved thread')}.`,
            );
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
