import { beforeEach, expect, it } from 'vitest';
import { runtime } from '../../../helpers/bot';

const { main } = await import('#bot/vjp/null-edit');

beforeEach(() => {
    runtime.reset();
});

it('合并去重分类页与指定页后执行零编辑', async () => {
    const { post, postWithToken } = runtime.stubs.vjp;
    post.mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    {
                        revisions: [
                            {
                                revid: 1,
                                content: JSON.stringify({
                                    categories: ['Category:测试'],
                                    pages: ['页面A', '页面B'],
                                }),
                            },
                        ],
                    },
                ],
            },
        },
    }).mockResolvedValueOnce({
        data: {
            query: {
                categorymembers: [{ title: '页面A' }],
            },
        },
    });
    postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    await main();
    expect(runtime.result().errors).toEqual([]);

    expect(postWithToken).toHaveBeenCalledTimes(2);
    expect(postWithToken.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ title: '页面A', appendtext: '' }),
    );
    expect(postWithToken.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({ title: '页面B', appendtext: '' }),
    );
});
