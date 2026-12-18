import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('限速修复普通双重重定向与分类双重重定向', async () => {
    const { post, postWithToken } = runtime.stubs.vjp;
    post.mockResolvedValueOnce({
        data: {
            query: {
                querypage: {
                    results: [
                        { title: '旧条目', databaseResult: { c_namespace: 0, c_title: '新条目' } },
                        {
                            title: 'Category:旧分类',
                            databaseResult: { c_namespace: 14, c_title: 'Category:新分类' },
                        },
                    ],
                },
            },
        },
    });
    postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await import('@/bot/vjp/double-redirects');
    expect((await runtime.drain()).errors).toEqual([]);

    expect(postWithToken).toHaveBeenCalledTimes(2);
    expect(postWithToken.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({
            title: '旧条目',
            text: '#REDIRECT [[:新条目]]',
        }),
    );
    expect(postWithToken.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
            title: 'Category:旧分类',
            text: '#REDIRECT [[:Category:新分类]]\n{{分类重定向|Category:新分类}}',
        }),
    );
});

it('修复失败后停止，后续重定向不写入', async () => {
    const { post, postWithToken } = runtime.stubs.vjp;
    post.mockResolvedValueOnce({
        data: {
            query: {
                querypage: {
                    results: ['首个重定向', '后续重定向'].map(title => ({
                        title,
                        databaseResult: { c_namespace: 0, c_title: '目标' },
                    })),
                },
            },
        },
    });
    postWithToken.mockRejectedValueOnce(new Error('Edit failed'));

    await import('@/bot/vjp/double-redirects');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ title: '首个重定向' });
});
