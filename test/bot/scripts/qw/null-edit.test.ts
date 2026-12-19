import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

afterEach(() => {
    vi.unstubAllEnvs();
});

it('空编辑失败后停止，后续页面不写入', async () => {
    vi.stubEnv('CATEGORY', '测试分类');
    const { post, postWithToken } = runtime.stubs.qw;
    post.mockResolvedValueOnce({
        data: {
            query: {
                categorymembers: [{ title: '首个条目' }, { title: '后续条目' }],
            },
        },
    });
    postWithToken.mockRejectedValueOnce(new Error('Edit failed'));

    await import('@/bot/qw/null-edit');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ title: '首个条目', appendtext: '' });
});
