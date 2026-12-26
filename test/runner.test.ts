import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '#api';
import type * as ApiModule from '#api';
import { sites } from '#api/config';
import { loadEnvironment, logger } from '#infra';
import type * as EnvModule from '#infra/env';
import { notifyRun } from '#notify';
import type * as NotifyModule from '#notify';
import { run } from '#runner';
import { createApiStub } from './helpers/api';

vi.mock('#api', async original => ({
    ...(await original<typeof ApiModule>()),
    createApi: vi.fn<typeof createApi>(),
}));
vi.mock('#infra/env', async original => ({
    ...(await original<typeof EnvModule>()),
    loadEnvironment: vi.fn<typeof loadEnvironment>(),
}));

vi.mock('#notify', async importOriginal => {
    const actual = await importOriginal<typeof NotifyModule>();
    return { ...actual, notifyRun: vi.fn<typeof notifyRun>(actual.notifyRun) };
});

describe('run', () => {
    let savedExitCode: typeof process.exitCode;
    let savedReporters: typeof logger.options.reporters;

    beforeEach(() => {
        savedExitCode = process.exitCode;
        vi.mocked(createApi).mockReset();
        vi.mocked(loadEnvironment).mockReset();
        savedReporters = [...logger.options.reporters];
        logger.setReporters([]);
        vi.mocked(notifyRun).mockClear();
        vi.stubEnv('FEISHU_APP_ID', '');
        vi.stubEnv('ZH_BOT', 'zh-test');
        vi.stubEnv('VJP_MAIN', 'vjp-test');
        vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    });

    afterEach(() => {
        process.exitCode = savedExitCode;
        logger.setReporters(savedReporters);
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('环境加载失败时不创建客户端，恢复日志并报告失败', async () => {
        const original = console.log;
        vi.mocked(loadEnvironment).mockImplementationOnce(() => {
            throw new Error('Invalid environment.');
        });
        vi.mocked(notifyRun).mockResolvedValueOnce(undefined);
        const task = vi.fn<() => Promise<void>>();
        await run('zh', task);
        expect(createApi).not.toHaveBeenCalled();
        expect(task).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
        expect(console.log).toBe(original);
        expect(notifyRun).toHaveBeenCalledWith(
            expect.objectContaining({ ok: false, sites: ['zh'] }),
        );
    });

    it('重复的站点标识在登录前被拒绝', async () => {
        const task = vi.fn<() => Promise<void>>();
        vi.mocked(notifyRun).mockResolvedValueOnce(undefined);
        await run(['zh', 'zh'], task);
        expect(createApi).not.toHaveBeenCalled();
        expect(task).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
    });

    it('使用已加载的环境判断模拟运行，站点数组即使只有一项也按站点名访问', async () => {
        const stub = createApiStub();
        vi.mocked(loadEnvironment).mockImplementationOnce(() => {
            vi.stubEnv('DRY_RUN', 'true');
        });
        vi.mocked(createApi).mockReturnValue(stub.api);
        stub.login.mockResolvedValue({ lgusername: 'bot' });
        const task = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
        await run(
            ['zh'],
            async ({ zh }) => {
                expect(zh.api).toBe(stub.api);
                await task();
            },
            { notify: true },
        );
        expect(task).toHaveBeenCalledTimes(1);
        expect(notifyRun).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(savedExitCode);
    });

    describe.each([undefined, false, true])('notify=%s', notify => {
        it.each(['login', 'task'] as const)('%s 失败时强制通知并包含日志', async phase => {
            const stub = createApiStub();
            vi.mocked(createApi).mockReturnValue(stub.api);
            const methods = ['log', 'info', 'warn', 'error'] as const;
            const originals = methods.map(method =>
                vi.spyOn(console, method).mockImplementation(() => undefined),
            );
            const failure = new Error(`${phase} failed`);
            stub.login.mockImplementation(() => {
                console.info('login started');
                if (phase === 'login') {
                    return Promise.reject(failure);
                }
                return Promise.resolve({ lgusername: 'bot' });
            });
            const task = vi.fn<() => Promise<void>>().mockRejectedValue(failure);
            vi.mocked(notifyRun).mockResolvedValueOnce(undefined);

            await run('zh', task, { notify: notify ?? false });

            expect(notifyRun).toHaveBeenCalledExactlyOnceWith({
                ok: false,
                sites: ['zh'],
                durationMs: expect.any(Number),
                log: expect.any(String),
            });
            const log = vi.mocked(notifyRun).mock.calls[0]?.[0].log;
            expect(log).toContain('Task started at ');
            expect(log).toContain('login started');
            expect(log).toContain(`${phase} failed`);
            expect(log).toContain('Task finished at ');
            expect(process.exitCode).toBe(1);
            expect(task).toHaveBeenCalledTimes(phase === 'login' ? 0 : 1);
            methods.forEach((method, index) => {
                expect(console[method]).toBe(originals[index]);
            });
        });

        it('成功时仅在开启通知时发送并恢复 console', async () => {
            const stub = createApiStub();
            vi.mocked(createApi).mockReturnValue(stub.api);
            const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
            stub.login.mockResolvedValue({ lgusername: 'bot' });
            if (notify) {
                vi.mocked(notifyRun).mockResolvedValueOnce(undefined);
            }

            await run('zh', () => Promise.resolve(), { notify: notify ?? false });

            expect(notifyRun).toHaveBeenCalledTimes(notify ? 1 : 0);
            expect(vi.mocked(notifyRun).mock.calls.map(([params]) => params.ok)).toEqual(
                notify ? [true] : [],
            );
            expect(console.log).toBe(log);
            expect(process.exitCode).toBe(savedExitCode);
        });
    });

    it('通知意外抛错时仍恢复 console', async () => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: 'bot' });
        vi.mocked(notifyRun).mockRejectedValueOnce(new Error('unexpected notification failure'));

        await expect(run('zh', () => Promise.resolve(), { notify: true })).rejects.toThrow(
            'unexpected notification failure',
        );

        expect(console.log).toBe(log);
    });

    it('单个目标登录后执行 task 并输出起止时间', async () => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        const start = vi.spyOn(logger, 'start');
        const info = vi.spyOn(logger, 'info');
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => Promise.resolve());
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });

        await run('zh', task);

        expect(loadEnvironment).toHaveBeenCalledBefore(vi.mocked(createApi));
        expect(createApi).toHaveBeenCalledExactlyOnceWith('zh');
        expect(task).toHaveBeenCalledWith(
            expect.objectContaining({ api: stub.api, bot: expect.anything() }),
        );
        expect(stub.login).toHaveBeenCalledWith(sites.zh.accounts.bot.name, 'zh-test', undefined, {
            retry: 25,
            noCache: true,
        });
        expect(task).toHaveBeenCalledTimes(1);
        expect(process.exitCode).toBe(savedExitCode);
        expect(start).toHaveBeenCalledWith(expect.stringMatching(/^Task started at /));
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/^Task finished at /));
    });

    it('多个目标按顺序登录后再执行 task', async () => {
        const zh = createApiStub(),
            vjp = createApiStub();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const order: string[] = [];
        zh.login.mockImplementation(() => {
            order.push('zh');
            return Promise.resolve({ lgusername: 'zh-bot' });
        });
        vjp.login.mockImplementation(() => {
            order.push('vjp');
            return Promise.resolve({ lgusername: 'vjp-main' });
        });
        const task = vi.fn<() => Promise<void>>(() => {
            order.push('task');
            return Promise.resolve();
        });

        vi.mocked(createApi).mockReturnValueOnce(zh.api).mockReturnValueOnce(vjp.api);
        await run(
            ['zh', 'vjp'],
            async contexts => {
                expect(contexts.zh.api).toBe(zh.api);
                expect(contexts.vjp.api).toBe(vjp.api);
                expect(contexts.zh.bot).not.toBe(contexts.vjp.bot);
                await task();
            },
            { accounts: { vjp: 'main' } },
        );

        expect(order).toEqual(['zh', 'vjp', 'task']);
        expect(zh.login).toHaveBeenCalledTimes(1);
        expect(vjp.login).toHaveBeenCalledWith(
            sites.vjp.accounts.main.name,
            'vjp-test',
            undefined,
            { retry: 25, noCache: true },
        );
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('登录失败时设置 process.exitCode=1 且不执行 task', async () => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        const error = vi.spyOn(logger, 'error');
        const task = vi.fn<() => Promise<void>>();
        const failure = new Error('login failed');
        stub.login.mockRejectedValue(failure);

        await run('zh', task);

        expect(process.exitCode).toBe(1);
        expect(task).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith('Failed to run task on zh:', failure);
    });

    it('task 抛错时设置 process.exitCode=1 且仍输出结束时间', async () => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        const info = vi.spyOn(logger, 'info');
        const error = vi.spyOn(logger, 'error');
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const failure = new Error('task failed');
        const task = vi.fn<() => Promise<void>>().mockRejectedValue(failure);

        await run('zh', task);

        expect(process.exitCode).toBe(1);
        expect(task).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith('Failed to run task on zh:', failure);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/^Task finished at /));
    });

    it('默认不开启飞书通知时不会发起网络请求', async () => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => Promise.resolve());
        const fetchMock = vi.fn<typeof fetch>();

        vi.stubEnv('FEISHU_APP_ID', 'cli_test');
        vi.stubEnv('FEISHU_APP_SECRET', 'secret_test');
        vi.stubEnv('FEISHU_RECEIVE_ID', 'oc_test');
        vi.stubGlobal('fetch', fetchMock);

        try {
            await run('zh', task);

            expect(fetchMock).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });

    it.each([false, true])('任务失败=%s 时飞书请求失败不影响任务退出码', async failed => {
        const stub = createApiStub();
        vi.mocked(createApi).mockReturnValue(stub.api);
        const warn = vi.spyOn(logger, 'warn');
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => {
            if (failed) {
                return Promise.reject(new Error('task failed'));
            }
            return Promise.resolve();
        });

        vi.stubEnv('FEISHU_APP_ID', 'cli_test');
        vi.stubEnv('FEISHU_APP_SECRET', 'secret_test');
        vi.stubEnv('FEISHU_RECEIVE_ID', 'oc_test');
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

        try {
            await run('zh', task, { notify: !failed });

            expect(process.exitCode).toBe(failed ? 1 : savedExitCode);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });
});
