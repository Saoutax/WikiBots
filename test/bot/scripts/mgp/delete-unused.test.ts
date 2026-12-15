import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('不递归扩大未使用文件的删除范围', async () => {
    runtime.stubs.zh.post.mockResolvedValueOnce({
        data: {
            query: {
                pages: [{ revisions: [{ revid: 1, content: '{"categories":["Category:A"]}' }] }],
            },
        },
    });
    const { post, postWithToken } = runtime.stubs.cm;
    post.mockResolvedValueOnce({
        data: { query: { categorymembers: [{ ns: 6, title: 'File:X' }] } },
    })
        .mockResolvedValueOnce({ data: { query: { categorymembers: [] } } })
        .mockResolvedValueOnce({
            data: { query: { pages: [{ title: 'File:X', globalusage: [] }] } },
        });
    postWithToken.mockResolvedValueOnce({});
    await import('@/bot/mgp/delete-unused');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(post.mock.calls[0]?.[0]).toMatchObject({ cmtitle: 'Category:A', cmtype: 'file' });
    expect(postWithToken).toHaveBeenCalledExactlyOnceWith(
        'csrf',
        expect.objectContaining({ action: 'delete', title: 'File:X' }),
    );
});
