import { beforeEach, expect, it } from 'vitest';
import { runtime } from '../../../helpers/bot';

const stub = runtime.stubs.cm;
const cursor = { continue: '-||', lecontinue: 'next' };
const logs = (...titles: string[]) => ({ logevents: titles.map(title => ({ title })) });
const pages = (...items: object[]) => ({ data: { query: { pages: items } } });

beforeEach(() => {
    runtime.reset();
});

it('历史记录中的文件不再是重定向时移除记录而不删除文件，并保留 time 字段', async () => {
    const file = { title: 'File:A', ns: 6, globalusage: [] };
    runtime.taskStates.deleteRedirect = {
        time: '2026-01-01T00:00:00.000Z',
        inUsedRedirect: { old: ['File:A'] },
    };
    stub.post
        .mockResolvedValueOnce({ data: { query: logs() } })
        .mockResolvedValueOnce(pages(file))
        .mockResolvedValueOnce(pages(file));
    await import('#bot/mgp/delete-redirect');
    const result = runtime.result();
    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(runtime.taskStateUpdates).toEqual([
        {
            name: 'deleteRedirect',
            message: 'chore: auto update inUsedRedirect record',
            state: {
                time: '2026-01-01T00:00:00.000Z',
                inUsedRedirect: {},
            },
        },
    ]);
});

it('收齐所有移动日志再去重，仅删除复核后仍未使用的重定向', async () => {
    stub.postWithToken.mockResolvedValue({ data: { delete: { title: 'File:B' } } });
    const file = { title: 'File:B', ns: 6, redirect: '', globalusage: [] };
    stub.post
        .mockResolvedValueOnce({ data: { query: logs('File:A'), continue: cursor } })
        .mockResolvedValueOnce({ data: { query: logs('File:A', 'File:B') } })
        .mockResolvedValueOnce(pages({ title: 'File:A' }, file))
        .mockResolvedValueOnce(pages(file))
        .mockResolvedValueOnce(pages(file));
    await import('#bot/mgp/delete-redirect');
    const result = runtime.result();
    expect(result.errors).toEqual([]);
    expect(stub.post.mock.calls[0]?.[0]).toStrictEqual({
        action: 'query',
        list: 'logevents',
        letype: 'move',
        leprop: 'title|comment',
        ledir: 'older',
        lenamespace: 6,
        lelimit: 500,
        lestart: result.updates[0]?.[1],
        leend: runtime.timeData,
    });
    expect(stub.post.mock.calls[1]?.[0]).toEqual({ ...stub.post.mock.calls[0]?.[0], ...cursor });
    expect(stub.post.mock.calls[2]?.[0]).toMatchObject({ titles: 'File:A|File:B' });
    expect(stub.post.mock.calls[4]?.[0]).toMatchObject({
        prop: 'info|globalusage',
        titles: 'File:B',
    });
    expect(stub.postWithToken).toHaveBeenCalledExactlyOnceWith(
        'csrf',
        expect.objectContaining({ action: 'delete', title: 'File:B' }),
        { retry: 1, noCache: true },
    );
    expect(result.updates).toHaveLength(1);
});

it('跨页以最新移动原因为准，只有大写 [RDR] 才保护重定向', async () => {
    const file = { title: 'File:B', ns: 6, redirect: true, globalusage: [] };
    const newest = [
        { title: 'File:A', comment: '更名 [RDR] 保留旧名' },
        { title: 'File:B', comment: '[rdr]' },
    ];
    const older = [{ title: 'File:A' }, { title: 'File:B', comment: '[RDR]' }];
    stub.post
        .mockResolvedValueOnce({ data: { query: { logevents: newest }, continue: cursor } })
        .mockResolvedValueOnce({ data: { query: { logevents: older } } })
        .mockResolvedValueOnce(pages(file))
        .mockResolvedValueOnce(pages(file))
        .mockResolvedValueOnce(pages(file));
    stub.postWithToken.mockResolvedValueOnce({ data: { delete: { title: file.title } } });
    await import('#bot/mgp/delete-redirect');
    expect(runtime.result().errors).toEqual([]);
    expect(stub.post.mock.calls[2]?.[0]).toMatchObject({ titles: 'File:B' });
    expect(stub.postWithToken).toHaveBeenCalledExactlyOnceWith(
        'csrf',
        expect.objectContaining({ action: 'delete', title: 'File:B' }),
        expect.anything(),
    );
    expect(runtime.taskStateUpdates).toEqual([]);
});

