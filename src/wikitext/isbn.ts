import { parse as parseIsbn } from 'isbn3';
import Parser from 'wikiparser-node';
import { findTemplates } from './template';

/**
 * ISBN 规范化结果
 */
export interface IsbnNormaliseResult {
    /** 处理后的 Wikitext */
    code: string;
    /** 内容是否发生变化 */
    changed: boolean;
    /** 模板参数中规范化的 ISBN 数量 */
    templateNormalised: number;
    /** 替换或规范化的书源内链数量 */
    booksourceUpdated: number;
}

const TARGET_TEMPLATES = ['ISBN', 'ISBN2', 'ISBNT'] as const;
const MAX_ISBN_POSITIONAL_ARGS = 9;
const SPECIAL_NAMESPACE_ALIASES = new Set(['special', '特殊']);
const BOOKSOURCE_PAGE_ALIASES = new Set([
    'booksources',
    '网络书源',
    '網路書源',
    '網絡書源',
    '书籍来源',
    '書籍來源',
]);

const canonicaliseFragment = (value: string): string =>
    value
        .trim()
        .toLowerCase()
        .replaceAll(/[\s_]+/gu, '');

/**
 * 规范化单个有效 ISBN（保持原 ISBN-10 / ISBN-13 位数）
 *
 * 仅当输入为纯 ISBN 字符串且通过 isbn3 校验与组区号匹配时返回带连字符格式，
 * 无效、校验失败或包含额外字符时返回 null。
 */
const parseAndNormaliseIsbn = (raw: string): { formatted: string; isbn13: string } | null => {
    const trimmed = raw.trim();
    if (!/^[0-9][0-9 -]*[0-9Xx]$/u.test(trimmed)) {
        return null;
    }
    const parsed = parseIsbn(trimmed);
    if (!parsed) {
        return null;
    }
    return {
        formatted: parsed.isIsbn10 ? (parsed.isbn10h ?? parsed.isbn13h) : parsed.isbn13h,
        isbn13: parsed.isbn13,
    };
};

/**
 * 从书源内链目标中提取前缀（含命名空间与页面名）与书号部分
 *
 * 例如 `Special:BookSources/9787302511625` -> `{ prefix: 'Special:BookSources', rawIsbn: '9787302511625' }`
 */
const extractBooksourceTarget = (rawTarget: string): { prefix: string; rawIsbn: string } | null => {
    const trimmed = rawTarget.trim();
    const withoutLeadingColon = trimmed.startsWith(':') ? trimmed.slice(1).trim() : trimmed;
    const slashIndex = withoutLeadingColon.indexOf('/');
    if (slashIndex === -1) {
        return null;
    }

    const prefix = withoutLeadingColon.slice(0, slashIndex);
    const rawIsbn = withoutLeadingColon.slice(slashIndex + 1).trim();
    const colonIndex = prefix.indexOf(':');
    if (colonIndex === -1 || !rawIsbn) {
        return null;
    }

    const namespace = canonicaliseFragment(prefix.slice(0, colonIndex));
    const pageName = canonicaliseFragment(prefix.slice(colonIndex + 1));
    if (!SPECIAL_NAMESPACE_ALIASES.has(namespace) || !BOOKSOURCE_PAGE_ALIASES.has(pageName)) {
        return null;
    }

    return { prefix: prefix.trim(), rawIsbn };
};

/**
 * 判断显示文本是否为与目标书号等价的 ISBN 表达，并区分是否带 "ISBN " 前缀
 */
const classifyBooksourceLabel = (
    label: string,
    targetIsbn13: string,
): 'prefixed' | 'bare' | 'custom' => {
    const trimmed = label.trim();
    const prefixMatch = /^isbn\s+(.+)$/iu.exec(trimmed);
    const candidate = prefixMatch?.[1]?.trim() ?? trimmed;
    const parsed = parseAndNormaliseIsbn(candidate);
    if (!parsed || parsed.isbn13 !== targetIsbn13) {
        return 'custom';
    }
    return prefixMatch ? 'prefixed' : 'bare';
};

/**
 * 规范化 Wikitext 中的 ISBN 模板与书源内链
 *
 * - `{{ISBN}}` / `{{ISBN2}}` / `{{ISBNT}}`：规范化 1~9 位置参数中的有效 ISBN
 * - `[[Special:BookSources/...]]` / `[[特殊:网络书源/...]]`：
 *   - 无自定义文本或文本为 `ISBN <同书号>` -> `{{ISBN|<规范化ISBN>}}`
 *   - 文本为纯 `<同书号>` -> `{{ISBNT|<规范化ISBN>}}`
 *   - 其他自定义文本 -> 仅规范化链接目标中的书号
 * - 无效 ISBN、模板 `|isbn=` 参数、正文裸魔术字均跳过不修改
 *
 * @param wikitext - 原始 Wikitext
 * @returns 规范化结果与统计信息
 */
export const normaliseIsbnInWikitext = (wikitext: string): IsbnNormaliseResult => {
    const root = Parser.parse(wikitext);
    let templateNormalised = 0;
    let booksourceUpdated = 0;

    for (const template of findTemplates(root, ...TARGET_TEMPLATES)) {
        for (let i = 1; i <= MAX_ISBN_POSITIONAL_ARGS; i++) {
            const key = String(i);
            const arg = template.getArg(key);
            if (!arg) {
                continue;
            }
            const rawValue = arg.lastChild.toString();
            if (!rawValue) {
                continue;
            }
            const normalised = parseAndNormaliseIsbn(rawValue);
            if (!normalised || normalised.formatted === rawValue.trim()) {
                continue;
            }
            template.setValue(key, normalised.formatted);
            templateNormalised++;
        }
    }

    for (const link of root.querySelectorAll<Parser.LinkToken>('link')) {
        const rawTarget = link.childNodes[0]?.toString() ?? link.name;
        const hash = rawTarget.indexOf('#');
        const fragment = hash === -1 ? '' : rawTarget.slice(hash);
        const extracted = extractBooksourceTarget(
            hash === -1 ? rawTarget : rawTarget.slice(0, hash),
        );
        if (!extracted) {
            continue;
        }
        const normalised = parseAndNormaliseIsbn(extracted.rawIsbn);
        if (!normalised) {
            continue;
        }

        const hasCustomDisplay = link.length > 1;
        if (!fragment && !hasCustomDisplay) {
            link.replaceWith(`{{ISBN|${normalised.formatted}}}`);
            booksourceUpdated++;
            continue;
        }

        // 带锚点的链接不能转换为模板；保留标签中的注释等原始标记。
        const displayText = fragment ? '' : link.lastChild.toString();
        const labelKind = classifyBooksourceLabel(displayText, normalised.isbn13);
        if (labelKind === 'prefixed') {
            link.replaceWith(`{{ISBN|${normalised.formatted}}}`);
            booksourceUpdated++;
        } else if (labelKind === 'bare') {
            link.replaceWith(`{{ISBNT|${normalised.formatted}}}`);
            booksourceUpdated++;
        } else if (normalised.formatted !== extracted.rawIsbn) {
            link.setTarget(`${extracted.prefix}/${normalised.formatted}${fragment}`);
            booksourceUpdated++;
        }
    }

    const code = root.toString();
    return {
        code,
        changed: code !== wikitext,
        templateNormalised,
        booksourceUpdated,
    };
};
