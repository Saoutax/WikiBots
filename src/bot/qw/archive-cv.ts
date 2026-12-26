import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { archiveDiscussion } from '#tasks';
import { getLatestTimestamp, normalizeHeadingSpacing, normalizeTemplateName } from '#wikitext';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const TARGET = 'Qiuwen_talk:侵权提报';
    const MAR_DAYS = 3;

    /**
     * Template:CopyvioEntry 及其全部重定向
     */
    const copyvioTemplates = new Set(qwTemplates.CopyvioEntry.map(normalizeTemplateName));

    const isCopyvioTemplate = (template: Parser.TranscludeToken): boolean =>
        copyvioTemplates.has(normalizeTemplateName(template.name));

    interface Entry {
        title: string;
        start: number;
        end: number;
        text: string;
    }

    interface DateSection {
        heading: string;
        start: number;
        end: number;
        entries: Entry[];
    }

    const parseDateSections = (content: string): DateSection[] => {
        const headings = Parser.parse(content).querySelectorAll<Parser.HeadingToken>('heading');

        const sections: DateSection[] = [];
        let current: DateSection | undefined;

        for (const heading of headings) {
            const section = heading.section();
            if (!section) {
                continue;
            }

            const start = heading.getAbsoluteIndex();

            if (heading.level === 2) {
                current = {
                    heading: content.slice(start, start + heading.toString().length),
                    start,
                    end: section.endIndex,
                    entries: [],
                };
                sections.push(current);
            } else if (heading.level === 4) {
                if (!current) {
                    logger.info(`Skipped entry outside date section: ${heading.innerText}.`);
                    continue;
                }
                current.entries.push({
                    title: heading.innerText,
                    start,
                    end: section.endIndex,
                    text: content.slice(start, section.endIndex),
                });
            }
        }

        return sections;
    };

    await run(
        loginTarget,
        async () => {
            const { content, revid } = await bot.page.getContent(TARGET);
            const sections = parseDateSections(content);

            if (sections.length === 0) {
                logger.info('No date sections found.');
                return;
            }

            const currentTime = dayjs().tz();
            const preparedSections = sections.map(section => {
                const candidates: Array<{ entry: Entry; page: string }> = [];
                let keptBeforeCheck = 0;

                for (const entry of section.entries) {
                    const template = Parser.parse(entry.text)
                        .querySelectorAll<Parser.TranscludeToken>('template')
                        .find(isCopyvioTemplate);
                    const page = template?.getValue('1')?.trim();

                    if (!page) {
                        logger.info(`Skipped ${entry.title}: CopyvioEntry template not found.`);
                        keptBeforeCheck++;
                        continue;
                    }

                    const timestamp = getLatestTimestamp(entry.text);
                    if (!timestamp || currentTime.utc().diff(timestamp, 'day') < MAR_DAYS) {
                        logger.info(
                            `Skipped ${entry.title}: latest comment is less than ${pluralize(MAR_DAYS, 'day')} old.`,
                        );
                        keptBeforeCheck++;
                        continue;
                    }

                    candidates.push({ entry, page });
                }

                return { section, candidates, keptBeforeCheck };
            });

            const existMap = await bot.page.checkExist(
                preparedSections.flatMap(({ candidates }) => candidates.map(({ page }) => page)),
            );

            const archiveBlocks: string[] = [];
            const removeRanges: Array<[number, number]> = [];
            let archivedCount = 0;

            for (const { section, candidates, keptBeforeCheck } of preparedSections) {
                const archivedEntries: Entry[] = [];
                let remaining = keptBeforeCheck;

                for (const { entry, page } of candidates) {
                    const exists = existMap[page];
                    if (exists === true) {
                        logger.info(`Skipped ${entry.title}: ${page} still exists.`);
                        remaining++;
                        continue;
                    }
                    if (exists === undefined) {
                        logger.warn(
                            `Skipped ${entry.title}: unable to determine whether ${page} exists.`,
                        );
                        remaining++;
                        continue;
                    }

                    logger.info(`Queued for archive: ${entry.title} (${page} no longer exists).`);
                    archivedEntries.push(entry);
                }

                if (archivedEntries.length === 0) {
                    continue;
                }

                archivedCount += archivedEntries.length;

                if (remaining === 0) {
                    archiveBlocks.push(content.slice(section.start, section.end).trimEnd());
                    removeRanges.push([section.start, section.end]);
                } else {
                    archiveBlocks.push(
                        `${section.heading.trimEnd()}\n${archivedEntries.map(e => e.text).join('')}`.trimEnd(),
                    );
                    removeRanges.push(
                        ...archivedEntries.map(({ start, end }): [number, number] => [start, end]),
                    );
                }
            }

            if (archivedCount === 0) {
                logger.info('No entries need to be archived.');
                return;
            }

            const archive = archiveBlocks.join('\n').trimEnd();

            removeRanges.sort((a, b) => b[0] - a[0]);

            let discussion = content;
            for (const [start, end] of removeRanges) {
                discussion = discussion.slice(0, start) + discussion.slice(end);
            }
            discussion = `${normalizeHeadingSpacing(discussion).trimEnd()}\n`;

            await archiveDiscussion(api, {
                target: TARGET,
                archiveTitle: `${TARGET}/存档/${currentTime.format('YYYY年')}`,
                discussion,
                archive,
                summary: '[Bot] 存档讨论',
                baserevid: revid,
            });
            logger.success(`Archived ${pluralize(archivedCount, 'entry', 'entries')}.`);
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
