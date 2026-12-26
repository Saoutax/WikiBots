import pRetry from 'p-retry';
import { MediaWikiApiError, WikiSaikouError } from 'wiki-saikou';
import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { createRateLimiter, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, type PageContent } from '#lib';
import { run } from '#runner';
import { findTemplatesByTitle } from '#wikitext';

type AstSibling = Parser.TranscludeToken['previousSibling'];
const getPrevNonEmptySibling = (node: Parser.TranscludeToken): AstSibling => {
    let cur = node.previousSibling;
    while (cur?.type === 'text' && cur.data === '') {
        cur = cur.previousSibling;
    }
    return cur;
};

const getNextNonEmptySibling = (node: Parser.TranscludeToken): AstSibling => {
    let cur = node.nextSibling;
    while (cur?.type === 'text' && cur.data === '') {
        cur = cur.nextSibling;
    }
    return cur;
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const CATEGORY = 'Category:含有空的问题条目模板的条目';
    const SUMMARY = '[Bot] 移除空的问题条目模板';

    /**
     * 求闻百科 Template:Multiple issues 及其全部重定向别名
     *
     * 由 {@link findTemplatesByTitle} 按规范化后的完整页面标题匹配。
     */
    const MULTIPLE_ISSUES_ALIASES = qwTemplates['Multiple issues'];

    /**
     * 仅控制展示样式或元信息的参数名（小写），单独出现时不构成有效条目问题
     */
    const META_PARAMS = new Set([
        'section',
        'collapsed',
        'talk',
        'article',
        'date',
        'nocat',
        'small',
        'category',
    ]);

    const bot = new BotInstance(api);

    type AstTextNode = Extract<NonNullable<AstSibling>, { type: 'text' }>;
    type TemplateArg = ReturnType<Parser.TranscludeToken['getAllArgs']>[number];

    interface EditTask {
        title: string;
        text: string;
        baserevid: number;
        removed: number;
    }

    const setOrRemoveText = (node: AstTextNode, data: string): void => {
        if (data === '') {
            node.remove();
        } else {
            node.replaceData(data);
        }
    };

    /**
     * 判断模板参数值在忽略空白与 HTML 注释后是否为空
     */
    const isEmptyParamValue = (arg: TemplateArg): boolean => {
        const valueToken = arg.lastChild;
        for (const child of valueToken.childNodes) {
            if (child.type === 'comment') {
                continue;
            }
            if (child.type !== 'text' || child.data.trim() !== '') {
                return false;
            }
        }
        return true;
    };

    /**
     * 判断 Multiple_issues 模板参数是否确实为空
     *
     * 忽略空白、HTML 注释及纯展示/元参数；存在任意非空匿名参数或其他命名参数时返回 false。
     */
    const isEmptyMultipleIssues = (template: Parser.TranscludeToken): boolean => {
        for (const arg of template.getAllArgs()) {
            const key = arg.name.trim().toLowerCase();
            if (META_PARAMS.has(key)) {
                continue;
            }
            if (!isEmptyParamValue(arg)) {
                return false;
            }
        }
        return true;
    };

    /**
     * 移除空模板节点，并在其独占一整行时一并清理该行产生的多余换行与水平空白
     */
    const removeTemplateCleanly = (template: Parser.TranscludeToken): void => {
        const prev = getPrevNonEmptySibling(template);
        const next = getNextNonEmptySibling(template);

        const prevText = prev?.type === 'text' ? prev : undefined;
        const nextText = next?.type === 'text' ? next : undefined;

        const prevHasLeadingNewline = prevText !== undefined && /\r?\n[ \t]*$/u.test(prevText.data);
        const prevIsOnlyIndentAtStart =
            prevText !== undefined &&
            prevText.previousSibling === undefined &&
            /^[ \t]*$/u.test(prevText.data);
        const atLineStart = prev === undefined || prevHasLeadingNewline || prevIsOnlyIndentAtStart;

        const nextHasTrailingNewline =
            nextText !== undefined && /^[ \t]*\r?\n/u.test(nextText.data);
        const nextIsOnlySpacesAtEnd =
            nextText !== undefined &&
            nextText.nextSibling === undefined &&
            /^[ \t]*$/u.test(nextText.data);
        const atLineEnd = next === undefined || nextHasTrailingNewline || nextIsOnlySpacesAtEnd;

        if (atLineStart && atLineEnd) {
            if (nextText && nextHasTrailingNewline) {
                if (prevText) {
                    setOrRemoveText(prevText, prevText.data.replace(/[ \t]*$/u, ''));
                }
                setOrRemoveText(nextText, nextText.data.replace(/^[ \t]*\r?\n/u, ''));
                template.remove();
                return;
            }

            if (prevText && prevHasLeadingNewline) {
                setOrRemoveText(prevText, prevText.data.replace(/\r?\n[ \t]*$/u, ''));
                if (nextText && nextIsOnlySpacesAtEnd) {
                    nextText.remove();
                }
                template.remove();
                return;
            }

            if (prevText && prevIsOnlyIndentAtStart) {
                prevText.remove();
            }
            if (nextText && nextIsOnlySpacesAtEnd) {
                nextText.remove();
            }
        }

        template.remove();
    };

    const removeEmptyMultipleIssues = (
        wikitext: string,
    ): { code: string; changed: boolean; removed: number } => {
        const root = Parser.parse(wikitext);
        let removed = 0;

        for (const template of findTemplatesByTitle(root, ...MULTIPLE_ISSUES_ALIASES)) {
            if (!template.parentNode) {
                continue;
            }
            if (!isEmptyMultipleIssues(template)) {
                continue;
            }
            removeTemplateCleanly(template);
            removed++;
        }

        const code = root.toString();
        return {
            code,
            changed: removed > 0 && code !== wikitext,
            removed,
        };
    };

    const prepareEdit = (title: string, page: PageContent): EditTask | undefined => {
        const result = removeEmptyMultipleIssues(page.content);
        if (!result.changed) {
            return undefined;
        }
        return {
            title,
            text: result.code,
            baserevid: page.revid,
            removed: result.removed,
        };
    };

    const saveEdit = async (edit: EditTask): Promise<void> => {
        const { data } = await bot.edit({
            title: edit.title,
            text: edit.text,
            baserevid: edit.baserevid,
            summary: SUMMARY,
            nocreate: true,
        });
        if (data.edit?.result !== 'Success') {
            const errors = WikiSaikouError.extractMediaWikiApiErrors(data);
            throw errors.length > 0
                ? new MediaWikiApiError(errors)
                : new Error(`Edit failed: ${edit.title}`);
        }
        logger.success(
            `Removed ${pluralize(edit.removed, 'empty Multiple_issues template')} on ${edit.title}.`,
        );
    };

    await run(
        loginTarget,
        async () => {
            const pages = await bot.query.categoryMembers(CATEGORY, false, ['page'], [0]);
            if (pages.length === 0) {
                logger.info(`No pages found in ${CATEGORY}.`);
                return;
            }

            const pageContent = await bot.query.batchPages(pages, 500);
            const edits: EditTask[] = [];
            let skipped = 0;

            for (const title of pages) {
                const page = pageContent[title];
                if (!page) {
                    logger.warn(`Skipped missing page: ${title}.`);
                    skipped++;
                    continue;
                }
                const edit = prepareEdit(title, page);
                if (!edit) {
                    logger.warn(
                        `Skipped page with no removable empty Multiple_issues template: ${title}.`,
                    );
                    skipped++;
                    continue;
                }
                edits.push(edit);
            }

            logger.info(
                `Queried ${pluralize(pages.length, 'page')} in ${CATEGORY}: ${pluralize(edits.length, 'page')} to edit, ${pluralize(skipped, 'page')} skipped.`,
            );

            if (edits.length === 0) {
                return;
            }

            const limiter = createRateLimiter({ concurrency: 1, interval: 3000, intervalCap: 1 });
            let edited = 0;

            const settled = await Promise.allSettled(
                edits.map(async edit => {
                    const { title } = edit;
                    try {
                        await pRetry(
                            async attemptNumber => {
                                if (attemptNumber === 1) {
                                    await limiter.run(() => saveEdit(edit));
                                    edited++;
                                    return;
                                }
                                const current = (await bot.query.batchPages([title]))[title];
                                if (!current) {
                                    throw new Error(
                                        `Page disappeared during conflict retry: ${title}`,
                                    );
                                }
                                const retryEdit = prepareEdit(title, current);
                                if (!retryEdit) {
                                    logger.warn(
                                        `Skipped page after conflict retry (no removable empty Multiple_issues template): ${title}.`,
                                    );
                                    skipped++;
                                    return;
                                }
                                await limiter.run(() => saveEdit(retryEdit));
                                edited++;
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
                        logger.error(`Failed to update ${title}:`, error);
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
                    `Failed ${pluralize(failures.length, 'empty Multiple_issues edit')}.`,
                );
            }

            logger.success(
                `Completed: edited ${pluralize(edited, 'page')}, skipped ${pluralize(skipped, 'page')}.`,
            );
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
