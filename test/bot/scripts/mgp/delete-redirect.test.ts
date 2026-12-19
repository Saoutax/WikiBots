import { beforeEach, expect, it, vi } from 'vitest';
import type { readGHFile, writeGHFile } from '@/infra';
import { runtime } from '../../../helpers/bot';

const github = vi.hoisted(() => ({
    readGHFile: vi.fn<typeof readGHFile>(),
    writeGHFile: vi.fn<typeof writeGHFile>(),
}));
vi.mock('@/infra/github', () => github);

const stub = runtime.stubs.cm;
const cursor = { continue: '-||', lecontinue: 'next' };
const logs = (...titles: string[]) => ({ logevents: titles.map(title => ({ title })) });
const pages = (...items: object[]) => ({ data: { query: { pages: items } } });

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
    github.readGHFile.mockReset().mockResolvedValue({ content: '{}', sha: 'base' });
    github.writeGHFile.mockReset();
});

it('历史记录中的文件不再是重定向时移除记录而不删除文件', async () => {
    const file = { title: 'File:A', ns: 6, globalusage: [] };
    github.readGHFile.mockResolvedValue({ content: '{"old":["File:A"]}', sha: 'base' });
    stub.post
        .mockResolvedValueOnce({ data: { query: logs() } })
        .mockResolvedValueOnce(pages(file))
        .mockResolvedValueOnce(pages(file));
    await import('@/bot/mgp/delete-redirect');
    const result = await runtime.drain();
    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(github.writeGHFile).toHaveBeenCalledWith(
        'data/inUsedRedirect.json',
        '{}',
        expect.any(String),
        'base',
    );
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
    await import('@/bot/mgp/delete-redirect');
    const result = await runtime.drain();
    expect(result.errors).toEqual([]);
    expect(stub.post.mock.calls[0]?.[0]).toStrictEqual({
        action: 'query',
        list: 'logevents',
        letype: 'move',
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

it('续查失败时不处理部分结果，也不推进水位线', async () => {
    const error = new Error('timeout');
    stub.post
        .mockResolvedValueOnce({ data: { query: logs('File:A'), continue: cursor } })
        .mockRejectedValueOnce(error);
    await import('@/bot/mgp/delete-redirect');
    const result = await runtime.drain();
    expect(result.errors).toEqual([error]);
    expect(result.updates).toEqual([]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(github.writeGHFile).not.toHaveBeenCalled();
});

it.each([{}, { globalusage: [{ wiki: 'zh' }] }])(
    '最后复核使用情况不明确或已有使用时不删除：%j',
    async extra => {
        const file = { title: 'File:A', ns: 6, redirect: true };
        github.readGHFile.mockResolvedValue({ content: '{"old":["File:A"]}', sha: 'base' });
        stub.post
            .mockResolvedValueOnce({ data: { query: logs() } })
            .mockResolvedValueOnce(pages({ ...file, globalusage: [] }))
            .mockResolvedValueOnce(pages({ ...file, ...extra }));
        await import('@/bot/mgp/delete-redirect');
        const result = await runtime.drain();
        expect(result.errors).toHaveLength(1);
        expect(result.updates).toEqual([]);
        expect(stub.postWithToken).not.toHaveBeenCalled();
        expect(github.writeGHFile).not.toHaveBeenCalled();
    },
);
