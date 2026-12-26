import { type Mock, vi } from 'vitest';
import type { MediaWikiApi } from 'wiki-saikou';
import type { SiteId as Site } from '#api';
import type * as EnvModule from '#infra/env';

// 仅站点脚本测试按用例重新加载模块，并行冷启动可能超过默认的 5 秒。
vi.setConfig({ testTimeout: 15_000 });

/** 模拟可返回任意响应的异步 API 方法签名 */
type MockProcedure = (...args: Parameters<Mock>) => Promise<unknown>;

/** 模拟可返回任意响应的异步 API 方法 */
type MockFn = Mock<MockProcedure>;

interface ApiStub {
    /** 可直接传给 BotInstance 或 archiveList 等函数的 API 实例 */
    api: MediaWikiApi;
    /** 对应 api.post：query、recentchanges、querypage 等请求 */
    post: MockFn;
    /** 对应 api.postWithToken：edit、delete、protect 等写请求 */
    postWithToken: MockFn;
    /** 对应 api.get：meta=siteinfo 等请求 */
    get: MockFn;
    /** 对应 api.login，脚本层 mock 的 run 不会调用 */
    login: MockFn;
}

/**
 * bot 脚本测试运行时。
 *
 * 状态放在 `vi.hoisted` 中，保证 `vi.mock` 工厂与测试文件共享同一份实例；
 * 每次调用入口前重置模拟数据，入口返回时任务已结束。
 */
const runtime = vi.hoisted(() => {
    const makeStub = (): ApiStub => {
        const post = vi.fn<MockProcedure>();
        const postWithToken = vi.fn<MockProcedure>();
        const get = vi.fn<MockProcedure>();
        const login = vi.fn<MockProcedure>();

        return {
            api: { post, postWithToken, get, login } as unknown as MediaWikiApi,
            post,
            postWithToken,
            get,
            login,
        };
    };

    const makeLogger = () => ({
        start: vi.fn<(...args: unknown[]) => void>(),
        info: vi.fn<(...args: unknown[]) => void>(),
        success: vi.fn<(...args: unknown[]) => void>(),
        warn: vi.fn<(...args: unknown[]) => void>(),
        error: vi.fn<(...args: unknown[]) => void>(),
        log: vi.fn<(...args: unknown[]) => void>(),
    });

    const state = {
        stubs: {
            zh: makeStub(),
            cm: makeStub(),
            vjp: makeStub(),
            uew: makeStub(),
            qw: makeStub(),
            elaina: makeStub(),
        } as Record<Site, ApiStub>,
        /** 供测试断言的 logger mock */
        logger: makeLogger(),
        /** 已登记的 run() 调用参数 */
        targets: [] as unknown[],
        /** 任务抛出的异常 */
        errors: [] as unknown[],
        /** getTimeData 返回值 */
        timeData: '2026-01-01T00:00:00.000Z' as string | undefined,
        /** updateTimeData 调用记录 */
        timeDataUpdates: [] as Array<[string, string]>,
        /** readTaskState 返回的各任务状态 */
        taskStates: {} as Record<string, Record<string, unknown>>,
        /** updateTaskState 实际写入记录 */
        taskStateUpdates: [] as Array<{
            name: string;
            message: string;
            state: Record<string, unknown>;
        }>,
        async execute(this: void, targets: unknown, task: () => Promise<void>) {
            state.targets.push(targets);
            try {
                await task();
            } catch (error) {
                state.errors.push(error);
            }
        },
        reset(): void {
            vi.resetModules();
            state.targets.length = 0;
            state.errors.length = 0;
            state.timeDataUpdates.length = 0;
            state.timeData = '2026-01-01T00:00:00.000Z';
            state.taskStates = {};
            state.taskStateUpdates.length = 0;

            for (const stub of Object.values(state.stubs)) {
                stub.post.mockReset();
                stub.postWithToken.mockReset();
                stub.get.mockReset();
                stub.login.mockReset();
            }

            for (const fn of Object.values(state.logger)) {
                fn.mockReset();
            }
        },
        result() {
            return {
                errors: [...state.errors],
                targets: [...state.targets],
                updates: [...state.timeDataUpdates],
            };
        },
    };

    return state;
});

vi.mock('#infra/env', async original => ({
    ...(await original<typeof EnvModule>()),
    loadEnvironment: () => undefined,
}));
vi.mock('#runner', async () => {
    const { BotInstance } = await import('#lib');
    const context = (site: Site) => {
        const api = runtime.stubs[site].api;
        return { api, bot: new BotInstance(api) };
    };
    return {
        run: (targets: Site | Site[], task: (ctx: unknown) => Promise<void>) =>
            runtime.execute(targets, () =>
                task(
                    typeof targets === 'string'
                        ? context(targets)
                        : Object.fromEntries(targets.map(site => [site, context(site)])),
                ),
            ),
    };
});

vi.mock('#infra/rate-limit', () => ({
    createRateLimiter: () => ({
        run: <T>(fn: () => Promise<T>) => fn(),
        map: <T, R>(items: readonly T[], fn: (item: T, index: number) => Promise<R>) =>
            Promise.all(items.map((item, index) => fn(item, index))),
    }),
}));

vi.mock('#infra/logger', () => ({
    logger: runtime.logger,
    pluralize: (count: number, singular: string, plural = `${singular}s`): string =>
        `${count} ${count === 1 ? singular : plural}`,
}));

vi.mock('#state', () => ({
    stateBranch: 'bot-state',
    getTimeData: () => Promise.resolve(runtime.timeData),
    updateTimeData: (name: string, time: string) => {
        runtime.timeDataUpdates.push([name, time]);
        return Promise.resolve();
    },
    readTaskState: (name: string) =>
        Promise.resolve(structuredClone(runtime.taskStates[name] ?? {})),
    updateTaskState: (
        name: string,
        message: string,
        updater: (state: Record<string, unknown>) => Record<string, unknown> | undefined,
    ) => {
        const current = structuredClone(runtime.taskStates[name] ?? {});
        const next = updater(current);
        if (next === undefined) {
            return Promise.resolve(false);
        }
        runtime.taskStates[name] = next;
        runtime.taskStateUpdates.push({ name, message, state: next });
        return Promise.resolve(true);
    },
}));

/**
 * 由编辑请求体还原页面修改后的完整内容。
 *
 * - 全量编辑（带 `text`）直接返回新正文；
 * - 追加编辑（带 `appendtext`）拼接在修改前的内容之后，用于断言存档页的完整前后内容。
 *
 * @param body - postWithToken 的请求体
 * @param before - 修改前的完整页面内容
 * @returns 修改后的完整页面内容
 */
const editedPage = (body: { text?: unknown; appendtext?: unknown }, before = ''): string => {
    if (typeof body.text === 'string') {
        return body.text;
    }
    return `${before}${typeof body.appendtext === 'string' ? body.appendtext : ''}`;
};

export { runtime, editedPage };
export type { ApiStub, MockFn };
