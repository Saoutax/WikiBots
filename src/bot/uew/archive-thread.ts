import type { ApiEditResponse } from 'types-mediawiki-response';
import { uewapi as api } from '@/api';
import { dayjs } from '@/infra';
import { BotInstance } from '@/lib';
import { run } from '@/runner';
import { parsedToString, parseThread } from '@/wikitext';

const bot = new BotInstance(api);

(async () => {
    await run({ api, site: 'uew' }, async () => {
        if (dayjs.tz().date() === 1) {
            const { content, revid } = await bot.getContent('地球联合百科讨论:会议大厅');

            const currentThread = parseThread(content);
            const { sections } = currentThread;
            console.log(`Checking 地球联合百科讨论:会议大厅 (${sections.length} threads)...`);

            let archive = '';
            let archivedCount = 0;
            const remainingSections = sections.filter(section => {
                const today = dayjs.tz().startOf('day'),
                    lastComment = dayjs(section.timestamp);
                if (today.diff(lastComment, 'day') >= 5) {
                    archive += `${section.thread}\n`;
                    archivedCount++;
                    console.log(`Need archive: ${section.title}`);
                    return false;
                }
                return true;
            });

            const newDiscussion = parsedToString({
                preface: currentThread.preface,
                sections: remainingSections,
            });

            if (archive !== '') {
                const hallTitle = '地球联合百科讨论:会议大厅',
                    archiveTitle = `地球联合百科讨论:会议大厅/存档/${dayjs().tz().subtract(1, 'month').format('YYYY年MM月')}`;

                // 只允许新建。若上次写入后中断，核实存档与待移除内容一致才续跑。
                if (await bot.checkExist(archiveTitle)) {
                    const saved = await bot.getContent(archiveTitle);
                    if (saved.content.trimEnd() !== archive.trimEnd()) {
                        throw new Error(`存档页已存在且内容不一致：${archiveTitle}`);
                    }
                } else {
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
                        throw new Error(`存档创建失败：${archiveTitle}`);
                    }
                }

                await api.postWithToken('csrf', {
                    action: 'protect',
                    title: archiveTitle,
                    protections: 'edit=sysop|move=sysop',
                    reason: '会议大厅存档',
                    tags: 'Bot',
                    bot: true,
                });

                const { data } = await bot.edit({
                    title: hallTitle,
                    text: newDiscussion,
                    baserevid: revid,
                    nocreate: true,
                    summary: '存档过期讨论串',
                    tags: 'Bot',
                });
                if (data.edit?.result !== 'Success') {
                    throw new Error('会议大厅更新失败');
                }
                console.log(`Archived ${archivedCount} thread(s) to ${archiveTitle}.`);
                console.log('Protect success.');
            } else {
                console.log('No thread need archive.');
            }
        } else {
            console.log('Not archive day, skipped.');
        }
    });
})();
