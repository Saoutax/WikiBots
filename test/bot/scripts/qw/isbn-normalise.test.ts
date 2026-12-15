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

it('查询最近 1 天主命名空间更改并规范化 ISBN 模板与书源链接', async () => {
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
                                    {
                                        content:
                                            '{{ISBN|9787302511625}} [[Special:BookSources/0747532699]]',
                                        revid: 100,
                                    },
                                ],
                            },
                            {
                                title: 'Page B',
                                revisions: [
                                    {
                                        content: '{{ISBNT|9781413304541}}',
                                        revid: 101,
                                    },
                                ],
                            },
                            {
                                title: 'Page C',
                                revisions: [
                                    {
                                        content: '{{Cite book|isbn=9787302511625}}',
                                        revid: 102,
                                    },
                                ],
                            },
                        ],
                    },
                },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });
    stub.postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await import('@/bot/qw/isbn-normalise');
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
            text: '{{ISBN|978-7-302-51162-5}} {{ISBN|0-7475-3269-9}}',
            baserevid: 100,
            summary: '[Bot] 规范化书源链接、规范化 ISBN 模板格式',
        }),
        { retry: 10, noCache: true },
    );
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'Page B',
            text: '{{ISBNT|978-1-4133-0454-1}}',
            baserevid: 101,
            summary: '[Bot] 规范化 ISBN 模板格式',
        }),
        { retry: 10, noCache: true },
    );
});

it('最近 1 天无更改时不查询页面内容也不编辑', async () => {
    const stub = runtime.stubs.qw;

    stub.post.mockResolvedValue({
        data: {
            query: {
                recentchanges: [],
            },
        },
    });

    await import('@/bot/qw/isbn-normalise');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken).not.toHaveBeenCalled();
});
