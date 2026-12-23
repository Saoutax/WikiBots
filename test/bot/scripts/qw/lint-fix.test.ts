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
                            { title: 'Page D' },
                            { title: 'Page E' },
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
                            {
                                title: 'Page D',
                                revisions: [{ content: 'Before <span/> after', revid: 13 }],
                            },
                            {
                                title: 'Page E',
                                revisions: [{ content: 'Before </br> after', revid: 14 }],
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
    expect(stub.postWithToken).toHaveBeenCalledTimes(4);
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
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'Page D',
            text: 'Before <span></span> after',
            baserevid: 13,
            summary: '[Bot] 自动修复：lint/invalid-self-closing-tag',
        }),
        { retry: 10, noCache: true },
    );
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'Page E',
            text: 'Before <br> after',
            baserevid: 14,
            summary: '[Bot] 自动修复：lint/closing-void-tag',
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

it('跳过受保护页、继续编辑其余页面并推进到实际查询截止时间', async () => {
    const stub = runtime.stubs.qw;
    const titles = ['Protected page', 'Editable page'];
    stub.post.mockImplementation((params: { list?: string; prop?: string }) => {
        if (params.list === 'recentchanges') {
            return Promise.resolve({
                data: { query: { recentchanges: titles.map(title => ({ title })) } },
            });
        }

        if (params.prop === 'revisions') {
            return Promise.resolve({
                data: {
                    query: {
                        pages: titles.map((title, index) => ({
                            title,
                            revisions: [
                                { content: '[https://example.com [[Foo]]]', revid: 10 + index },
                            ],
                        })),
                    },
                },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });
    stub.postWithToken
        .mockResolvedValueOnce({ data: { errors: [{ code: 'protectedpage' }] } })
        .mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/qw/lint-fix');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken.mock.calls.map(([, params]) => params)).toEqual([
        expect.objectContaining({ title: 'Protected page', baserevid: 10 }),
        expect.objectContaining({ title: 'Editable page', baserevid: 11 }),
    ]);
    expect(runtime.logger.warn).toHaveBeenCalledWith(
        'Skipped protected page: Protected page (protectedpage).',
    );
    expect(result.updates).toEqual([['lintFixQW', expect.any(String)]]);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({
            list: 'recentchanges',
            rcstart: result.updates[0]?.[1],
            rcend: runtime.timeData,
        }),
    );
});

it.each(['editconflict', 'permissiondenied', 'transport'])(
    '遇到 %s 仍抛错且不推进水位线',
    async code => {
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
        if (code === 'transport') {
            stub.postWithToken.mockRejectedValue(new Error('connection lost'));
        } else {
            stub.postWithToken.mockResolvedValue({ data: { error: { code } } });
        }

        await import('@/bot/qw/lint-fix');
        const result = await runtime.drain();

        expect(result.errors).toHaveLength(1);
        expect(result.updates).toEqual([]);
        expect(runtime.logger.warn).not.toHaveBeenCalled();
    },
);
