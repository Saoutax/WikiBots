import Parser from 'wikiparser-node';
import { removeExtraPipe } from './remove-extra-pipe';
import type { FixWikitextOptions, FixWikitextResult, LintRule } from './types';

const DEFAULT_RULES: readonly LintRule[] = [removeExtraPipe];

/**
 * 修复单页 Wikitext
 *
 * 只解析一次 AST，按顺序运行启用的规则，再序列化回文本。
 *
 * @param content - 页面原文
 * @param options - 规则列表与启停设置
 * @returns 修复后的文本、是否有净改动、实际生效的规则名
 */
const fixWikitext = (content: string, options: FixWikitextOptions = {}): FixWikitextResult => {
    const root = Parser.parse(content),
        disabled = new Set(options.disabledRules),
        appliedRules: string[] = [];

    for (const rule of options.rules ?? DEFAULT_RULES) {
        if (disabled.has(rule.name)) {
            continue;
        }
        if (rule.apply(root)) {
            appliedRules.push(rule.name);
        }
    }

    const text = root.toString(),
        changed = text !== content;
    return { text, changed, appliedRules: changed ? appliedRules : [] };
};

export { fixWikitext };
