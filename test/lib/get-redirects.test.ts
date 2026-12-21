import { describe, expect, it } from 'vitest';
import { QueryOps } from '@/lib/query';
import { createApiStub } from '../helpers/api';

describe('QueryOps.getRedirects', () => {
    it('单标题自动转为数组并返回重定向页面', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    pages: [
                        {
                            title: 'Template:Foo',
                            redirects: [{ title: 'Template:F' }, { title: 'Template:Bar' }],
                        },
                    ],
                },
            },
        });

        const { getRedirects } = new QueryOps(api);
        const result = await getRedirects('Template:Foo', [10]);

        expect(post).toHaveBeenCalledTimes(1);
        expect(post.mock.calls[0]![0]).toEqual(
            expect.objectContaining({
                action: 'query',
                prop: 'redirects',
                titles: 'Template:Foo',
                rdprop: 'title',
                rdnamespace: '10',
                rdlimit: 'max',
            }),
        );
        expect(result).toEqual({
            'Template:Foo': ['Template:F', 'Template:Bar'],
        });
    });

    it('多标题合并请求并正确处理 rdcontinue 分页', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValueOnce({
            data: {
                query: {
                    pages: [
                        { title: 'Template:A', redirects: [{ title: 'Template:A1' }] },
                        { title: 'Template:B', redirects: [{ title: 'Template:B1' }] },
                    ],
                },
                continue: { rdcontinue: 'page|next' },
            },
        });
        post.mockResolvedValueOnce({
            data: {
                query: {
                    pages: [{ title: 'Template:A', redirects: [{ title: 'Template:A2' }] }],
                },
            },
        });

        const { getRedirects } = new QueryOps(api);
        const result = await getRedirects(['Template:A', 'Template:B']);

        expect(post).toHaveBeenCalledTimes(2);
        expect(post.mock.calls[0]![0]).toEqual(
            expect.objectContaining({
                titles: 'Template:A|Template:B',
                rdnamespace: '*',
                rdcontinue: undefined,
            }),
        );
        expect(post.mock.calls[1]![0]).toEqual(
            expect.objectContaining({
                rdcontinue: 'page|next',
            }),
        );
        expect(result).toEqual({
            'Template:A': ['Template:A1', 'Template:A2'],
            'Template:B': ['Template:B1'],
        });
    });

    it('无重定向页面返回空数组，missing 或 invalid 页面不写入结果', async () => {
        const { api, post } = createApiStub();
        post.mockResolvedValue({
            data: {
                query: {
                    pages: [
                        { title: 'Template:NoRedirects' },
                        { title: 'Template:Missing', missing: true },
                        { title: 'Template:Invalid', invalid: true },
                    ],
                },
            },
        });

        const { getRedirects } = new QueryOps(api);
        const result = await getRedirects([
            'Template:NoRedirects',
            'Template:Missing',
            'Template:Invalid',
        ]);

        expect(result).toEqual({
            'Template:NoRedirects': [],
        });
    });
});
