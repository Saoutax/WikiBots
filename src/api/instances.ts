import { MediaWikiApi } from 'wiki-saikou';
import config from './config';
import { installDryRunInterceptor } from './dry-run-interceptor';
import type { SiteAccount } from './types';

/**
 * 按站点创建 MediaWikiApi 实例
 *
 * 站点差异（专属 user-agent、附加请求头）统一由 config 字段声明。
 *
 * @param site - 站点标识
 * @returns MediaWikiApi 实例
 */
const createApi = (site: SiteAccount['site']) => {
    const { api, cf, useragent } = config[site];
    const instance = new MediaWikiApi({
        baseURL: api,
        fexiosConfigs: {
            headers: {
                'user-agent': useragent ?? config.useragent,
                ...(cf !== undefined ? { 'saoutax-bot': cf } : {}),
            },
        },
    });
    return installDryRunInterceptor(instance);
};

const zhapi = createApi('zh'),
    cmapi = createApi('cm'),
    vjpapi = createApi('vjp'),
    uewapi = createApi('uew'),
    qwapi = createApi('qw'),
    elainaapi = createApi('elaina');

export { cmapi, zhapi, vjpapi, uewapi, qwapi, elainaapi };
