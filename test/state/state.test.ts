import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { logger } from '#infra';
import { getTimeData, readTaskState, stateBranch, updateTaskState, updateTimeData } from '#state';

beforeEach(() => {
    vi.stubEnv('GITHUB_TOKEN', 'test');
});

const mocks = vi.hoisted(() => {
    const getContent = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const createOrUpdateFileContents = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    class MockOctokit {
        rest = { repos: { getContent, createOrUpdateFileContents } };
    }
    return { getContent, createOrUpdateFileContents, MockOctokit };
});

vi.mock('octokit', () => ({ Octokit: mocks.MockOctokit }));

const encode = (text: string) => Buffer.from(text, 'utf-8').toString('base64');

const notFound = Object.assign(new Error('Not Found'), { status: 404 });

const stubTaskJson = (data: Record<string, unknown> | string, sha = 'sha-1') => {
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    mocks.getContent.mockResolvedValue({
        data: { type: 'file', content: encode(text), sha },
    });
};

interface WriteArgs {
    owner: string;
    repo: string;
    path: string;
    message: string;
    content: string;
    sha?: string;
    branch?: string;
}

const decodeWritten = (args: WriteArgs): Record<string, unknown> =>
    JSON.parse(Buffer.from(args.content, 'base64').toString('utf-8')) as Record<string, unknown>;

describe('getTimeData', () => {
    it('从 bot-state 分支读取任务 JSON 的 time 字段', async () => {
        stubTaskJson({ time: '2024-01-01', extra: 'x' });

        await expect(getTimeData('lastRun')).resolves.toBe('2024-01-01');
        expect(mocks.getContent).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'lastRun.json',
            ref: stateBranch,
        });
    });

    it('任务文件不存在（404）时返回 undefined', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        mocks.getContent.mockRejectedValue(notFound);

        await expect(getTimeData('missing')).resolves.toBeUndefined();
    });

    it('空 JSON 文件或缺少 time 字段安全返回 undefined', async () => {
        stubTaskJson('');
        await expect(getTimeData('anyTask')).resolves.toBeUndefined();

        stubTaskJson({ inUsedRedirect: {} });
        await expect(getTimeData('anyTask')).resolves.toBeUndefined();
    });
});

describe('readTaskState / updateTaskState', () => {
    it('readTaskState 在 404 时返回空对象', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        mocks.getContent.mockRejectedValue(notFound);

        await expect(readTaskState('deleteRedirect')).resolves.toEqual({});
    });

    it('updater 返回 undefined 时跳过写入并返回 false', async () => {
        stubTaskJson({ time: '2026-01-01T00:00:00Z' }, 'sha-1');
        mocks.createOrUpdateFileContents.mockClear();

        const updated = await updateTaskState('deleteRedirect', 'chore: noop', () => undefined);
        expect(updated).toBe(false);
        expect(mocks.createOrUpdateFileContents).not.toHaveBeenCalled();
    });

    it('updater 返回新对象时写回 bot-state 并透传 sha', async () => {
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        stubTaskJson(
            { time: '2026-01-01T00:00:00Z', inUsedRedirect: { old: ['File:A'] } },
            'sha-2',
        );
        mocks.createOrUpdateFileContents.mockClear().mockResolvedValue({});

        const updated = await updateTaskState(
            'deleteRedirect',
            'chore: auto update inUsedRedirect record',
            state => ({ ...state, inUsedRedirect: {} }),
        );
        expect(updated).toBe(true);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;
        expect(args.path).toBe('deleteRedirect.json');
        expect(args.branch).toBe(stateBranch);
        expect(args.sha).toBe('sha-2');
        expect(decodeWritten(args)).toEqual({
            time: '2026-01-01T00:00:00Z',
            inUsedRedirect: {},
        });
    });

    it('dry-run 模式下不写入 GitHub 并返回 true', async () => {
        const previous = process.env.DRY_RUN;
        process.env.DRY_RUN = '1';
        try {
            vi.spyOn(logger, 'info').mockImplementation(() => undefined);
            const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);
            stubTaskJson({ time: '2026-01-01T00:00:00Z' }, 'sha-3');
            mocks.createOrUpdateFileContents.mockClear();

            const updated = await updateTaskState('dryRunTask', 'chore: test', state => ({
                ...state,
                time: '2026-02-01T00:00:00Z',
            }));

            expect(updated).toBe(true);
            expect(mocks.createOrUpdateFileContents).not.toHaveBeenCalled();
            expect(log).toHaveBeenCalledTimes(1);
        } finally {
            if (previous === undefined) {
                delete process.env.DRY_RUN;
            } else {
                process.env.DRY_RUN = previous;
            }
        }
    });
});

