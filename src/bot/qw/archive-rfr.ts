import { partition } from 'es-toolkit';
import pMap from 'p-map';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';
import { archiveDiscussion, statusList } from '#tasks';
import { findTemplatesByTitle, getLatestTimestamp } from '#wikitext';

interface RFRResult {
    preface: string;
    sections: string[];
}

const parseRFRRequests = (wikitext: string): RFRResult => {
    const root = Parser.parse(wikitext);
    const h4Headings = root.querySelectorAll('heading').filter(h => h.level === 4);

    if (h4Headings.length === 0) {
        return { preface: wikitext, sections: [] };
    }

    const firstH4Index = h4Headings[0]!.getAbsoluteIndex();

    return {
        preface: wikitext.slice(0, firstH4Index),
        sections: h4Headings
            .map(h => {
                const sec = h.section();
                return sec ? wikitext.slice(sec.startIndex, sec.endIndex) : '';
            })
            .filter(Boolean),
    };
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    const archivePages = async (targets: string[]) => {
        await pMap(
            targets,
            async target => {
                try {
                    const { content, revid } = await bot.page.getContent(target);
                    const parsed = parseRFRRequests(content);
                    logger.start(
                        `Checking ${target} (${pluralize(parsed.sections.length, 'thread')})...`,
                    );
                    const currentTime = dayjs().tz();

                    const [archiveArr, remaining] = partition(parsed.sections, section => {
                        const root = Parser.parse(section),
                            template = findTemplatesByTitle(root, ...qwTemplates.Status)[0],
                            status = template?.getValue('1');
                        return Boolean(
                            status &&
                            statusList.includes(status) &&
                            currentTime.utc().diff(getLatestTimestamp(section), 'day') >= 3,
                        );
                    });

                    if (archiveArr.length > 0) {
                        await archiveDiscussion(api, {
                            target,
                            archiveTitle: `${target}/存档/${currentTime.format('YYYY年')}`,
                            discussion: parsed.preface.replace(/\n*$/, '\n\n') + remaining.join(''),
                            archive: archiveArr.join(''),
                            summary: '[Bot] 存档讨论',
                            baserevid: revid,
                        });
                        logger.success(
                            `Archived ${pluralize(archiveArr.length, 'thread')} in ${target}.`,
                        );
                    } else {
                        logger.info(`No threads need to be archived in ${target}.`);
                    }
                } catch (error) {
                    logger.error(`Failed to archive ${target}: ${String(error)}`);
                }
            },
            { concurrency: 3 },
        );
    };

    await run(
        loginTarget,
        async () => {
            // 由于部分板块长期无使用，为减少不必要的请求而暂时禁用
            await archivePages([
                'Qiuwen_talk:权限申请/申请巡查回退权',
                'Qiuwen_talk:权限申请/申请巡查豁免权',
                'Qiuwen_talk:权限申请/申请确认用户权',
                'Qiuwen_talk:权限申请/申请大量消息发送权',
                'Qiuwen_talk:权限申请/申请导入权',
                'Qiuwen_talk:权限申请/申请活动组织权',
                'Qiuwen_talk:权限申请/申请模板编辑权',
                'Qiuwen_talk:权限申请/申请机器人权限',
                'Qiuwen_talk:权限申请/申请IP封禁豁免权',
                // 'Qiuwen_talk:权限申请/申请手机号验证豁免',
                // 'Qiuwen_talk:权限解除/滥用权限',
                // 'Qiuwen_talk:权限解除/长期不活跃',
                // 'Qiuwen_talk:权限解除/解除机器人权限',
                // 'Qiuwen_talk:权限解除/自行除权',
                // 'Qiuwen_talk:权限解除/除权复核',
            ]);
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
