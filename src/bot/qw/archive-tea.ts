import { isNotNil, partition } from 'es-toolkit';
import Parser from 'wikiparser-node';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, logger, pluralize } from '#infra';
import { run } from '#runner';
import { archiveDiscussion } from '#tasks';
import {
    findTemplatesByTitle,
    getLatestTimestamp,
    normalizeTemplateName,
    parsedToString,
    parseThread,
} from '#wikitext';

/**
 * 取移动通知的签名文本
 *
 * @param templates - 章节中仅有的移动模板
 * @returns 各模板签名拼接后的文本，没有签名时返回空字符串
 */
const getMovedSign = (templates: Parser.TranscludeToken[]): string =>
    templates
        .map(template => template.getValue('sign') ?? template.getValue(11))
        .filter(isNotNil)
        .join('\n');

await run(
    'qw',
    async ({ api, bot }) => {
        const MESSAGE_TARGET = 'Qiuwen_talk:茶馆/消息',
            INACTIVE_DAYS = 7,
            MOVED_DAYS = 3;

        /** Template:移动至 及其重定向 */
        const MOVED_TEMPLATE_NAMES = new Set(qwTemplates['移动至'].map(normalizeTemplateName));

        /** 讨论已解决/公示/结束标记模板及其重定向 */
        const RESOLVED_TEMPLATE_NAMES = [
            ...qwTemplates.MarkAsResolved,
            ...qwTemplates['正在公示'],
            ...qwTemplates['讨论结束'],
        ];

        /**
         * 取章节中仅有的移动通知模板
         *
         * 空白与注释不计入正文；模板之外还有内容时返回 undefined。
         *
         * @param content - 章节正文（不含标题）
         * @returns 仅含移动模板时返回这些模板，否则返回 undefined
         */
        const getMovedTemplates = (content: string): Parser.TranscludeToken[] | undefined => {
            const templates: Parser.TranscludeToken[] = [];

            for (const child of Parser.parse(content).childNodes) {
                if (child.type === 'comment') {
                    continue;
                }
                if (child.type === 'text') {
                    if (child.text().trim() === '') {
                        continue;
                    }
                    return undefined;
                }
                if (
                    child.type !== 'template' ||
                    !MOVED_TEMPLATE_NAMES.has(normalizeTemplateName(child.name ?? ''))
                ) {
                    return undefined;
                }
                templates.push(child as Parser.TranscludeToken);
            }

            return templates.length ? templates : undefined;
        };

        const archivePages = async (targets: string[]) => {
            const currentTime = dayjs().tz(),
                currentMonth = dayjs().tz().format('YYYY年MM月');

            const makeArchiveTitle = (text: string) => {
                const idx = text.lastIndexOf('/') + 1;
                return `${text.slice(0, idx)}存档/${text.slice(idx)}/${currentMonth}`;
            };

            for (const target of targets) {
                const { content: pageContent, revid } = await bot.page.getContent(target);
                const discussionThread = parseThread(pageContent);
                logger.start(
                    `Checking ${target} (${pluralize(discussionThread.sections.length, 'thread')})...`,
                );

                const [archivedSections, remainingSections] = partition(
                    discussionThread.sections,
                    ({ title, content, timestamp }) => {
                        if (target === MESSAGE_TARGET) {
                            if (
                                timestamp &&
                                currentTime.utc().diff(timestamp, 'day') >= INACTIVE_DAYS
                            ) {
                                logger.info(
                                    `[${target}] Queued inactive thread for archive: ${title}.`,
                                );
                                return true;
                            }
                            return false;
                        }
                        const movedTemplates = getMovedTemplates(content);
                        if (movedTemplates) {
                            const movedTime = getLatestTimestamp(getMovedSign(movedTemplates));
                            if (
                                !movedTime ||
                                currentTime.utc().diff(movedTime, 'day') >= MOVED_DAYS
                            ) {
                                logger.info(
                                    `[${target}] Queued moved thread for archive: ${title}.`,
                                );
                                return true;
                            }
                            return false;
                        }
                        const mar = findTemplatesByTitle(
                            Parser.parse(content),
                            ...RESOLVED_TEMPLATE_NAMES,
                        )[0];
                        if (!mar) {
                            return false;
                        }
                        const rawTime = mar.getValue('time')?.trim();
                        const time = rawTime ? dayjs(rawTime) : undefined;
                        const rawDays = mar.getValue('days')?.trim();
                        const parsedDays = rawDays ? Number(rawDays) : Number.NaN;
                        const day = Number.isFinite(parsedDays) ? parsedDays : 3;
                        if (time?.isValid() && dayjs(currentTime).diff(time, 'day') >= day) {
                            logger.info(
                                `[${target}] Queued resolved thread for archive: ${title}.`,
                            );
                            return true;
                        }
                        return false;
                    },
                );

                if (archivedSections.length === 0) {
                    logger.info(`No threads need to be archived in ${target}.`);
                    continue;
                }

                const archive = archivedSections.map(({ thread }) => thread).join('');
                const archiveTitle = makeArchiveTitle(target);
                await archiveDiscussion(api, {
                    target,
                    archiveTitle,
                    discussion: parsedToString({
                        preface: discussionThread.preface,
                        sections: remainingSections,
                    }),
                    archive,
                    summary: '[Bot] 存档讨论',
                    baserevid: revid,
                });
                logger.success(
                    `Archived ${pluralize(archivedSections.length, 'thread')}: ${target} -> ${archiveTitle}.`,
                );
            }
        };

        await archivePages([
            'Qiuwen_talk:茶馆/编辑',
            'Qiuwen_talk:茶馆/其他',
            'Qiuwen_talk:茶馆/方针',
            MESSAGE_TARGET,
        ]);
    },
    { notify: true },
);
