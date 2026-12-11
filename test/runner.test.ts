import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import config from '@/api/config';
import { notifyRun } from '@/notify';
import type * as NotifyModule from '@/notify';
import { run } from '@/runner';
import { createApiStub } from './helpers/api';

vi.mock('@/notify', async importOriginal => {
    const actual = await importOriginal<typeof NotifyModule>();
    return { ...actual, notifyRun: vi.fn<typeof notifyRun>(actual.notifyRun) };
});

describe('run', () => {
    let savedExitCode: typeof process.exitCode;

    beforeEach(() => {
        savedExitCode = process.exitCode;
        vi.mocked(notifyRun).mockClear();
        vi.stubEnv('FEISHU_APP_ID', '');
        vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    });

    afterEach(() => {
        process.exitCode = savedExitCode;
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    describe.each([undefined, false, true])('notify=%s', notify => {
        it.each(['login', 'task'] as const)('%s 失败时强制通知并包含日志', async phase => {
            const stub = createApiStub();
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

            await run({ api: stub.api, site: 'zh' }, task, notify);

            expect(notifyRun).toHaveBeenCalledExactlyOnceWith({
                ok: false,
                sites: ['zh'],
                durationMs: expect.any(Number),
                log: expect.any(String),
            });
            const log = vi.mocked(notifyRun).mock.calls[0]?.[0].log;
            expect(log).toContain('Start time:');
            expect(log).toContain('login started');
            expect(log).toContain(`${phase} failed`);
            expect(log).toContain('End time:');
            expect(process.exitCode).toBe(1);
            expect(task).toHaveBeenCalledTimes(phase === 'login' ? 0 : 1);
            methods.forEach((method, index) => {
                expect(console[method]).toBe(originals[index]);
            });
        });

        it('成功时仅在开启通知时发送并恢复 console', async () => {
            const stub = createApiStub();
            const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
            stub.login.mockResolvedValue({ lgusername: 'bot' });
            if (notify) {
                vi.mocked(notifyRun).mockResolvedValueOnce(undefined);
            }

            await run({ api: stub.api, site: 'zh' }, () => Promise.resolve(), notify);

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
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: 'bot' });
        vi.mocked(notifyRun).mockRejectedValueOnce(new Error('unexpected notification failure'));

        await expect(
            run({ api: stub.api, site: 'zh' }, () => Promise.resolve(), true),
        ).rejects.toThrow('unexpected notification failure');

        expect(console.log).toBe(log);
    });

    it('单个目标登录后执行 task 并输出起止时间', async () => {
        const stub = createApiStub();
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => Promise.resolve());
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });

        await run({ api: stub.api, site: 'zh' }, task);

        expect(stub.login).toHaveBeenCalledWith(
            config.zh.accounts['bot']?.name,
            config.zh.accounts['bot']?.password,
            undefined,
            { retry: 25, noCache: true },
        );
        expect(task).toHaveBeenCalledTimes(1);
        expect(process.exitCode).toBe(savedExitCode);
        expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Start time: /));
        expect(log).toHaveBeenCalledWith(expect.stringMatching(/^End time: /));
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

        await run(
            [
                { api: zh.api, site: 'zh' },
                { api: vjp.api, site: 'vjp', account: 'main' },
            ],
            task,
        );

        expect(order).toEqual(['zh', 'vjp', 'task']);
        expect(zh.login).toHaveBeenCalledTimes(1);
        expect(vjp.login).toHaveBeenCalledWith(
            config.vjp.accounts['main']?.name,
            config.vjp.accounts['main']?.password,
            undefined,
            { retry: 25, noCache: true },
        );
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('登录失败时设置 process.exitCode=1 且不执行 task', async () => {
        const stub = createApiStub();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const task = vi.fn<() => Promise<void>>();
        stub.login.mockRejectedValue(new Error('login failed'));

        await run({ api: stub.api, site: 'zh' }, task);

        expect(process.exitCode).toBe(1);
        expect(task).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith('Failed to run task on zh:');
    });

    it('task 抛错时设置 process.exitCode=1 且仍输出结束时间', async () => {
        const stub = createApiStub();
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const task = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('task failed'));

        await run({ api: stub.api, site: 'zh' }, task);

        expect(process.exitCode).toBe(1);
        expect(task).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenCalledWith(expect.stringMatching(/^End time: /));
    });

    it('默认不开启飞书通知时不会发起网络请求', async () => {
        const stub = createApiStub();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => Promise.resolve());
        const fetchMock = vi.fn<typeof fetch>();

        vi.stubEnv('FEISHU_APP_ID', 'cli_test');
        vi.stubEnv('FEISHU_APP_SECRET', 'secret_test');
        vi.stubEnv('FEISHU_RECEIVE_ID', 'oc_test');
        vi.stubGlobal('fetch', fetchMock);

        try {
            await run({ api: stub.api, site: 'zh' }, task);

            expect(fetchMock).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });

    it.each([false, true])('任务失败=%s 时飞书请求失败不影响任务退出码', async failed => {
        const stub = createApiStub();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });
        const task = vi.fn<() => Promise<void>>().mockImplementation(() => {
            if (failed) {
                return Promise.reject(new Error('task failed'));
            }
            return Promise.resolve();
        });
        vi.spyOn(console, 'error').mockImplementation(() => undefined);

        vi.stubEnv('FEISHU_APP_ID', 'cli_test');
        vi.stubEnv('FEISHU_APP_SECRET', 'secret_test');
        vi.stubEnv('FEISHU_RECEIVE_ID', 'oc_test');
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

        try {
            await run({ api: stub.api, site: 'zh' }, task, !failed);

            expect(process.exitCode).toBe(failed ? 1 : savedExitCode);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });
});
