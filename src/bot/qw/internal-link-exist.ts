import { chunk } from 'es-toolkit';
import pRetry from 'p-retry';
import type { ApiQueryResponseWithResult, InfoPage } from 'types-mediawiki-response';
import { MediaWikiApiError } from 'wiki-saikou';
import Parser from 'wikiparser-node';
import { qwapi as api } from '@/api';
import { names } from '@/config/Internal_link_helper.json';
import { createRateLimiter, logger, pluralize } from '@/infra';
import { BotInstance, type PageContent } from '@/lib';
import { run } from '@/runner';
import { findTemplates } from '@/wikitext';

const CATEGORY = 'Category:有蓝链却未移除内部链接助手模板的页面';
const SUMMARY_REPLACE = '[Bot] 移除已有蓝链的内部链接助手模板';
const SUMMARY_NULL_EDIT = '[Bot] 零编辑';

/** 生成站内链接时需要补前导冒号的命名空间前缀 */
const LEADING_COLON_NS = /^(?:category|file|image|分类|分類|文件|檔案|图像|圖像)\s*:/iu;

/** 不允许出现在纯文本页面标题中的字符 */
const INVALID_TITLE_CHARS = /[\r\n[\]{}|<>]/u;

const bot = new BotInstance(api);

interface QueryTitleMapping {
    from: string;
    to: string;
}

interface QueryInfoResult {
    normalized?: QueryTitleMapping[];
    converted?: QueryTitleMapping[];
    redirects?: QueryTitleMapping[];
    pages?: InfoPage[];
}

interface ParsedTemplate {
    template: Parser.TranscludeToken;
    target: string;
    queryTitle: string;
    display: string | undefined;
}

interface PreparedPage {
    title: string;
    revid: number;
    content: string;
    root: ReturnType<typeof Parser.parse>;
    candidates: ParsedTemplate[];
}

type PageTask =
    | {
          kind: 'replace';
          title: string;
          text: string;
          baserevid: number;
          replacedCount: number;
      }
    | {
          kind: 'null-edit';
          title: string;
          baserevid: number;
      };

/**
 * 提取纯文本的目标页面名；含模板、注释或其他非纯文本节点，或含非法标题字符时返回 undefined
 */
const extractPlainTarget = (template: Parser.TranscludeToken): string | undefined => {
    const arg = template.getArg(1);
    if (!arg) {
        return undefined;
    }
    const valueToken = arg.lastChild;
    if (valueToken.childNodes.some(child => child.type !== 'text')) {
        return undefined;
    }
    const raw = valueToken.toString().trim();
    if (!raw || INVALID_TITLE_CHARS.test(raw)) {
        return undefined;
    }
    return raw;
};

/**
 * 从目标参数提取用于 API 存在性查询的页面标题（去掉 #锚点 与前导冒号）
 */
const extractQueryTitle = (target: string): string | undefined => {
    const base = target.split('#')[0]?.replace(/^:/u, '').trim();
    if (!base) {
        return undefined;
    }
    return base;
};

/**
 * 提取显示文本（优先取命名参数 d，其次取位置参数 3）
 */
const extractDisplay = (template: Parser.TranscludeToken): string | undefined => {
    const named = template.getValue('d')?.trim();
    if (named) {
        return named;
    }
    const positional = template.getValue(3)?.trim();
    if (!positional) {
        return undefined;
    }
    return positional;
};

/**
 * 将目标与显示文本格式化为维基内链
 */
const formatWikiLink = (target: string, display: string | undefined): string => {
    const linkTarget =
        !target.startsWith(':') && LEADING_COLON_NS.test(target) ? `:${target}` : target;
    if (!display || display === target) {
        return `[[${linkTarget}]]`;
    }
    return `[[${linkTarget}|${display}]]`;
};

/**
 * 解析页面中的内部链接助手模板并收集可安全检查存在性的候选节点
 */
const parsePageCandidates = (title: string, page: PageContent): PreparedPage => {
    const root = Parser.parse(page.content);
    const templates = findTemplates(root, ...names);
    const candidates: ParsedTemplate[] = [];

    for (const template of templates) {
        const target = extractPlainTarget(template);
        if (!target) {
            continue;
        }
        const queryTitle = extractQueryTitle(target);
        if (!queryTitle) {
            continue;
        }
        candidates.push({
            template,
            target,
            queryTitle,
            display: extractDisplay(template),
        });
    }

    return {
        title,
        revid: page.revid,
        content: page.content,
        root,
        candidates,
    };
};

const toMapping = (items: readonly QueryTitleMapping[] | undefined): Map<string, string> =>
    new Map((items ?? []).map(({ from, to }) => [from, to]));

const resolveTitle = (
    input: string,
    normalized: Map<string, string>,
    converted: Map<string, string>,
    redirects: Map<string, string>,
): string => {
    let current = normalized.get(input) ?? input;
    current = converted.get(current) ?? current;
    const visited = new Set<string>();
    while (redirects.has(current) && !visited.has(current)) {
        visited.add(current);
        current = redirects.get(current)!;
    }
    return current;
};

/**
 * 批量查询目标页面是否存在（开启简繁转换与重定向解析）
 */
