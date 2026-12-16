import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

const pages = (first: string) => ({
    data: {
        query: {
            pages: [
                { title: 'A', revisions: [{ content: first, revid: 1 }] },
                { title: 'B', revisions: [{ content: 'b\u200Bb', revid: 2 }] },
            ],
        },
    },
});

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

afterEach(() => {
    vi.useRealTimers();
});

it('部分失败时通知运行器并保留窗口，下次只重试仍需清理的页面', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    const previous = runtime.timeData;
    const { post, postWithToken } = runtime.stubs.uew;
    const changes = {
        data: {
            query: {
                recentchanges: [
                    { ns: 0, title: 'A', pageid: 1 },
                    { ns: 0, title: 'B', pageid: 2 },
                ],
            },
        },
    };
    post.mockResolvedValueOnce(changes).mockResolvedValueOnce(pages('a\u200Ba'));
    postWithToken
        .mockResolvedValueOnce({ data: { edit: { result: 'Success' } } })
        .mockResolvedValueOnce({ data: { error: { code: 'editconflict' } } });
    await import('@/bot/uew/invisible-character');
    const first = await runtime.drain();
    expect(first.errors).toEqual([new Error('Failed to edit 1 page(s): B')]);
    expect(first.updates).toEqual([]);
    expect(postWithToken).toHaveBeenCalledTimes(2);

    vi.resetModules();
    runtime.reset();
    const retryStart = '2026-01-03T00:00:00.000Z';
    vi.setSystemTime(new Date(retryStart));
    post.mockResolvedValueOnce(changes).mockResolvedValueOnce(pages('aa'));
    postWithToken.mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });
    await import('@/bot/uew/invisible-character');
    const second = await runtime.drain();
    expect(second.errors).toEqual([]);
    expect(post.mock.calls[0]?.[0]).toMatchObject({
        list: 'recentchanges',
        rcstart: retryStart,
        rcend: previous,
    });
    expect(second.updates).toEqual([['invisibleCharacterUEW', retryStart]]);
    expect(postWithToken).toHaveBeenCalledExactlyOnceWith(
        'csrf',
        expect.objectContaining({ title: 'B', text: 'bb', baserevid: 2 }),
        expect.anything(),
    );
});
