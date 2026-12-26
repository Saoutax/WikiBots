import { afterEach, describe, expect, it, vi } from 'vitest';
import { sites } from '#api/config';
import { Login } from '#api/login';
import { logger } from '#infra';
import { createApiStub } from '../helpers/api';

const zhBot = sites.zh.accounts.bot;

describe('Login', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('合法账号按配置调用 api.login 并输出站点名', async () => {
        const stub = createApiStub();
        const log = vi.spyOn(logger, 'success').mockImplementation(() => undefined);
        stub.login.mockResolvedValue({ lgusername: '机娘亚衣琴@saoutaxbot' });

        vi.stubEnv('ZH_BOT', 'test');
        const result = await new Login(stub.api).login({ site: 'zh', account: 'bot' });

        expect(result).toEqual({ lgusername: '机娘亚衣琴@saoutaxbot' });
        expect(stub.login).toHaveBeenCalledTimes(1);
        expect(stub.login).toHaveBeenCalledWith(zhBot.name, 'test', undefined, {
            retry: 25,
            noCache: true,
        });
        expect(log).toHaveBeenCalledTimes(1);
        expect(String(log.mock.calls[0]?.[0])).toContain('MoegirlPedia(zh)');
    });

    it('缺少所选凭证时拒绝登录且不调用 api.login', async () => {
        const stub = createApiStub();
        vi.spyOn(logger, 'success').mockImplementation(() => undefined);

        vi.stubEnv('ZH_BOT', '  ');
        await expect(new Login(stub.api).login({ site: 'zh', account: 'bot' })).rejects.toThrow(
            'ZH_BOT',
        );
        expect(stub.login).not.toHaveBeenCalled();
    });
});
