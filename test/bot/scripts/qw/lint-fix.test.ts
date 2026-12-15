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

it('查询最近 1 天主命名空间更改并应用 lint 与 hygiene/redundant-link-pipe 规则修复后写回', async () => {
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
});

it('最近 1 天无更改时不查询页面内容也不编辑', async () => {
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
});
