import { isEqual } from 'es-toolkit';
import { z } from 'zod';
import { normalizeTitleKey, toTemplateTitle } from '@/wikitext';

const TEMPLATE_NS_PREFIX = /^(?:template|模板|範本):/iu;

const templateAliasesSchema = z.record(z.string(), z.array(z.string()));

type TemplateAliasesMap = z.infer<typeof templateAliasesSchema>;

interface MergeAliasesResult {
    next: TemplateAliasesMap;
    updated: string[];
    missing: string[];
    changed: boolean;
}

const compareCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 去除模板命名空间前缀（保留标题正文中可能包含的冒号）
 *
 * @param title - 模板标题（可带或不带 Template: 前缀）
 * @returns 不含模板命名空间前缀的模板名
 */
const stripTemplatePrefix = (title: string): string =>
    title.trim().replace(TEMPLATE_NS_PREFIX, '').trim();

/**
 * 构造稳定的模板别名列表：规范主名置顶，其余重定向去重后按码点排序
 *
 * @param canonical - 规范模板名
 * @param redirects - 指向该模板的重定向标题列表
 * @returns 规范主名与全部重定向组成的数组
 */
const buildAliasList = (canonical: string, redirects: readonly string[]): string[] => {
    const primary = canonical.trim();
    const uniqueRedirects = new Set<string>();

    for (const redirect of redirects) {
        const cleaned = stripTemplatePrefix(redirect);
        if (cleaned && cleaned !== primary) {
            uniqueRedirects.add(cleaned);
        }
    }

    return [primary, ...[...uniqueRedirects].toSorted(compareCodePoint)];
};

/**
 * 将站内拉取到的重定向结果合并回现有站点模板别名配置
 *
 * - 站内缺失（missing）的模板保留原有配置并在 `missing` 中报告
 * - 键按码点稳定排序，避免产生无意义 diff
 *
 * @param current - 当前 JSON 配置
 * @param fetched - `getRedirects` 返回的映射（键为 MediaWiki 规范化后的完整标题）
 * @returns 合并结果与变更明细
 */
const mergeSiteAliases = (
    current: TemplateAliasesMap,
    fetched: Readonly<Record<string, readonly string[]>>,
): MergeAliasesResult => {
    const fetchedIndex = new Map<string, readonly string[]>();

    for (const [title, redirects] of Object.entries(fetched)) {
        fetchedIndex.set(normalizeTitleKey(toTemplateTitle(stripTemplatePrefix(title))), redirects);
    }

    const next: TemplateAliasesMap = {};
    const updated: string[] = [];
    const missing: string[] = [];

    for (const canonical of Object.keys(current).toSorted(compareCodePoint)) {
        const existing = current[canonical] ?? [];
        const fetchedRedirects = fetchedIndex.get(normalizeTitleKey(toTemplateTitle(canonical)));

        if (fetchedRedirects === undefined) {
            missing.push(canonical);
            next[canonical] = existing;
            continue;
        }

        const built = buildAliasList(canonical, fetchedRedirects);
        next[canonical] = built;

        if (!isEqual(existing, built)) {
            updated.push(canonical);
        }
    }

    return {
        next,
        updated,
        missing,
        changed: updated.length > 0,
    };
};

export { buildAliasList, mergeSiteAliases, stripTemplatePrefix, templateAliasesSchema };
export type { MergeAliasesResult, TemplateAliasesMap };
