import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { ZodError } from 'zod';
import { delay } from '@/infra/delay';
import { logger } from '@/infra/logger';
import { getTimeData, updateTimeData } from '@/infra/state';

const mocks = vi.hoisted(() => {
    const getContent = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const createOrUpdateFileContents = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    class MockOctokit {
        rest = { repos: { getContent, createOrUpdateFileContents } };
    }
    return { getContent, createOrUpdateFileContents, MockOctokit };
});

vi.mock('@/infra/delay', () => ({
    delay: vi.fn<typeof delay>().mockImplementation(() => Promise.resolve()),
}));
vi.mock('octokit', () => ({ Octokit: mocks.MockOctokit }));

const encode = (text: string) => Buffer.from(text, 'utf-8').toString('base64');

const stubTimeYaml = (yamlText: string, sha = 'sha-1') => {
    mocks.getContent.mockResolvedValue({
        data: { type: 'file', content: encode(yamlText), sha },
    });
};

interface WriteArgs {
    owner: string;
    repo: string;
    path: string;
    message: string;
    content: string;
    sha?: string;
}

describe('getTimeData', () => {
    it('读取已有任务记录', async () => {
        stubTimeYaml("lastRun: '2024-01-01'\nother: 'x'\n");

        await expect(getTimeData('lastRun')).resolves.toBe('2024-01-01');
    });

    it('未知任务返回 undefined', async () => {
        stubTimeYaml("lastRun: '2024-01-01'\n");

        await expect(getTimeData('missing')).resolves.toBeUndefined();
    });

    it('空 YAML 文件安全返回 undefined', async () => {
        stubTimeYaml('');

        await expect(getTimeData('anyTask')).resolves.toBeUndefined();
    });
});

describe('updateTimeData', () => {
    it('合并新记录、保留其他键并透传提交信息与 sha', async () => {
        const logSuccess = vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        stubTimeYaml("lastRun: '2024-01-01'\nother: 'x'\n", 'sha-9');
        mocks.createOrUpdateFileContents.mockResolvedValue({});

        await updateTimeData('newTask', '2024-02-02 10:00');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(1);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;

        expect(args.owner).toBe('Saoutax');
        expect(args.repo).toBe('WikiBots');
        expect(args.path).toBe('data/time.yaml');
        expect(args.message).toBe('chore: auto record last run time of newTask');
        expect(args.sha).toBe('sha-9');
        expect(parse(Buffer.from(args.content, 'base64').toString('utf-8'))).toEqual({
            lastRun: '2024-01-01',
            other: 'x',
            newTask: '2024-02-02 10:00',
        });
        expect(logSuccess).toHaveBeenCalledWith('Updated GitHub file "data/time.yaml".');
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('并发更新游标', () => {
    const conflict = Object.assign(new Error('Conflict'), { status: 409 });
    const next = '2026-01-01T00:00:00Z';

    it('写入冲突后重新合并其他任务的更新', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.getContent.mockClear().mockResolvedValueOnce({
            data: { type: 'file', content: encode(''), sha: 'old' },
        });
        stubTimeYaml('other: 2026-01-02T00:00:00Z', 'new');
        mocks.createOrUpdateFileContents
            .mockClear()
            .mockRejectedValueOnce(conflict)
            .mockResolvedValue({});
        await updateTimeData('task', next);
        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(2);
        const args = mocks.createOrUpdateFileContents.mock.lastCall?.[0] as WriteArgs;
        expect(args.sha).toBe('new');
        expect(parse(Buffer.from(args.content, 'base64').toString())).toEqual({
            other: '2026-01-02T00:00:00Z',
            task: next,
        });
    });

    it('冲突后同任务已推进，不回退游标', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.getContent.mockResolvedValueOnce({
            data: { type: 'file', content: encode(''), sha: 'old' },
        });
        stubTimeYaml('task: 2025-12-31T19:01:00-05:00', 'new');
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
        vi.mocked(delay).mockClear();
        stubTimeYaml('');
        const error = Object.assign(new Error('Write failed'), { status });
        mocks.createOrUpdateFileContents.mockClear().mockRejectedValue(error);
        await expect(updateTimeData('task', next)).rejects.toBe(error);
        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledTimes(count);
        expect(delay).toHaveBeenCalledTimes(count - 1);
        for (const [index, [ms]] of vi.mocked(delay).mock.calls.entries()) {
            expect(ms).toBeGreaterThanOrEqual(100 * (index + 1));
            expect(ms).toBeLessThan(100 * (index + 2));
        }
    });
});

it.each(['2026-02-30T00:00:00Z', '2026-02-29', '2026-04-31 00:00'])(
    '拒绝溢出日期 %s，不读取或写入无效游标',
    async invalid => {
        mocks.createOrUpdateFileContents.mockClear();
        stubTimeYaml(`task: '${invalid}'`);
        await expect(getTimeData('task')).rejects.toThrow(ZodError);
        await expect(updateTimeData('task', '2026-01-01T00:00:00Z')).rejects.toThrow(ZodError);
        stubTimeYaml('');
        await expect(updateTimeData('task', invalid)).rejects.toThrow(ZodError);
        expect(mocks.createOrUpdateFileContents).not.toHaveBeenCalled();
    },
);
