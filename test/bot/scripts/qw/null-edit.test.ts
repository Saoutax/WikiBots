import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

const { main } = await import('#bot/qw/null-edit');

beforeEach(() => {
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

    await main();
    expect(runtime.result().errors).toHaveLength(1);
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ title: '首个条目', appendtext: '' });
});

it('分类为空时在查询前明确报错', async () => {
    vi.stubEnv('CATEGORY', '  ');
    await main();
    expect(runtime.errors).toEqual([new Error('Missing required environment variable: CATEGORY.')]);
    expect(runtime.stubs.qw.post).not.toHaveBeenCalled();
});
