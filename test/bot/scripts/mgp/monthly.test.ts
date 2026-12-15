import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

const runMonthly = async () => {
    await import('@/bot/mgp/monthly');
    return runtime.drain();
};

const stub = runtime.stubs.zh;
const setup = (inbox: Map<string, string>, target: string) => {
    stub.postWithToken.mockImplementation(
        (_, body: { title: string; text: string; section?: string }) => {
            if (body.title.startsWith('User_talk:')) {
                expect(body.section).toBe('new');
                inbox.set(body.title, (inbox.get(body.title) ?? '') + body.text);
            }
            return Promise.resolve({});
        },
    );
    stub.post.mockImplementation(({ titles }: { titles: string }) => {
        const content = new Map([
            [
                'User:SaoMikoto/Bot/config/monthly.json',
                JSON.stringify({
                    target,
                    sectiontitle: '月报',
                    summary: '投递',
                    pretext: '',
                }),
            ],
            ['萌娘百科:萌娘百科月报/订阅', '* [[User talk:A]]\n* [[User talk:B]]'],
            ['萌娘百科:萌娘百科月报', '{{Old}}<!--本期-->'],
            ...inbox,
        ]).get(titles);
        const page =
            content === undefined ? { missing: true } : { revisions: [{ content, revid: 42 }] };
        return Promise.resolve({ data: { query: { pages: [page] } } });
    });
};

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('已写入但响应超时后，重跑仅补发未收到的订户，同一标题的新一期仍可投递', async () => {
    const inbox = new Map([['User_talk:A', '已有讨论']]);
    setup(inbox, '月报/1');
    stub.postWithToken.mockImplementationOnce((_, body: { title: string; text: string }) => {
        inbox.set(body.title, (inbox.get(body.title) ?? '') + body.text);
        return Promise.reject(new Error('timeout'));
    });
    expect((await runMonthly()).errors).toHaveLength(1);
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: 'User_talk:A',
            section: 'new',
            baserevid: 42,
            nocreate: true,
        }),
        expect.objectContaining({ retry: 0 }),
    );

    vi.resetModules();
    runtime.reset();
    setup(inbox, '月报/1');
    expect((await runMonthly()).errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);
    expect(stub.postWithToken).toHaveBeenNthCalledWith(
        1,
        'csrf',
        expect.objectContaining({
            title: 'User_talk:B',
            createonly: true,
        }),
        expect.anything(),
    );

    vi.resetModules();
    runtime.reset();
    setup(inbox, '月报/2');
    expect((await runMonthly()).errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);
    const marker = `<!-- WikiBots:monthly:${createHash('sha256').update('月报/2').digest('hex')} -->`;
    for (const title of ['User_talk:A', 'User_talk:B']) {
        expect(inbox.get(title)).toContain(marker);
    }

    vi.resetModules();
    runtime.reset();
    setup(inbox, '月报/2');
    expect((await runMonthly()).errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({
            title: '萌娘百科:萌娘百科月报',
        }),
        expect.anything(),
    );
});
