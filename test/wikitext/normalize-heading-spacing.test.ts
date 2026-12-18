import { describe, expect, it } from 'vitest';
import { normalizeHeadingSpacing } from '@/wikitext/normalize-heading-spacing';

describe('normalizeHeadingSpacing', () => {
    it('仅修复二级标题前的间距，保留三级标题和标题后的空行', () => {
        expect(normalizeHeadingSpacing('前言\n== 讨论 ==\n\n正文\n=== 回复 ===\n\n回复')).toBe(
            '前言\n\n== 讨论 ==\n\n正文\n=== 回复 ===\n\n回复',
        );
    });

    it('定位二级标题时保留原文的 CRLF 换行', () => {
        expect(normalizeHeadingSpacing('前言\r\n\r\n\r\n== 讨论 ==\r\n\r\n正文')).toBe(
            '前言\r\n\r\n== 讨论 ==\r\n\r\n正文',
        );
    });

    it('二级标题前保留且仅保留一个空行', () => {
        expect(normalizeHeadingSpacing('前言\n\n\n== 甲 ==\n内容\n== 乙 ==\n')).toBe(
            '前言\n\n== 甲 ==\n内容\n\n== 乙 ==\n',
        );
    });

    it('首个二级标题位于开头时不添加空行', () => {
        expect(normalizeHeadingSpacing('== 甲 ==\n内容')).toBe('== 甲 ==\n内容');
    });

    it('没有二级标题时原样返回', () => {
        expect(normalizeHeadingSpacing('只有正文\n')).toBe('只有正文\n');
    });
});
