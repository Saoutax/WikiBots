import { partition } from 'es-toolkit';
import type {
    ApiEditResponse,
    ApiProtectResponse,
    ApiQueryResponseWithResult,
} from 'types-mediawiki-response';
import { createTarget } from '#api';
import { dayjs, isDryRun, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { parsedToString, parseThread } from '#wikitext';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('uew');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
        const now = dayjs.tz();
        const cutoff = now.startOf('month');
        if (now.date() <= 2) {
            const { content, revid } = await bot.page.getContent('地球联合百科讨论:会议大厅');

            const currentThread = parseThread(content);
            const { sections } = currentThread;
            logger.start(
                `Checking 地球联合百科讨论:会议大厅 (${pluralize(sections.length, 'thread')})...`,
            );

            const [archivedSections, remainingSections] = partition(sections, section => {
                const lastComment = dayjs(section.timestamp);
                if (cutoff.diff(lastComment, 'day') >= 5) {
                    logger.info(`Queued thread for archive: ${section.title}.`);
                    return true;
                }
                return false;
            });
            const archive = archivedSections.map(({ thread }) => `${thread}\n`).join('');
            const archivedCount = archivedSections.length;

            const newDiscussion = parsedToString({
                preface: currentThread.preface,
                sections: remainingSections,
            });

            if (archive !== '') {
                const hallTitle = '地球联合百科讨论:会议大厅',
                    archiveTitle = `地球联合百科讨论:会议大厅/存档/${cutoff.subtract(1, 'month').format('YYYY年MM月')}`;

                // 只允许新建。若上次写入后中断，核实存档与待移除内容一致才续跑。
                const archiveExists = (await bot.page.checkExist([archiveTitle]))[archiveTitle];
                if (archiveExists === undefined) {
                    throw new Error(`Cannot determine whether page exists: ${archiveTitle}`);
                }
                if (archiveExists) {
                    const saved = await bot.page.getContent(archiveTitle);
                    if (saved.content.trimEnd() !== archive.trimEnd()) {
                        throw new Error(
                            `Archive content mismatch for ${archiveTitle}. Please review manually, preserve any new replies, move the old archive to a backup page, and retry at the start of the month.`,
                        );
                    }
                } else {
                    // 次日只续跑已创建且内容匹配的存档，不能开启新一轮归档。
                    if (now.date() !== 1) {
                        return;
                    }
                    const { data } = await api.postWithToken<ApiEditResponse>('csrf', {
                        action: 'edit',
                        title: archiveTitle,
                        text: archive,
                        createonly: true,
                        summary: '存档过期讨论串',
                        tags: 'Bot',
                        bot: true,
                        minor: true,
                        watchlist: 'nochange',
                    });
                    if (data.edit?.result !== 'Success') {
                        throw new Error(`Failed to create archive page: ${archiveTitle}.`);
                    }
                }

                const {
                    data: { protect },
                } = await api.postWithToken<ApiProtectResponse>('csrf', {
                    action: 'protect',
                    title: archiveTitle,
                    protections: 'edit=sysop|move=sysop',
                    reason: '会议大厅存档',
                    tags: 'Bot',
                    bot: true,
                });

                if (
                    protect?.title !== archiveTitle ||
                    !protect.protections?.some(entry => entry.edit === 'sysop') ||
                    !protect.protections.some(entry => entry.move === 'sysop')
                ) {
                    throw new Error(
                        `Failed to confirm protection on archive page: ${archiveTitle}.`,
                    );
                }
                // 保护本身可产生空修订，故重新核对实际内容而非比较修订号；dry-run 未实际创建存档页时跳过回查。
                if (!isDryRun()) {
                    const { data: verified } = await api.post<ApiQueryResponseWithResult>(
                        {
                            action: 'query',
                            prop: 'revisions',
                            rvprop: 'content|ids',
                            titles: archiveTitle,
                        },
                        { cache: 'no-store' },
                    );
                    const page = verified.query.pages?.[0];
                    if (
                        page?.title !== archiveTitle ||
                        page.revisions?.[0]?.content?.trimEnd() !== archive.trimEnd()
                    ) {
                        throw new Error(
                            `Archive content verification failed after protection: ${archiveTitle}.`,
                        );
                    }
                }

                const { data } = await bot.edit({
                    title: hallTitle,
                    text: newDiscussion,
                    baserevid: revid,
                    nocreate: true,
                    summary: '存档过期讨论串',
                    tags: 'Bot',
                });
                if (data.edit?.result !== 'Success') {
                    throw new Error('Failed to update 地球联合百科讨论:会议大厅.');
                }
                logger.success(
                    `Archived ${pluralize(archivedCount, 'thread')} to ${archiveTitle}.`,
                );
                logger.success(`Protected archive page: ${archiveTitle}.`);
            } else {
                logger.info('No threads need to be archived.');
            }
        } else {
            logger.info('Today is not an archive day; skipping.');
        }
    });
};
if (import.meta.main) {
    await main();
}
