import { describe, expect, it } from 'vitest';
import { normaliseIsbnInWikitext } from '@/wikitext';

describe('normaliseIsbnInWikitext', () => {
    it('规范化 {{ISBN}}、{{Isbn}}、{{ISBN2}}、{{ISBNT}} 的 1~9 位置参数并保持原位数', () => {
        const input = [
            '{{ISBN|9787302511625}}',
            '{{Isbn|0747532699|9781413304541|leadout=和}}',
            '{{ISBN2|4873113369}}',
            '{{ISBNT|978 7 302 51162 5|0747532699}}',
        ].join('\n');

        const result = normaliseIsbnInWikitext(input);

        expect(result.changed).toBe(true);
        expect(result.templateNormalised).toBe(6);
        expect(result.booksourceUpdated).toBe(0);
        expect(result.code).toBe(
            [
                '{{ISBN|978-7-302-51162-5}}',
                '{{Isbn|0-7475-3269-9|978-1-4133-0454-1|leadout=和}}',
                '{{ISBN2|4-87311-336-9}}',
                '{{ISBNT|978-7-302-51162-5|0-7475-3269-9}}',
            ].join('\n'),
        );
    });

    it('已规范化的 ISBN 不重复修改', () => {
        const input = '{{ISBN|978-7-302-51162-5|0-7475-3269-9}}';
        const result = normaliseIsbnInWikitext(input);

        expect(result.changed).toBe(false);
        expect(result.templateNormalised).toBe(0);
        expect(result.code).toBe(input);
    });

    it('跳过无效 ISBN、错误校验位与含额外文本的参数', () => {
        const input = [
            '{{ISBN|9787302511620}}', // 校验位错误
            '{{ISBN|精装 9787302511625}}', // 含额外文字
            '{{ISBN|not-an-isbn}}',
            '[[Special:BookSources/9787302511620]]', // 校验位错误
            '[[Special:BookSources/9771234567890]]', // 非 ISBN
        ].join('\n');

        const result = normaliseIsbnInWikitext(input);

        expect(result.changed).toBe(false);
        expect(result.templateNormalised).toBe(0);
        expect(result.booksourceUpdated).toBe(0);
        expect(result.code).toBe(input);
    });

    it('按显示文本规则处理 Special:BookSources / 特殊:网络书源 链接', () => {
        const input = [
            '[[Special:BookSources/9787302511625]]',
            '[[:Special:Book_Sources/0747532699|ISBN 0747532699]]',
            '[[特殊:网络书源/9781413304541|9781413304541]]',
            '[[特殊:网络书源/9787302511625|点此查书]]',
        ].join('\n');

        const result = normaliseIsbnInWikitext(input);

        expect(result.changed).toBe(true);
        expect(result.booksourceUpdated).toBe(4);
        expect(result.code).toBe(
            [
                '{{ISBN|978-7-302-51162-5}}',
                '{{ISBN|0-7475-3269-9}}',
                '{{ISBNT|978-1-4133-0454-1}}',
                '[[特殊:网络书源/978-7-302-51162-5|点此查书]]',
            ].join('\n'),
        );
    });

    it('不处理 |isbn= 具名参数、正文裸魔术字与 nowiki/注释内文本', () => {
        const input = [
            '{{Cite book|title=Test|isbn=9787302511625}}',
            'ISBN 9787302511625',
            '<nowiki>{{ISBN|9787302511625}}</nowiki>',
            '<!-- [[Special:BookSources/9787302511625]] -->',
        ].join('\n');

        const result = normaliseIsbnInWikitext(input);

        expect(result.changed).toBe(false);
        expect(result.templateNormalised).toBe(0);
        expect(result.booksourceUpdated).toBe(0);
        expect(result.code).toBe(input);
    });

    it('保留参数和显示文本中的注释及书源锚点', () => {
        const input = [
            '{{ISBN|9787302511625<!--保留-->}}',
            '[[Special:BookSources/9787302511625|9787302511625<!--保留-->]]',
            '[[Special:BookSources/9787302511625#页_1|书名]]',
            '[[Special:BookSources/9787302511625#页_2]]',
        ].join('\n');
        const expected = input.replaceAll('/9787302511625', '/978-7-302-51162-5');
        expect(normaliseIsbnInWikitext(input).code).toBe(expected);
        expect(normaliseIsbnInWikitext(expected).changed).toBe(false);
    });
});
