import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

const mockSources = (content: string): void => {
    const { post: zhPost } = runtime.stubs.zh;

    zhPost
        .mockResolvedValueOnce({
            data: { query: { recentchanges: [{ title: '条目A' }] } },
        })
        .mockResolvedValueOnce({
            data: {
                query: {
                    pages: [
                        {
                            revisions: [
                                {
                                    revid: 1,
                                    content: JSON.stringify({
                                        excludeCategory: [],
                                        excludePrefix: [],
                                        excludeTitle: [],
                                        excludeFile: ['File:Ignored.png'],
                                    }),
                                },
                            ],
                        },
                    ],
                },
            },
        })
        .mockResolvedValueOnce({
            data: {
                query: {
                    pages: [
                        {
                            title: '条目A',
                            revisions: [
                                {
                                    revid: 2,
                                    content,
                                },
                            ],
                        },
                    ],
                },
            },
        });
};

it('提取 filepath 与外链图片并批量查询分类后添加标记', async () => {
    const { post: cmPost, postWithToken: cmPostWithToken } = runtime.stubs.cm;
    mockSources(
        [
            '{{filepath:Sample.png}}',
            '{{filepath:Ignored.png}}',
            'https://img.moegirl.org.cn/common/a/ab/Photo.jpg',
            '<nowiki>{{filepath:InNowiki.png}}</nowiki>',
        ].join('\n'),
    );

    cmPost.mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    { title: 'File:Sample.png', categories: [] },
                    {
                        title: 'File:Photo.jpg',
                        categories: [{ title: 'Category:非链入使用的文件' }],
                    },
                ],
            },
        },
    });
    cmPostWithToken.mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/mgp/mark-img');
    expect((await runtime.drain()).errors).toEqual([]);

    expect(cmPost).toHaveBeenCalledTimes(1);
    expect(cmPostWithToken).toHaveBeenCalledTimes(1);
    expect(cmPostWithToken.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({
            title: 'File:Sample.png',
            appendtext: '\n{{非链入使用|[[zhmoe:条目A]]}}',
        }),
    );
    expect(runtime.timeDataUpdates).toHaveLength(1);
});

it('按 API 规范化结果关联来源，并且只为同一文件添加一次标记', async () => {
    mockSources('{{filepath:foo_bar.png}}\n{{filepath:Foo_bar.png}}');
    const { post, postWithToken } = runtime.stubs.cm;
    post.mockResolvedValueOnce({
        data: {
            query: {
                normalized: [
                    { from: 'File:foo_bar.png', to: 'File:Foo bar.png' },
                    { from: 'File:Foo_bar.png', to: 'File:Foo bar.png' },
                ],
                pages: [{ title: 'File:Foo bar.png' }, { title: 'File:Unrelated.png' }],
            },
        },
    });
    postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await import('@/bot/mgp/mark-img');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({
        title: 'File:Foo bar.png',
        appendtext: '\n{{非链入使用|[[zhmoe:条目A]]}}',
    });
});

it('跟随分类续页，只标记所有响应中都缺少目标分类的文件', async () => {
    mockSources('{{filepath:Already.png}}\n{{filepath:Unmarked.png}}');
    const { post, postWithToken } = runtime.stubs.cm;
    const cursor = { continue: '-||', clcontinue: '42|非链入使用的文件' };
    post.mockResolvedValueOnce({
        data: {
            continue: cursor,
            query: {
                pages: [{ title: 'File:Already.png' }, { title: 'File:Unmarked.png' }],
            },
        },
    }).mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    {
                        title: 'File:Already.png',
                        categories: [{ title: 'Category:非链入使用的文件' }],
                    },
                ],
            },
        },
    });
    postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await import('@/bot/mgp/mark-img');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ ...cursor, clcategories: 'Category:非链入使用的文件' }),
    );
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ title: 'File:Unmarked.png' });
    expect(runtime.timeDataUpdates).toHaveLength(1);
});
