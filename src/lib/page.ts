import { chunk } from 'es-toolkit';
import pMap from 'p-map';
import type { InfoPage, QueryPage } from 'types-mediawiki-response';
import type { z } from 'zod';
import { createRateLimiter } from '@/infra';
import { BaseApi } from './base';
import { splitAndJoin } from './split-and-join';
import type { CheckExistOptions, PageContent } from './types';

interface QueryTitleMapping {
    from: string;
    to: string;
}

interface CheckExistQueryResult {
    normalized?: QueryTitleMapping[];
    converted?: QueryTitleMapping[];
    redirects?: QueryTitleMapping[];
    pages?: InfoPage[];
}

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
 * 单页读取与存在性/重定向检查操作
 */
class PageOps extends BaseApi {
    /**
     * 批量检查目标页面是否存在
     *
     * 返回对象的键为调用方传入的原始标题，值为是否存在的布尔值。
     * 若标题无效（invalid）或响应中缺失对应页面，则不写入该键（读取结果为 undefined）。
     *
     * @param titles - 页面标题数组
     * @param options - 查询与限速选项
     * @returns 键为原始页面标题、值为存在性的映射对象
     */
    checkExist = async (
        titles: readonly string[],
        options: CheckExistOptions = {},
    ): Promise<Record<string, boolean>> => {
        const uniqueTitles = [...new Set(titles)];
        if (uniqueTitles.length === 0) {
            return {};
        }

        const {
            convertTitles = false,
            redirects = false,
            size = 500,
            limit = 5,
            timeout = 3000,
        } = options;

        const result: Record<string, boolean> = {};
        const limiter = createRateLimiter({
            concurrency: limit,
            interval: timeout,
            intervalCap: limit,
        });

        await limiter.map(chunk(uniqueTitles, size), async group => {
            const { query } = await this.queryData<CheckExistQueryResult>({
                action: 'query',
                prop: 'info',
                titles: group.join('|'),
                ...(convertTitles ? { converttitles: true } : {}),
                ...(redirects ? { redirects: true } : {}),
            });

            const normalized = toMapping(query?.normalized);
            const converted = toMapping(query?.converted);
            const redirectMap = toMapping(query?.redirects);
            const pageStates = new Map<string, boolean>();

            for (const page of query?.pages ?? []) {
                if (!page.title || 'invalid' in page) {
                    continue;
                }
                pageStates.set(page.title, !page.missing);
            }

            for (const title of group) {
                const resolved = resolveTitle(title, normalized, converted, redirectMap);
                if (pageStates.has(resolved)) {
                    result[title] = pageStates.get(resolved)!;
                }
            }
        });

        return result;
    };

    /**
     * 检查页面是否为重定向页面
     * @param titles - 页面标题数组
     * @param size - 分组页面个数，默认为 500
     * @param limit - 并发数量，默认为 5
     * @returns - 键为页面名，值为重定向结果
     */
    checkRedirect = async (
        titles: string[],
        size = 500,
        limit = 5,
    ): Promise<Record<string, boolean>> => {
        const result: Record<string, boolean> = {};

        await pMap(
            splitAndJoin(titles, size),
            async group => {
                const pages = await this.queryPages<InfoPage>({
                    action: 'query',
                    prop: 'info',
                    titles: group,
                });
                pages.forEach(page => {
                    if (page.title) {
                        result[page.title] = Object.hasOwn(page, 'redirect');
                    }
                });
            },
            { concurrency: limit },
        );

        return result;
    };

    /**
     * 获取页面内容与版本号
     * @param title - 页面标题
     * @returns 页面内容与版本号
     */
    getContent = async (title: string): Promise<PageContent> => {
        const pages = await this.queryPages<QueryPage<'revisions'>>({
            action: 'query',
            prop: 'revisions',
            rvprop: 'content|ids',
            titles: title,
        });
        const page = pages[0];
        const revision = page?.revisions?.[0];
        if (revision?.content === undefined || revision.revid === undefined) {
            throw new Error(`Failed to get content of ${title}: ${JSON.stringify(page ?? pages)}`);
        }
        return { content: revision.content, revid: revision.revid };
    };

    /**
     * 获取页面 JSON 内容，可选传入 Zod schema 进行运行时校验
     * @param title - 页面标题
     * @param schema - 可选的 Zod 校验模式
     * @returns 解析后的 JSON
     */
    getJson = async <T = object>(title: string, schema?: z.ZodType<T>): Promise<T> => {
        const { content } = await this.getContent(title);
        const parsed: unknown = JSON.parse(content);
        return schema ? schema.parse(parsed) : (parsed as T);
    };
}

export { PageOps };
