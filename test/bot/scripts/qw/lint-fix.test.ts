import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

it('基于水位线查询主命名空间更改并应用 lint 与 hygiene/redundant-link-pipe 规则修复后推进水位线', async () => {
    const stub = runtime.stubs.qw;

    stub.post.mockImplementation((params: { list?: string; prop?: string }) => {
        if (params.list === 'recentchanges') {
            return Promise.resolve({
                data: {
                    query: {
                        recentchanges: [
                            { title: 'Page A' },
                            { title: 'Page B' },
                            { title: 'Page C' },
                            { title: 'Page A' },
                        ],
                    },
                },
            });
        }

        if (params.prop === 'revisions') {
            return Promise.resolve({
                data: {
                    query: {
                        pages: [
                            {
                                title: 'Page A',
                                revisions: [
                                    { content: '[https://example.com [[Foo]]]', revid: 10 },
                                ],
                            },
                            {
                                title: 'Page B',
                                // 触发 hygiene/redundant-link-pipe，同时保留 style（行尾空格）不被修改
                                revisions: [
                                    {
                                        content: '[[Foo|Foo]] <poem>[[Foo|Foo]]</poem>   \n',
                                        revid: 11,
                                    },
                                ],
                            },
                            {
                                title: 'Page C',
                                // 仅包含 style（行尾空格）问题，不应被修改
                                revisions: [{ content: 'Hello   \n', revid: 12 }],
                            },
                        ],
                    },
                },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });
    stub.postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await import('@/bot/qw/lint-fix');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({
            list: 'recentchanges',
            rcnamespace: 0,
            rctype: 'edit|new',
            rctoponly: true,
            rcend: runtime.timeData,
        }),
    );
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'Page A',
            text: '[https://example.com Foo]',
            baserevid: 10,
            summary: expect.stringContaining('lint/wikilink-in-extlink'),
        }),
        { retry: 10, noCache: true },
    );
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'Page B',
            text: '[[Foo]] <poem>[[Foo|Foo]]</poem>   \n',
            baserevid: 11,
            summary: expect.stringContaining('hygiene/redundant-link-pipe'),
        }),
        { retry: 10, noCache: true },
    );
    expect(result.updates).toEqual([['lintFixQW', expect.any(String)]]);
});

it('窗口内无更改时不查询页面内容也不编辑，但仍推进水位线', async () => {
    const stub = runtime.stubs.qw;

    stub.post.mockImplementation((params: { list?: string }) => {
        if (params.list === 'recentchanges') {
            return Promise.resolve({
                data: { query: { recentchanges: [] } },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });

    await import('@/bot/qw/lint-fix');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(result.updates).toEqual([['lintFixQW', expect.any(String)]]);
});

it('编辑失败时抛错中断且不推进水位线', async () => {
    const stub = runtime.stubs.qw;

    stub.post.mockImplementation((params: { list?: string; prop?: string }) => {
        if (params.list === 'recentchanges') {
            return Promise.resolve({
                data: { query: { recentchanges: [{ title: 'Page A' }] } },
            });
        }

        if (params.prop === 'revisions') {
            return Promise.resolve({
                data: {
                    query: {
                        pages: [
                            {
                                title: 'Page A',
                                revisions: [
                                    { content: '[https://example.com [[Foo]]]', revid: 10 },
                                ],
                            },
                        ],
                    },
                },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });
    stub.postWithToken.mockRejectedValue(new Error('editconflict'));

    await import('@/bot/qw/lint-fix');
    const result = await runtime.drain();

    expect(result.errors).toHaveLength(1);
    expect(result.updates).toEqual([]);
});
