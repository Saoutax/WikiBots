import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('递归清理子分类的未使用文件，保留排除列表中的文件', async () => {
    runtime.stubs.zh.post.mockResolvedValueOnce({
        data: {
            query: {
                pages: [{ revisions: [{ revid: 1, content: '{"categories":["Category:A"]}' }] }],
            },
        },
    });
    const { post, postWithToken } = runtime.stubs.cm;
    post.mockResolvedValueOnce({
        data: { query: { categorymembers: [{ ns: 14, title: 'Category:B' }] } },
    })
        .mockResolvedValueOnce({
            data: {
                query: {
                    categorymembers: [
                        { ns: 6, title: 'File:X' },
                        { ns: 6, title: 'File:Y' },
                    ],
                },
            },
        })
        .mockResolvedValueOnce({
            data: { query: { categorymembers: [{ ns: 6, title: 'File:Y' }] } },
        })
        .mockResolvedValueOnce({
            data: {
                query: {
                    pages: [
                        { title: 'File:X', globalusage: [] },
                        { title: 'File:Y', globalusage: [] },
                    ],
                },
            },
        });
    postWithToken.mockResolvedValueOnce({});
    await import('@/bot/mgp/delete-unused');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(post.mock.calls[0]?.[0]).toMatchObject({ cmtitle: 'Category:A', cmtype: 'file|subcat' });
    expect(post.mock.calls[1]?.[0]).toMatchObject({ cmtitle: 'Category:B', cmtype: 'file|subcat' });
    expect(post.mock.calls[2]?.[0]).toMatchObject({
        cmtitle: 'Category:非链入使用的文件',
        cmtype: 'file',
    });
    expect(postWithToken).toHaveBeenCalledExactlyOnceWith(
        'csrf',
        expect.objectContaining({ action: 'delete', title: 'File:X' }),
    );
});