const checkTargetsExist = async (titles: string[], cache: Map<string, boolean>): Promise<void> => {
    const uncached = [...new Set(titles)].filter(title => !cache.has(title));
    if (uncached.length === 0) {
        return;
    }

    const limiter = createRateLimiter({ concurrency: 3, interval: 3000, intervalCap: 3 });
    await limiter.map(chunk(uncached, 500), async group => {
        const { data } = await api.post<ApiQueryResponseWithResult & { query?: QueryInfoResult }>({
            action: 'query',
            prop: 'info',
            titles: group.join('|'),
            converttitles: true,
            redirects: true,
        });

        const query = data?.query;
        const normalized = toMapping(query?.normalized);
        const converted = toMapping(query?.converted);
        const redirects = toMapping(query?.redirects);
        const existingPages = new Set<string>();

        for (const page of query?.pages ?? []) {
            if (page.title && !page.missing && !('invalid' in page && page.invalid)) {
                existingPages.add(page.title);
            }
        }

        for (const title of group) {
            const resolved = resolveTitle(title, normalized, converted, redirects);
            cache.set(title, existingPages.has(resolved));
        }
    });
};

/**
 * 根据目标存在性结果构建单页执行任务（替换蓝链模板或执行零编辑）
 */
const buildPageTask = (prepared: PreparedPage, existCache: Map<string, boolean>): PageTask => {
    let replacedCount = 0;

    for (const { template, target, queryTitle, display } of prepared.candidates) {
        if (!template.parentNode) {
            continue;
        }
        if (existCache.get(queryTitle) !== true) {
            continue;
        }
        template.replaceWith(formatWikiLink(target, display));
        replacedCount++;
    }

    if (replacedCount > 0) {
        const text = prepared.root.toString();
        if (text !== prepared.content) {
            return {
                kind: 'replace',
                title: prepared.title,
                text,
                baserevid: prepared.revid,
                replacedCount,
            };
        }
    }

    return {
        kind: 'null-edit',
        title: prepared.title,
        baserevid: prepared.revid,
    };
};

const executeTask = async (task: PageTask): Promise<void> => {
    if (task.kind === 'replace') {
        await bot.edit({
            title: task.title,
            text: task.text,
            baserevid: task.baserevid,
            summary: SUMMARY_REPLACE,
            nocreate: true,
        });
        logger.success(
            `Replaced ${pluralize(task.replacedCount, 'internal link helper template')} on ${task.title}.`,
        );
        return;
    }

    await bot.edit({
        title: task.title,
        appendtext: '',
        baserevid: task.baserevid,
        summary: SUMMARY_NULL_EDIT,
        nocreate: true,
    });
    logger.info(`Null-edited page (no replaceable blue-link template): ${task.title}.`);
};

(async () => {
    await run(
        { api, site: 'qw' },
        async () => {
            const pages = await bot.queryCategory(CATEGORY, false, ['page']);
            logger.info(`Found ${pluralize(pages.length, 'page')} in ${CATEGORY}.`);
            if (pages.length === 0) {
                return;
            }

            const pageContent = await bot.batchQuery(pages, 500, 3, 5000);
            const preparedPages: PreparedPage[] = [];
            const allQueryTitles: string[] = [];
            let skipped = 0;

            for (const title of pages) {
                const page = pageContent[title];
                if (!page) {
                    logger.warn(`Skipped missing page: ${title}.`);
                    skipped++;
                    continue;
                }
                const prepared = parsePageCandidates(title, page);
                preparedPages.push(prepared);
                for (const candidate of prepared.candidates) {
                    allQueryTitles.push(candidate.queryTitle);
                }
            }

            const existCache = new Map<string, boolean>();
            await checkTargetsExist(allQueryTitles, existCache);

            const tasks = preparedPages.map(prepared => buildPageTask(prepared, existCache));
            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            let replaced = 0;
            let nullEdited = 0;

            const settled = await Promise.allSettled(
                tasks.map(async initialTask => {
                    const { title } = initialTask;
                    try {
                        await pRetry(
                            async attemptNumber => {
                                let task = initialTask;
                                if (attemptNumber > 1) {
                                    const current = (await bot.batchQuery([title]))[title];
                                    if (!current) {
                                        throw new Error(
                                            `Page disappeared during conflict retry: ${title}`,
                                        );
                                    }
                                    const prepared = parsePageCandidates(title, current);
                                    await checkTargetsExist(
                                        prepared.candidates.map(candidate => candidate.queryTitle),
                                        existCache,
                                    );
                                    task = buildPageTask(prepared, existCache);
                                }

                                await limiter.run(() => executeTask(task));
                                if (task.kind === 'replace') {
                                    replaced++;
                                } else {
                                    nullEdited++;
                                }
                            },
                            {
                                retries: 1,
                                minTimeout: 0,
                                shouldRetry: ({ error }) =>
                                    MediaWikiApiError.is(error) && error.code === 'editconflict',
                            },
                        );
                    } catch (error) {
                        if (MediaWikiApiError.is(error) && error.code === 'protectedpage') {
                            logger.warn(`Skipped protected page: ${title} (protectedpage).`);
                            skipped++;
                            return;
                        }
                        logger.error(`Failed to process ${title}:`, error);
                        throw error;
                    }
                }),
            );

            const failures = settled
                .filter((item): item is PromiseRejectedResult => item.status === 'rejected')
                .map(item => item.reason);
            if (failures.length > 0) {
                throw new AggregateError(
                    failures,
                    `Failed to process ${pluralize(failures.length, 'page')}.`,
                );
            }

            logger.success(
                `Completed: ${replaced} replaced, ${nullEdited} null-edited, ${skipped} skipped.`,
            );
        },
        true,
    );
})();