it('复查前移除所有分组中的受保护标题，合并最新状态并推进水位线', async () => {
    runtime.taskStates.deleteRedirect = {
        inUsedRedirect: { old: ['File:A'], recent: ['File:A', 'File:B'] },
    };
    const logevents = [{ title: 'File:A', comment: '[RDR]' }];
    stub.post
        .mockResolvedValueOnce({ data: { query: { logevents } } })
        .mockImplementationOnce(() => {
            runtime.taskStates.deleteRedirect = {
                time: 'new',
                inUsedRedirect: { recent: ['File:A', 'File:B'], extra: ['File:A', 'File:C'] },
            };
            return Promise.resolve(pages({ title: 'File:B', globalusage: [{ wiki: 'zh' }] }));
        });
    await import('#bot/mgp/delete-redirect');
    const result = runtime.result();
    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(2);
    expect(stub.post.mock.calls[1]?.[0]).toMatchObject({ titles: 'File:B' });
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(runtime.taskStates.deleteRedirect).toEqual({
        time: 'new',
        inUsedRedirect: { recent: ['File:B'], extra: ['File:C'] },
    });
    expect(result.updates).toHaveLength(1);
});

it('续查失败时不处理部分结果，也不推进水位线', async () => {
    const error = new Error('timeout');
    stub.post
        .mockResolvedValueOnce({ data: { query: logs('File:A'), continue: cursor } })
        .mockRejectedValueOnce(error);
    await import('#bot/mgp/delete-redirect');
    const result = runtime.result();
    expect(result.errors).toEqual([error]);
    expect(result.updates).toEqual([]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(runtime.taskStateUpdates).toEqual([]);
});

it.each([{}, { globalusage: [{ wiki: 'zh' }] }])(
    '最后复核使用情况不明确或已有使用时不删除：%j',
    async extra => {
        const file = { title: 'File:A', ns: 6, redirect: true };
        runtime.taskStates.deleteRedirect = {
            inUsedRedirect: { old: ['File:A'] },
        };
        stub.post
            .mockResolvedValueOnce({ data: { query: logs() } })
            .mockResolvedValueOnce(pages({ ...file, globalusage: [] }))
            .mockResolvedValueOnce(pages({ ...file, ...extra }));
        await import('#bot/mgp/delete-redirect');
        const result = runtime.result();
        expect(result.errors).toHaveLength(1);
        expect(result.updates).toEqual([]);
        expect(stub.postWithToken).not.toHaveBeenCalled();
        expect(runtime.taskStateUpdates).toEqual([]);
    },
);

it('并发清理后不恢复旧分组，保留同组新增文件和最新水位线', async () => {
    runtime.taskStates.deleteRedirect = { inUsedRedirect: { old: ['File:A'], recent: ['File:B'] } };
    stub.post
        .mockResolvedValueOnce({ data: { query: logs() } })
        .mockImplementationOnce(() => {
            runtime.taskStates.deleteRedirect = {
                time: 'new',
                inUsedRedirect: { recent: ['File:B', 'File:C'] },
            };
            return Promise.resolve(pages({ title: 'File:A', globalusage: [{ wiki: 'zh' }] }));
        })
        .mockResolvedValueOnce(pages({ title: 'File:B', ns: 6, globalusage: [] }))
        .mockResolvedValueOnce(pages({ title: 'File:B', ns: 6, globalusage: [] }));
    await import('#bot/mgp/delete-redirect');
    expect(runtime.result().errors).toEqual([]);
    expect(runtime.taskStates.deleteRedirect).toEqual({
        time: 'new',
        inUsedRedirect: { recent: ['File:C'] },
    });
});
