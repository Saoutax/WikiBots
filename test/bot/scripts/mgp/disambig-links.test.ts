import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('剔除消歧义页互链并按首字母区间分组输出报告', async () => {
    const { post, postWithToken } = runtime.stubs.zh;
    post.mockResolvedValueOnce({
        data: {
            query: {
                categorymembers: [{ title: 'Alpha' }, { title: 'Beta' }],
            },
        },
    }).mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    { title: 'Alpha', linkshere: [{ title: 'Beta' }, { title: '条目一' }] },
                    { title: 'Beta', linkshere: [{ title: 'Alpha' }] },
                ],
            },
        },
    });
    postWithToken.mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/mgp/disambig-links');
    expect((await runtime.drain()).errors).toEqual([]);

    expect(postWithToken).toHaveBeenCalledTimes(1);
    const edit = postWithToken.mock.calls[0]?.[1] as { title: string; text: string };
    expect(edit.title).toBe('萌娘百科:疑似链入消歧义页面的条目/A-C');
    expect(edit.text).toContain('| [[Alpha]] || [[条目一]]');
    expect(edit.text).not.toContain('[[Beta]]');
});
