import { describe, expect, it, vi } from 'vitest';
import Parser from 'wikiparser-node';
import { fixWikitext } from '@/lint/fix-wikitext';
import { removeExtraPipe } from '@/lint/remove-extra-pipe';
import type { LintRule } from '@/lint/types';

const appendRule = (name: string, text: string): LintRule => ({
    name,
    apply(root) {
        root.append(text);
        return true;
    },
});

describe('fixWikitext', () => {
    it('默认运行内置规则并返回净改动', () => {
        expect(fixWikitext('[[Foo|Foo]]')).toEqual({
            text: '[[Foo]]',
            changed: true,
            appliedRules: ['removeExtraPipe'],
        });
    });

    it('没有改动时返回原文和空规则列表', () => {
        expect(fixWikitext('[[Foo]]')).toEqual({
            text: '[[Foo]]',
            changed: false,
            appliedRules: [],
        });
    });

    it('按 name 禁用规则', () => {
        expect(fixWikitext('[[Foo|Foo]]', { disabledRules: ['removeExtraPipe'] })).toEqual({
            text: '[[Foo|Foo]]',
            changed: false,
            appliedRules: [],
        });
    });

    it('rules 为空时不运行任何规则', () => {
        expect(fixWikitext('[[Foo|Foo]]', { rules: [] })).toEqual({
            text: '[[Foo|Foo]]',
            changed: false,
            appliedRules: [],
        });
    });

    it('多规则按数组顺序串联并报告生效规则', () => {
        expect(
            fixWikitext('[[Foo|Foo]]', {
                rules: [removeExtraPipe, appendRule('appendX', 'X')],
            }),
        ).toEqual({
            text: '[[Foo]]X',
            changed: true,
            appliedRules: ['removeExtraPipe', 'appendX'],
        });
    });

    it('规则报告修改但文本未变时 changed 为 false', () => {
        const rule: LintRule = {
            name: 'noop',
            apply: () => true,
        };

        expect(fixWikitext('abc', { rules: [rule] })).toEqual({
            text: 'abc',
            changed: false,
            appliedRules: [],
        });
    });

    it('只解析一次 AST，并按顺序执行规则', () => {
        const parse = vi.spyOn(Parser, 'parse'),
            calls: string[] = [],
            rule = (name: string): LintRule => ({
                name,
                apply() {
                    calls.push(name);
                    return false;
                },
            });

        fixWikitext('x', { rules: [rule('first'), rule('second')] });

        expect(parse).toHaveBeenCalledTimes(1);
        expect(calls).toEqual(['first', 'second']);
    });

    it('空页面保持不变', () => {
        expect(fixWikitext('')).toEqual({ text: '', changed: false, appliedRules: [] });
    });
});
