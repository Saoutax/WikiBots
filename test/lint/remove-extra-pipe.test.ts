import { describe, expect, it } from 'vitest';
import Parser from 'wikiparser-node';
import { removeExtraPipe } from '@/lint/remove-extra-pipe';

interface RuleResult {
    text: string;
    changed: boolean;
}

const applyRule = (source: string): RuleResult => {
    const root = Parser.parse(source),
        changed = removeExtraPipe.apply(root);
    return { text: root.toString(), changed };
};

describe('removeExtraPipe', () => {
    it('去除同目标链接的多余管道符', () => {
        expect(applyRule('[[Foo|Foo]]')).toEqual({ text: '[[Foo]]', changed: true });
    });

    it('一次修复页面内所有多余管道符', () => {
        expect(applyRule('[[Foo|Foo]]和[[Bar|Bar]]')).toEqual({
            text: '[[Foo]]和[[Bar]]',
            changed: true,
        });
    });

    it('模板参数中的内链同样修复', () => {
        expect(applyRule('{{T|[[Foo|Foo]]}}')).toEqual({
            text: '{{T|[[Foo]]}}',
            changed: true,
        });
    });

    it('没有管道符的内链不修改', () => {
        expect(applyRule('[[Foo]]')).toEqual({ text: '[[Foo]]', changed: false });
    });

    it('显示文本与目标不同时不修改', () => {
        expect(applyRule('[[Foo|Bar]]')).toEqual({ text: '[[Foo|Bar]]', changed: false });
    });

    it.each([
        ['目标带锚点', '[[Foo#bar|Foo]]'],
        ['显示文本带锚点', '[[Foo|Foo#bar]]'],
        ['目标与显示文本都带锚点', '[[Foo#bar|Foo#bar]]'],
    ])('%s 时不修改', (_case, source) => {
        expect(applyRule(source)).toEqual({ text: source, changed: false });
    });

    it('nowiki 中的内链不修改', () => {
        const source = '<nowiki>[[Foo|Foo]]</nowiki>';

        expect(applyRule(source)).toEqual({ text: source, changed: false });
    });

    it.each([
        ['无属性', '<code>[[Foo|Foo]]</code>', '<code>[[Foo]]</code>'],
        ['带属性', '<code class="x">[[Foo|Foo]]</code>', '<code class="x">[[Foo]]</code>'],
        ['嵌套标签', '<code><span>[[Foo|Foo]]</span></code>', '<code><span>[[Foo]]</span></code>'],
    ])('code %s 中的内链照常修复', (_case, source, expected) => {
        expect(applyRule(source)).toEqual({ text: expected, changed: true });
    });

    it('code 内外的链接都照常修复', () => {
        expect(applyRule('<code>[[Foo|Foo]]</code> [[Bar|Bar]]')).toEqual({
            text: '<code>[[Foo]]</code> [[Bar]]',
            changed: true,
        });
    });

    it.each([
        ['文件链接', '[[File:Example.jpg|thumb|Example.jpg]]'],
        ['分类链接', '[[Category:Foo|Foo]]'],
        ['空显示文本', '[[Foo|]]'],
        ['带格式的显示文本', "[[Foo|''Foo'']]"],
    ])('%s 不修改', (_case, source) => {
        expect(applyRule(source)).toEqual({ text: source, changed: false });
    });
});
