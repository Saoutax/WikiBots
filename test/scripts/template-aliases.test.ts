import { describe, expect, it } from 'vitest';
import Parser from 'wikiparser-node';
import { findTemplatesByTitle, toTemplateTitle } from '@/wikitext';
import {
    buildAliasList,
    mergeSiteAliases,
    stripTemplatePrefix,
    templateAliasesSchema,
} from '../../scripts/lib/template-aliases';

describe('scripts/lib/template-aliases', () => {
    describe('stripTemplatePrefix & toTemplateTitle', () => {
        it('去除英文与中文本地化模板命名空间前缀并保留标题内部冒号', () => {
            expect(stripTemplatePrefix('Template:Multiple issues')).toBe('Multiple issues');
            expect(stripTemplatePrefix('template:CopyvioEntry')).toBe('CopyvioEntry');
            expect(stripTemplatePrefix('模板:移动至')).toBe('移动至');
            expect(stripTemplatePrefix('範本:存檔至')).toBe('存檔至');
            expect(stripTemplatePrefix('Template:Qiuwen talk:侵权提报/Preload2/CopyvioEntry')).toBe(
                'Qiuwen talk:侵权提报/Preload2/CopyvioEntry',
            );
            expect(stripTemplatePrefix('Qiuwen:侵权提报/Preload2/CopyvioEntry')).toBe(
                'Qiuwen:侵权提报/Preload2/CopyvioEntry',
            );
        });

        it('toTemplateTitle 统一拼接 Template: 前缀', () => {
            expect(toTemplateTitle('Multiple issues')).toBe('Template:Multiple issues');
            expect(toTemplateTitle('Template:Multiple issues')).toBe(
                'Template:Template:Multiple issues',
            );
        });
    });

    describe('buildAliasList', () => {
        it('规范主名置顶，其余重定向去重并按码点稳定排序', () => {
            expect(
                buildAliasList('Multiple issues', [
                    'Template:问题条目',
                    'Template:Mi',
                    'Template:Article issues',
                    'Template:Multiple issues',
                    'Template:Mi',
                ]),
            ).toEqual(['Multiple issues', 'Article issues', 'Mi', '问题条目']);
        });

        it('保留大小写不同但站内独立的重定向页', () => {
            expect(
                buildAliasList('Internal link helper/en', ['Template:Le', 'Template:LE']),
            ).toEqual(['Internal link helper/en', 'LE', 'Le']);
        });
    });

    describe('mergeSiteAliases', () => {
        it('合并新增与移除的重定向，并保留站内 missing 模板原值', () => {
            const current = {
                'Multiple issues': ['Multiple issues', 'OldAlias'],
                DeletedTemplate: ['DeletedTemplate', 'Legacy'],
                Status: ['Status'],
            };

            const fetched = {
                'Template:Multiple issues': ['Template:Mi', 'Template:Article issues'],
                'Template:Status': [],
            };

            const result = mergeSiteAliases(current, fetched);

            expect(result.changed).toBe(true);
            expect(result.updated).toEqual(['Multiple issues']);
            expect(result.missing).toEqual(['DeletedTemplate']);
            expect(result.next).toEqual({
                DeletedTemplate: ['DeletedTemplate', 'Legacy'],
                'Multiple issues': ['Multiple issues', 'Article issues', 'Mi'],
                Status: ['Status'],
            });
        });

        it('兼容站内规范化后的标题（下划线和首字母差异）并在无变化时标记 changed=false', () => {
            const current = {
                'find sources': ['find sources', 'findsources'],
            };
            const fetched = {
                'Template:Find_sources': ['Template:findsources'],
            };

            const result = mergeSiteAliases(current, fetched);

            expect(result.changed).toBe(false);
            expect(result.updated).toEqual([]);
            expect(result.missing).toEqual([]);
            expect(result.next).toEqual({
                'find sources': ['find sources', 'findsources'],
            });
        });

        it('分别合并首字母之后大小写不同的模板', () => {
            const result = mergeSiteAliases(
                { Foo: ['Foo'], FOO: ['FOO'] },
                { 'Template:Foo': ['Template:Alias1'], 'Template:FOO': ['模板:Alias2'] },
            );

            expect(result.next).toEqual({ Foo: ['Foo', 'Alias1'], FOO: ['FOO', 'Alias2'] });
            expect(result.missing).toEqual([]);
        });

        it('含命名空间前缀的别名仍只匹配模板命名空间内的完整标题', () => {
            const { next } = mergeSiteAliases(
                { Status: ['Status'] },
                {
                    'Template:Status': ['Template:User:StatusAlias', 'Template:Template:Status'],
                },
            );
            const root = Parser.parse(
                '{{User:StatusAlias|done}}{{Template:User:StatusAlias|处理中}}{{Template:Template:Status}}',
            );

            expect(next.Status).toEqual(['Status', 'Template:Status', 'User:StatusAlias']);
            expect(findTemplatesByTitle(root, ...next.Status!).map(String)).toEqual([
                '{{Template:User:StatusAlias|处理中}}',
                '{{Template:Template:Status}}',
            ]);
        });
    });

    describe('templateAliasesSchema', () => {
        it('校验合法配置并拒绝非法结构', () => {
            expect(templateAliasesSchema.parse({ Foo: ['Foo', 'Bar'] })).toEqual({
                Foo: ['Foo', 'Bar'],
            });
            expect(() => templateAliasesSchema.parse({ Foo: 'Bar' })).toThrow(/expected array/iu);
        });
    });
});
