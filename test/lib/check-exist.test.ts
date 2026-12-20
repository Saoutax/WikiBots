import { describe, expect, it } from 'vitest';
import type { MwApiParams } from 'wiki-saikou';
import { PageOps } from '@/lib/page';
import { createApiStub, type MockFn } from '../helpers/api';

const titlesOf = (post: MockFn) => post.mock.calls.map(call => (call[0] as MwApiParams).titles);

describe('PageOps.checkExist', () => {
    it('空标题数组返回空对象且不发起请求', async () => {
        const { api, post } = createApiStub();

        const { checkExist } = new PageOps(api);
        const result = await checkExist([], { timeout: 0 });

        expect(result).toEqual({});
        expect(post).not.toHaveBeenCalled();
    });

    it('批量判断页面存在与不存在，并自动对输入去重', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    pages: [
                        { title: 'Foo', pageid: 1 },
                        { title: 'Bar', missing: true },
                    ],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['Foo', 'Bar', 'Foo'], { timeout: 0 });

        expect(result).toEqual({ Foo: true, Bar: false });
        expect(post).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenCalledWith({
            action: 'query',
            prop: 'info',
            titles: 'Foo|Bar',
        });
    });

    it('按 size 分组查询并合并结果', async () => {
        const { api, post } = createApiStub();
        post.mockImplementation((params: MwApiParams) => {
            const titles = (params.titles as string).split('|');
            return Promise.resolve({
                data: {
                    query: {
                        pages: titles.map(title =>
                            title === 'B' ? { title, missing: true } : { title, pageid: 1 },
                        ),
                    },
                },
            });
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['A', 'B', 'C'], { size: 2, limit: 1, timeout: 0 });

        expect(post).toHaveBeenCalledTimes(2);
        expect(titlesOf(post)).toEqual(['A|B', 'C']);
        expect(result).toEqual({ A: true, B: false, C: true });
    });

    it('通过 normalized 映射将结果回填至原始标题键', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    normalized: [{ from: 'foo_bar', to: 'Foo bar' }],
                    pages: [{ title: 'Foo bar', pageid: 1 }],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['foo_bar'], { timeout: 0 });

        expect(result).toEqual({ foo_bar: true });
        expect(post).toHaveBeenCalledWith({
            action: 'query',
            prop: 'info',
            titles: 'foo_bar',
        });
    });

    it('开启 convertTitles 时传递 converttitles 并解析繁简映射', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    converted: [{ from: '電腦', to: '电脑' }],
                    pages: [{ title: '电脑', pageid: 2 }],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['電腦'], { convertTitles: true, timeout: 0 });

        expect(result).toEqual({ 電腦: true });
        expect(post).toHaveBeenCalledWith({
            action: 'query',
            prop: 'info',
            titles: '電腦',
            converttitles: true,
        });
    });

    it('开启 redirects 时传递 redirects 并解析多跳重定向、断链重定向与重定向环', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    redirects: [
                        { from: 'A', to: 'B' },
                        { from: 'B', to: 'C' },
                        { from: 'Broken', to: 'MissingTarget' },
                        { from: 'Loop1', to: 'Loop2' },
                        { from: 'Loop2', to: 'Loop1' },
                    ],
                    pages: [
                        { title: 'C', pageid: 3 },
                        { title: 'MissingTarget', missing: true },
                        { title: 'Loop1', pageid: 4 },
                    ],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['A', 'Broken', 'Loop1'], {
            redirects: true,
            timeout: 0,
        });

        expect(result).toEqual({ A: true, Broken: false, Loop1: true });
        expect(post).toHaveBeenCalledWith({
            action: 'query',
            prop: 'info',
            titles: 'A|Broken|Loop1',
            redirects: true,
        });
    });

    it('同时开启 convertTitles 与 redirects 时按 normalized → converted → redirects 顺序解析', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    normalized: [{ from: '電腦_舊名', to: '電腦 舊名' }],
                    converted: [{ from: '電腦 舊名', to: '电脑 旧名' }],
                    redirects: [{ from: '电脑 旧名', to: '计算机' }],
                    pages: [{ title: '计算机', pageid: 5 }],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['電腦_舊名'], {
            convertTitles: true,
            redirects: true,
            timeout: 0,
        });

        expect(result).toEqual({ 電腦_舊名: true });
        expect(post).toHaveBeenCalledWith({
            action: 'query',
            prop: 'info',
            titles: '電腦_舊名',
            converttitles: true,
            redirects: true,
        });
    });

    it('invalid 标题与缺失页面跳过不写入结果，不影响同批有效标题', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    pages: [
                        { title: 'Valid', pageid: 1 },
                        { title: 'Missing', missing: true },
                        { title: '[', invalid: true },
                    ],
                },
            },
        });

        const { checkExist } = new PageOps(api);
        const result = await checkExist(['Valid', 'Missing', '[', 'Omitted'], { timeout: 0 });

        expect(result).toEqual({ Valid: true, Missing: false });
        expect(result['[']).toBeUndefined();
        expect(result.Omitted).toBeUndefined();
    });
});
