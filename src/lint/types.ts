import type { Token } from 'wikiparser-node';

interface LintRule {
    /** 稳定唯一的规则名，用于启停与结果报告 */
    readonly name: string;
    /**
     * 就地修改 AST
     *
     * @param root - 单页解析后的根节点
     * @returns 是否发生了修改
     */
    apply(root: Token): boolean;
}

interface FixWikitextOptions {
    /** 完整规则列表，按数组顺序执行；省略时使用内置规则 */
    readonly rules?: readonly LintRule[];
    /** 按 name 禁用规则 */
    readonly disabledRules?: readonly string[];
}

interface FixWikitextResult {
    readonly text: string;
    /** 与输入的文本是否不同，沿用旧 bot 的 text !== content 判定 */
    readonly changed: boolean;
    /** 实际生效的规则名，按执行顺序；无净改动时为空数组 */
    readonly appliedRules: readonly string[];
}

export type { FixWikitextOptions, FixWikitextResult, LintRule };
