import { createRateLimiter, dayjs, logger, pluralize } from '#infra';
import { BaseApi, BotInstance, collectRecentChanges } from '#lib';
import { getTimeData, updateTimeData } from '#state';
import { bump, formatCounts, stripInvisible } from '#wikitext';

interface PageMap {
    title: string;
    pageid: number;
    ns: number;
}

/**
 * 不处理的命名空间：他人用户页、界面消息与脚本。
 * 这些页面里的“不可见字符”往往是排版或代码的一部分，且不应由机器人代改。
 */
const SKIP_NAMESPACES = new Set([2, 3, 8, 230, 231]);

class InvisibleCharacter extends BaseApi {
    main = async (name: string, config?: string): Promise<void> => {
        const now = dayjs().tz(),
            rcstart = now.toISOString(),
            rcend = await getTimeData(name);

        const bot = new BotInstance(this.api);

        const pageids: number[] = [];
        if (config) {
            const result = await bot.page.getJson<{ pageids?: number[] }>(config);
            pageids.push(...(result?.pageids ?? []));
        }

        // 分页取全窗口内的更改，避免 rclimit=max 截断后旧记录被漏掉
        const changes: PageMap[] = [];
        await collectRecentChanges<PageMap>(
            this.api,
            {
                rcstart,
                rcend,
                rctag: 'invisibleCharacter',
                rcprop: 'title|ids',
                rcnamespace: '*',
                rctoponly: true,
                rclimit: 'max',
            },
            list => {
                changes.push(...list);
            },
        );

        const pages = new Set<string>();
        for (const { title, pageid, ns } of changes) {
            if (SKIP_NAMESPACES.has(ns) || pageids.includes(pageid)) {
                continue;
            }
            pages.add(title);
        }
        logger.info(
            `Window ${rcend ?? 'initial'} ~ ${rcstart}: scanned ${pluralize(changes.length, 'change')}, found ${pluralize(pages.size, 'candidate page')}.`,
        );

        if (pages.size === 0) {
            logger.info('No pages need to be processed.');
            await updateTimeData(name, rcstart);
            return;
        }

        const content = await bot.query.batchPages([...pages]),
            result: Array<{ title: string; text: string; revid: number; summary: string }> = [],
            kept = new Map<string, number>();

        for (const [title, { content: text, revid }] of Object.entries(content)) {
            const { text: cleaned, removed, kept: pageKept } = stripInvisible(text);
            for (const [label, count] of pageKept) {
                bump(kept, label, count);
            }
            if (cleaned === text) {
                continue;
            }
            // 清理后整页为空说明原文只有不可见字符，宁可不动，也不清空页面
            if (cleaned.trim() === '') {
                logger.warn(`Skipped ${title}: page would be empty after cleanup.`);
                continue;
            }
            result.push({
                title,
                text: cleaned,
                revid,
                summary: `移除不可见字符（${formatCounts(removed)}）`,
            });
        }

        logger.info(
            `Found ${pluralize(result.length, 'page')} requiring cleanup out of ${pages.size}.`,
        );
        const failed: string[] = [],
            limiter = createRateLimiter();
        await limiter.map(result, async ({ title, text, revid, summary }) => {
            try {
                await bot.edit({
                    title,
                    text,
                    baserevid: revid,
                    summary,
                    tags: 'Bot',
                    nocreate: true,
                });
                logger.success(`Cleaned invisible characters in ${title}.`);
            } catch (error) {
                failed.push(title);
                logger.error(
                    `Failed to edit ${title}:`,
                    error instanceof Error ? error.message : error,
                );
            }
        });

        if (kept.size > 0) {
            logger.info(`Kept meaningful characters: ${formatCounts(kept)}.`);
        }
        if (result.length > 0) {
            logger.success(
                `Cleanup finished: ${result.length - failed.length} succeeded, ${failed.length} failed.`,
            );
        }
        if (failed.length > 0) {
            throw new Error(
                `Failed to edit ${pluralize(failed.length, 'page')}: ${failed.join(', ')}.`,
            );
        }

        // 全部完成后再推进；重跑时重新读取最新版本，已清理的页面不会重复编辑。
        await updateTimeData(name, rcstart);
    };
}

export { InvisibleCharacter };
