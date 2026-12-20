import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { editedPage, runtime } from '../../../helpers/bot';

type MockFn = ReturnType<typeof vi.fn>;

interface WriteStub {
    postWithToken: MockFn;
}

/** 取出 postWithToken 每次调用的请求体（忽略第一个 token 参数） */
const writeBodies = (stub: WriteStub): Array<Record<string, unknown>> =>
    stub.postWithToken.mock.calls.map(call => call[1] as Record<string, unknown>);

const useNow = (iso: string): void => {
    vi.useFakeTimers({ now: new Date(iso) });
};

const archiveTitle = '地球联合百科讨论:会议大厅/存档/2025年12月';
const verifiedArchive = (content: string) => ({
    data: { query: { pages: [{ title: archiveTitle, revisions: [{ content, revid: 8 }] }] } },
});
const success = {
    data: {
        edit: { result: 'Success' },
        protect: { title: archiveTitle, protections: [{ edit: 'sysop' }, { move: 'sysop' }] },
    },
};
const mockHall = (content: string, revid: number): void => {
    const stub = runtime.stubs.uew;

    stub.post.mockResolvedValueOnce({
        data: {
            query: {
                pages: [
                    {
                        title: '地球联合百科讨论:会议大厅',
                        revisions: [{ content, revid }],
                    },
                ],
            },
        },
    });
    stub.post.mockResolvedValue({
        data: { query: { pages: [{ title: archiveTitle, missing: true }] } },
    });
    stub.postWithToken.mockResolvedValue(success);
};

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('每月 1 日归档过期讨论串并保护存档页', async () => {
    useNow('2026-01-01T04:00:00.000Z');
    /** 会议大厅修改前完整内容 */
    const HALL_BEFORE = [
        '== 旧讨论 ==',
        '内容 2025年12月20日 12:00 (CST)',
        '',
        '== 新讨论 ==',
        '内容 2026年1月1日 08:00 (CST)',
        '',
    ].join('\n');
    /** 存档页修改后完整内容 */
    const ARCHIVE_PAGE_AFTER = '== 旧讨论 ==\n内容 2025年12月20日 12:00 (CST)\n\n\n';
    /** 会议大厅修改后完整内容 */
    const HALL_AFTER = '== 新讨论 ==\n内容 2026年1月1日 08:00 (CST)\n';
    mockHall(HALL_BEFORE, 7);
    runtime.stubs.uew.post
        .mockResolvedValueOnce({
            data: { query: { pages: [{ title: archiveTitle, missing: true }] } },
        })
        .mockResolvedValueOnce(verifiedArchive(ARCHIVE_PAGE_AFTER));

    await import('@/bot/uew/archive-thread');
    const result = await runtime.drain();
    const stub = runtime.stubs.uew;

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(3);
    expect(stub.post).toHaveBeenCalledWith({
        action: 'query',
        prop: 'revisions',
        rvprop: 'content|ids',
        titles: '地球联合百科讨论:会议大厅',
    });
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);

    const [archiveEdit, protectCall, hallEdit] = writeBodies(stub);
    expect(archiveEdit).toMatchObject({
        action: 'edit',
        title: archiveTitle,
        text: ARCHIVE_PAGE_AFTER,
        createonly: true,
        summary: '存档过期讨论串',
        tags: 'Bot',
    });
    expect(archiveEdit?.baserevid).toBeUndefined();
    // 存档页修改后的完整内容
    expect(editedPage(archiveEdit!)).toBe(ARCHIVE_PAGE_AFTER);
    expect(hallEdit).toMatchObject({
        action: 'edit',
        title: '地球联合百科讨论:会议大厅',
        text: HALL_AFTER,
        baserevid: 7,
        summary: '存档过期讨论串',
        tags: 'Bot',
    });
    // 会议大厅修改前后：HALL_BEFORE（HALL_BEFORE 中旧讨论已移入存档）
    expect(editedPage(hallEdit!)).toBe(HALL_AFTER);
    expect(protectCall).toMatchObject({
        action: 'protect',
        title: archiveTitle,
        protections: 'edit=sysop|move=sysop',
        reason: '会议大厅存档',
        tags: 'Bot',
        bot: true,
    });
});

it('超过月初恢复窗口时不发起任何请求', async () => {
    useNow('2026-01-03T04:00:00.000Z');

    await import('@/bot/uew/archive-thread');
    const result = await runtime.drain();
    const stub = runtime.stubs.uew;

    expect(result.errors).toEqual([]);
    expect(stub.post).not.toHaveBeenCalled();
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

it('每月 1 日但没有到期讨论串时不编辑', async () => {
    useNow('2026-01-01T04:00:00.000Z');
    const content = '== 新讨论 ==\n内容 2026年1月1日 08:00 (CST)\n';
    mockHall(content, 8);

    await import('@/bot/uew/archive-thread');
    const result = await runtime.drain();
    const stub = runtime.stubs.uew;

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

const oldThread = '== 旧讨论 ==\n内容 2025年12月20日 12:00 (CST)\n';

const existingArchive = (content: string) => {
    useNow('2026-01-01T04:00:00.000Z');
    mockHall(oldThread, 7);
    runtime.stubs.uew.post.mockResolvedValue(verifiedArchive(content));
};

it('已有不同内容的月存档时停止，不覆盖存档或移除讨论', async () => {
    existingArchive('另一个讨论');
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(runtime.stubs.uew.postWithToken).not.toHaveBeenCalled();
});

it('存档已写入且内容一致时可重试，先保护再移除讨论', async () => {
    existingArchive(oldThread.trimEnd());
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(writeBodies(runtime.stubs.uew)).toMatchObject([
        { action: 'protect' },
        { action: 'edit', title: '地球联合百科讨论:会议大厅', baserevid: 7, nocreate: true },
    ]);
});

it('创建返回失败时不移除讨论', async () => {
    useNow('2026-01-01T04:00:00.000Z');
    mockHall(oldThread, 7);
    runtime.stubs.uew.postWithToken.mockResolvedValueOnce({
        data: { edit: { result: 'Failure' } },
    });
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(runtime.stubs.uew.postWithToken).toHaveBeenCalledTimes(1);
});

it('保护响应未确认时不移除讨论', async () => {
    existingArchive(oldThread);
    runtime.stubs.uew.postWithToken.mockResolvedValueOnce({ data: { error: { code: 'denied' } } });
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(writeBodies(runtime.stubs.uew)).toMatchObject([{ action: 'protect' }]);
});

it('保护期间内容被修改时停止', async () => {
    existingArchive(oldThread);
    runtime.stubs.uew.post
        .mockResolvedValueOnce(verifiedArchive(oldThread))
        .mockResolvedValueOnce(verifiedArchive(oldThread))
        .mockResolvedValueOnce(verifiedArchive('已修改'));
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(writeBodies(runtime.stubs.uew)).toMatchObject([{ action: 'protect' }]);
});

it('次日只续跑内容一致的已有存档', async () => {
    existingArchive(oldThread);
    vi.setSystemTime(new Date('2026-01-02T04:00:00Z'));
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(writeBodies(runtime.stubs.uew)).toMatchObject([
        { action: 'protect' },
        { action: 'edit', baserevid: 7 },
    ]);
});

it('次日不新建存档', async () => {
    useNow('2026-01-02T04:00:00Z');
    mockHall(oldThread, 7);
    await import('@/bot/uew/archive-thread');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(runtime.stubs.uew.postWithToken).not.toHaveBeenCalled();
});
