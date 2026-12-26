import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '#infra';
import { readGHFile, writeGHFile } from '#state';

beforeEach(() => {
    vi.stubEnv('GITHUB_TOKEN', 'test');
});

const mocks = vi.hoisted(() => {
    const getContent = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const createOrUpdateFileContents = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const created = vi.fn<(options: unknown) => void>();
    class MockOctokit {
        constructor(options: unknown) {
            created(options);
        }
        rest = { repos: { getContent, createOrUpdateFileContents } };
    }
    return { created, getContent, createOrUpdateFileContents, MockOctokit };
});

vi.mock('octokit', () => ({ Octokit: mocks.MockOctokit }));

const encode = (text: string) => Buffer.from(text, 'utf-8').toString('base64');

it('导入时不创建客户端，按首次访问时的凭证初始化并在轮换后更新', async () => {
    vi.resetModules();
    mocks.created.mockClear();
    const { readGHFile: read } = await import('#state/github');
    expect(mocks.created).not.toHaveBeenCalled();
    mocks.getContent.mockResolvedValue({
        data: { type: 'file', content: encode('test'), sha: 'sha' },
    });
    try {
        for (const auth of ['first', 'second']) {
            vi.stubEnv('GITHUB_TOKEN', auth);
            await read('state.json');
            expect(mocks.created).toHaveBeenLastCalledWith({ auth });
        }
    } finally {
        vi.unstubAllEnvs();
    }
});

describe('readGHFile', () => {
    it('读取 file 类型响应并解码 base64', async () => {
        const content = '简体中文内容\n第二行';
        mocks.getContent.mockResolvedValue({
            data: { type: 'file', content: encode(content), sha: 'sha-1' },
        });

        await expect(readGHFile('data/time.yaml')).resolves.toEqual({ content, sha: 'sha-1' });
        expect(mocks.getContent).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'data/time.yaml',
        });
    });

    it('携带 ref 时透传', async () => {
        mocks.getContent.mockResolvedValue({
            data: { type: 'file', content: encode('{"time":"2026-01-01"}'), sha: 'sha-ref' },
        });

        await expect(readGHFile('task.json', 'bot-state')).resolves.toEqual({
            content: '{"time":"2026-01-01"}',
            sha: 'sha-ref',
        });
        expect(mocks.getContent).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'task.json',
            ref: 'bot-state',
        });
    });

    it('目录列表响应抛错并输出 logger.error', async () => {
        const logError = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        mocks.getContent.mockResolvedValue({ data: [] });

        await expect(readGHFile('some/dir')).rejects.toThrow('Path "some/dir" is not a file.');
        expect(logError).toHaveBeenCalled();
    });

    it('非 file 类型响应抛错', async () => {
        const logError = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        mocks.getContent.mockResolvedValue({ data: { type: 'dir', sha: 'sha-2' } });

        await expect(readGHFile('some/dir')).rejects.toThrow('is not a file');
        expect(logError).toHaveBeenCalled();
    });

    it('底层错误原样透传并输出 logger.error', async () => {
        const logError = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        const error = new Error('network down');
        mocks.getContent.mockRejectedValue(error);

        await expect(readGHFile('data/time.yaml')).rejects.toBe(error);
        expect(logError).toHaveBeenCalledWith(
            'Failed to read GitHub file "data/time.yaml":',
            error,
        );
    });

    it('配置 GITHUB_TOKEN 但收到 401 时自动降级匿名重试一次', async () => {
        const previous = process.env.GITHUB_TOKEN;
        process.env.GITHUB_TOKEN = 'expired-token';
        try {
            const logWarn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
            const unauthorized = Object.assign(new Error('Bad credentials'), { status: 401 });
            mocks.getContent
                .mockClear()
                .mockRejectedValueOnce(unauthorized)
                .mockResolvedValueOnce({
                    data: {
                        type: 'file',
                        content: encode('{"time":"2026-01-01"}'),
                        sha: 'sha-anon',
                    },
                });

            await expect(readGHFile('lintFixQW.json', 'bot-state')).resolves.toEqual({
                content: '{"time":"2026-01-01"}',
                sha: 'sha-anon',
            });
            expect(mocks.getContent).toHaveBeenCalledTimes(2);
            expect(logWarn).toHaveBeenCalledWith(
                'GITHUB_TOKEN was rejected while reading "lintFixQW.json"; retrying anonymously.',
            );
        } finally {
            if (previous === undefined) {
                delete process.env.GITHUB_TOKEN;
            } else {
                process.env.GITHUB_TOKEN = previous;
            }
        }
    });
});

describe('writeGHFile', () => {
    it('省略 sha 时提交且不携带 sha 字段', async () => {
        const logSuccess = vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.createOrUpdateFileContents.mockResolvedValue({});

        await writeGHFile('data/time.yaml', '新内容', 'chore: update time');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'data/time.yaml',
            message: 'chore: update time',
            content: encode('新内容'),
        });
        expect(logSuccess).toHaveBeenCalledWith('Updated GitHub file "data/time.yaml".');
    });

    it('携带 sha 时透传', async () => {
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.createOrUpdateFileContents.mockResolvedValue({});

        await writeGHFile('data/time.yaml', '新内容', 'chore: update time', 'sha-1');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'data/time.yaml',
            message: 'chore: update time',
            content: encode('新内容'),
            sha: 'sha-1',
        });
    });

    it('携带 sha 和 branch 时透传', async () => {
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        mocks.createOrUpdateFileContents.mockResolvedValue({});

        await writeGHFile('task.json', '新内容', 'chore: update task', 'sha-1', 'bot-state');

        expect(mocks.createOrUpdateFileContents).toHaveBeenCalledWith({
            owner: 'Saoutax',
            repo: 'WikiBots',
            path: 'task.json',
            message: 'chore: update task',
            content: encode('新内容'),
            sha: 'sha-1',
            branch: 'bot-state',
        });
    });

    it('写入失败透传错误并输出 logger.error', async () => {
        const logError = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        const logSuccess = vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        const error = new Error('forbidden');
        mocks.createOrUpdateFileContents.mockRejectedValue(error);

        await expect(writeGHFile('path', 'content', 'message')).rejects.toBe(error);
        expect(logError).toHaveBeenCalledWith('Failed to write GitHub file "path":', error);
        expect(logSuccess).not.toHaveBeenCalled();
    });
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

it('写入凭证缺失时不发起请求', async () => {
    vi.stubEnv('GITHUB_TOKEN', '');
    mocks.createOrUpdateFileContents.mockClear();
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    await expect(writeGHFile('file', 'content', 'message')).rejects.toThrow('GITHUB_TOKEN');
    expect(mocks.createOrUpdateFileContents).not.toHaveBeenCalled();
});
