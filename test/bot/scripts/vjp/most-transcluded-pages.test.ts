import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('使用 keyBy 映射页面保护信息并仅统计引用量大于 100 的页面', async () => {
    const { post, postWithToken } = runtime.stubs.vjp;
    post.mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    {
                        title: 'Template:Popular',
                        protection: [{ type: 'edit', expiry: 'infinity', level: 'sysop' }],
                    },
                    { title: 'Template:Small', protection: [] },
                ],
            },
        },
    }).mockResolvedValueOnce({
        data: {
            query: {
                querypage: {
                    results: [
                        { title: 'Template:Popular', value: 150 },
                        { title: 'Template:Small', value: 50 },
                    ],
                },
            },
        },
    });
    postWithToken.mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/vjp/most-transcluded-pages');
    expect((await runtime.drain()).errors).toEqual([]);

    expect(postWithToken).toHaveBeenCalledTimes(1);
    const body = postWithToken.mock.calls[0]?.[1] as { pageid: number; text: string };
    expect(body.pageid).toBe(63794);
    expect(body.text).toContain('[[Template:Popular]] || 150 ||  {{int:Protect-level-sysop}} ||');
    expect(body.text).not.toContain('Template:Small');
});
