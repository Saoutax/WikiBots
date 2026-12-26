import { beforeEach, expect, it } from 'vitest';
import { runtime } from '../../../helpers/bot';

const { main } = await import('#bot/mgp/monthly');

const runMonthly = async () => {
    await main();
    return runtime.result();
};

const stub = runtime.stubs.zh;
const configTitle = 'User:SaoMikoto/Bot/config/monthly.json';
const subscribersTitle = '萌娘百科:萌娘百科月报/订阅';
const monthlyTitle = '萌娘百科:萌娘百科月报';
const pretext = '月报提示';
const expectedText = (user: string) =>
    `<span style="display:none">{{@|${user}}}${pretext}</span>{{subst:User:SaoMikoto/Bot/config/monthly}}<span style="display:none">~~~~</span>`;

beforeEach(() => {
    runtime.reset();
    stub.postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    const pages = new Map([
        [
            configTitle,
            JSON.stringify({ target: '月报/1', sectiontitle: '月报', summary: '投递', pretext }),
        ],
        [subscribersTitle, '* [[User talk:A]]\n* [[User talk:B]]'],
        [monthlyTitle, '{{Old}}<!--本期-->'],
    ]);
    stub.post.mockImplementation(({ titles }: { titles: string }) => {
        if (!pages.has(titles)) {
            throw new Error(`Unexpected page read: ${titles}`);
        }
        return Promise.resolve({
            data: {
                query: { pages: [{ revisions: [{ content: pages.get(titles), revid: 42 }] }] },
            },
        });
    });
});

it('按原格式投递月报，不读取订户讨论页或添加标记', async () => {
    expect((await runMonthly()).errors).toEqual([]);
    expect(stub.post.mock.calls.map(([params]) => params.titles)).toEqual([
        configTitle,
        subscribersTitle,
        monthlyTitle,
    ]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);
    for (const [index, user] of ['A', 'B'].entries()) {
        expect(stub.postWithToken).toHaveBeenNthCalledWith(
            index + 1,
            'csrf',
            expect.objectContaining({
                title: `User_talk:${user}`,
                section: 'new',
                sectiontitle: '月报',
                text: expectedText(user),
                summary: '投递',
            }),
            { retry: 1, noCache: true },
        );
    }
    expect(stub.postWithToken).toHaveBeenNthCalledWith(
        3,
        'csrf',
        expect.objectContaining({ title: monthlyTitle, text: '{{月报/1}}<!--本期-->' }),
        expect.anything(),
    );
});

it('追加章节超时后不自动重试或继续投递', async () => {
    const timeout = new Error('timeout');
    stub.postWithToken.mockRejectedValueOnce(timeout);

    expect((await runMonthly()).errors).toHaveLength(1);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken).toHaveBeenCalledWith(
        'csrf',
        expect.objectContaining({ title: 'User_talk:A', section: 'new', text: expectedText('A') }),
        { retry: 1, noCache: true },
    );
});
