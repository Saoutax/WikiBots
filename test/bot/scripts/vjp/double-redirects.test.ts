import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

const check = async (
    ns: number,
    to: string,
    tofragment = '',
    content = '#REDIRECT [[B]]\n<!--keep-->',
) => {
    const stub = runtime.stubs.vjp;
    stub.post
        .mockResolvedValueOnce({ data: { query: { querypage: { results: [{ title: 'A' }] } } } })
        .mockResolvedValueOnce({
            data: { query: { pages: [{ title: 'A', revisions: [{ content, revid: 42 }] }] } },
        })
        .mockResolvedValueOnce({
            data: {
                query: {
                    redirects: [
                        { from: 'A', to: 'B' },
                        { from: 'B', to, tofragment },
                    ],
                    pages: [{ title: to, pageid: 3, ns }],
                },
            },
        });
    stub.postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });
    await import('@/bot/vjp/double-redirects');
    expect((await runtime.drain()).errors).toEqual([]);
    return stub;
};

it.each([
    [0, 'C', '', 'C', ''],
    [10, '模板:C', '节', '模板:C#节', ''],
    [14, '分类:C:D', '节', '分类:C:D#节', '\n{{分类重定向|C:D}}'],
] as const)('保留完整目标 %s %s 与附加内容', async (ns, to, fragment, expected, extra) => {
    const stub = await check(ns, to, fragment);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({ titles: 'A', redirects: true, prop: 'info' }),
    );
    expect(stub.postWithToken.mock.calls[0]?.[1]).toMatchObject({
        title: 'A',
        nocreate: true,
        baserevid: 42,
        text: `#REDIRECT [[:${expected}]]\n<!--keep-->${extra}`,
    });
});

it('源页已改为正文时不覆盖', async () => {
    const stub = await check(0, 'C', '', '正文 [[B]]');
    expect(stub.postWithToken).not.toHaveBeenCalled();
});
