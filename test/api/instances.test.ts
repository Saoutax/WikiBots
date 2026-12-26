import { expect, it, vi } from 'vitest';

const created = vi.hoisted(() => vi.fn<(options: unknown) => void>());
vi.mock('wiki-saikou', () => ({
    MediaWikiApi: class {
        constructor(options: unknown) {
            created(options);
        }
        postWithToken = vi.fn<() => void>();
    },
}));
it('导入公共入口不创建客户端，按需读取配置并隔离会话', async () => {
    const { createApi } = await import('#api');
    expect(created).not.toHaveBeenCalled();
    try {
        vi.stubEnv('API_USER_AGENT', 'first');
        const first = createApi('zh');
        expect(created).toHaveBeenCalledTimes(1);
        expect(created.mock.calls[0]?.[0]).toMatchObject({
            fexiosConfigs: { headers: { 'user-agent': expect.stringContaining('first') } },
        });
        vi.stubEnv('API_USER_AGENT', 'second');
        expect(createApi('zh')).not.toBe(first);
        expect(created.mock.calls[1]?.[0]).toMatchObject({
            fexiosConfigs: { headers: { 'user-agent': expect.stringContaining('second') } },
        });
    } finally {
        vi.unstubAllEnvs();
    }
});

it('站点映射拒绝原型属性并创建对应 API', async () => {
    const { isSite, createTarget } = await import('#api');
    expect(isSite('toString')).toBe(false);
    expect(isSite('qw')).toBe(true);
    const target = createTarget('qw');
    expect(target.site).toBe('qw');
    expect(created.mock.calls.at(-1)?.[0]).toMatchObject({
        baseURL: 'https://www.qiuwenbaike.cn/api.php',
    });
});
