import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-05T00:00:00.000Z'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('查询最近 1 天主命名空间更改并规范化 ISBN 模板与书源链接', async () => {
    runtime.timeData = undefined;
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
            rcstart: '2026-01-05T00:00:00.000Z',
            rcend: '2026-01-04T00:00:00.000Z',
        }),
    );
    expect(result.updates).toEqual([['isbnNormaliseQW', '2026-01-05T00:00:00.000Z']]);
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

it('延迟运行从上次水位继续，空窗口也更新水位', async () => {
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
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({
            rcstart: '2026-01-05T00:00:00.000Z',
            rcend: '2026-01-01T00:00:00.000Z',
        }),
    );
    expect(result.updates).toEqual([['isbnNormaliseQW', '2026-01-05T00:00:00.000Z']]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

it('等待全部编辑结束后汇总失败，不推进水位', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stub = runtime.stubs.qw;
    const titles = [{ title: 'A' }, { title: 'B' }];
    stub.post
        .mockResolvedValueOnce({ data: { query: { recentchanges: titles } } })
        .mockResolvedValueOnce({
            data: {
                query: {
                    pages: titles.map(({ title }) => ({
                        title,
                        revisions: [{ content: '{{ISBN|9787302511625}}', revid: 100 }],
                    })),
                },
            },
        });
    stub.postWithToken
        .mockRejectedValueOnce(new Error('editconflict'))
        .mockResolvedValueOnce({ data: { edit: { result: 'Failure' } } });
    await import('@/bot/qw/isbn-normalise');
    const result = await runtime.drain();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toBeInstanceOf(AggregateError);
    expect(result.errors[0]).toHaveProperty('errors.length', 2);
    expect(result.updates).toEqual([]);
});

const revisions = (content: string, revid: number) => ({
    data: { query: { pages: [{ title: 'A', revisions: [{ content, revid }] }] } },
});

it('遇到编辑冲突时仅重试一次，基于最新版本重新计算', async () => {
    const stub = runtime.stubs.qw;
    stub.post
        .mockResolvedValueOnce({ data: { query: { recentchanges: [{ title: 'A' }] } } })
        .mockResolvedValueOnce(revisions('{{ISBN|9787302511625}}', 100))
        .mockResolvedValueOnce(revisions('新内容 {{ISBN|9787302511625}}', 101));
    stub.postWithToken
        .mockResolvedValueOnce({
            data: { errors: [{ code: 'editconflict', text: 'Edit conflict' }] },
        })
        .mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/qw/isbn-normalise');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(result.updates).toHaveLength(1);
    expect(stub.post).toHaveBeenCalledTimes(3);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);
    expect(stub.postWithToken).toHaveBeenNthCalledWith(
        2,
        'csrf',
        expect.objectContaining({
            title: 'A',
            text: '新内容 {{ISBN|978-7-302-51162-5}}',
            baserevid: 101,
            nocreate: true,
        }),
        { retry: 10, noCache: true },
    );
});