describe('updateTimeData', () => {
    it('新任务文件不存在时省略 sha 写入 bot-state', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.getContent.mockRejectedValue(notFound);
        mocks.createOrUpdateFileContents.mockClear().mockResolvedValue({});

        await updateTimeData('newTask', '2024-02-02 10:00');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(1);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;
        expect(args.owner).toBe('Saoutax');
        expect(args.repo).toBe('WikiBots');
        expect(args.path).toBe('newTask.json');
        expect(args.branch).toBe(stateBranch);
        expect(args.message).toBe('chore: auto record last run time of newTask');
        expect('sha' in args).toBe(false);
        expect(decodeWritten(args)).toEqual({ time: '2024-02-02 10:00' });
    });

    it('更新已有任务文件时保留其他字段并透传 sha 与 branch', async () => {
        const logSuccess = vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        stubTaskJson({ time: '2024-01-01', inUsedRedirect: { old: ['File:A'] } }, 'sha-9');
        mocks.createOrUpdateFileContents.mockClear().mockResolvedValue({});

        await updateTimeData('deleteRedirect', '2024-02-02 10:00');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(1);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;
        expect(args.path).toBe('deleteRedirect.json');
        expect(args.branch).toBe(stateBranch);
        expect(args.sha).toBe('sha-9');
        expect(decodeWritten(args)).toEqual({
            time: '2024-02-02 10:00',
            inUsedRedirect: { old: ['File:A'] },
        });
        expect(logSuccess).toHaveBeenCalledWith('Updated GitHub file "deleteRedirect.json".');
    });
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('并发更新游标', () => {
    const conflict = Object.assign(new Error('Conflict'), { status: 409 });
    const next = '2026-01-01T00:00:00Z';

    it('写入冲突后重新合并其他字段的更新', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.getContent.mockClear().mockResolvedValueOnce({
            data: { type: 'file', content: encode('{}'), sha: 'old' },
        });
        stubTaskJson({ inUsedRedirect: { t1: ['File:B'] } }, 'new');
        mocks.createOrUpdateFileContents
            .mockClear()
            .mockRejectedValueOnce(conflict)
            .mockResolvedValue({});
        await updateTimeData('deleteRedirect', next);
        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(2);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;
        expect(args.sha).toBe('new');
        expect(args.branch).toBe(stateBranch);
        expect(decodeWritten(args)).toEqual({
            inUsedRedirect: { t1: ['File:B'] },
            time: next,
        });
    });

    it('冲突后同任务已推进，不回退游标', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.getContent.mockResolvedValueOnce({
            data: { type: 'file', content: encode('{}'), sha: 'old' },
        });
        stubTaskJson({ time: '2025-12-31T19:01:00-05:00' }, 'new');
        mocks.createOrUpdateFileContents.mockClear().mockRejectedValueOnce(conflict);
        await updateTimeData('task', next);
        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(1);
    });

    it.each([
        [403, 1],
        [409, 3],
    ])('状态码 %i 最多写入 %i 次', async (status, count) => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        stubTaskJson({});
        const error = Object.assign(new Error('Write failed'), { status });
        mocks.createOrUpdateFileContents.mockClear().mockRejectedValue(error);
        await expect(updateTimeData('task', next)).rejects.toBe(error);
        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(count);
    });
});

it.each(['', '../bad', 'a/b', 'a\\b'])('拒绝非法任务名 %s', async invalid => {
    await expect(getTimeData(invalid)).rejects.toThrow('Invalid task state name');
    await expect(updateTimeData(invalid, '2026-01-01T00:00:00Z')).rejects.toThrow(
        'Invalid task state name',
    );
});

it.each(['2026-02-30T00:00:00Z', '2026-02-29', '2026-04-31 00:00'])(
    '拒绝溢出日期 %s，不读取或写入无效游标',
    async invalid => {
        mocks.createOrUpdateFileContents.mockClear();
        stubTaskJson({ time: invalid });
        await expect(getTimeData('task')).rejects.toThrow(ZodError);
        await expect(updateTimeData('task', '2026-01-01T00:00:00Z')).rejects.toThrow(ZodError);
        stubTaskJson({});
        await expect(updateTimeData('task', invalid)).rejects.toThrow(ZodError);
        expect(mocks.createOrUpdateFileContents).not.toHaveBeenCalled();
    },
);
