import { MediaWikiApi } from 'wiki-saikou';
import { type SiteId, sites } from './config';
import { installDryRunInterceptor } from './dry-run-interceptor';

/**
 * 按站点创建 MediaWikiApi 实例
 *
 * 站点差异（专属 user-agent、附加请求头）统一由 config 字段声明。
 *
 * @param site - 站点标识
 * @returns MediaWikiApi 实例
 */
const createApi = (site: SiteId): MediaWikiApi => {
    const config = sites[site];
    const cf = 'cfEnv' in config ? process.env[config.cfEnv] : undefined;
    const suffix = 'suffix' in config ? config.suffix : '';
    const useragent = `${process.env.API_USER_AGENT ?? ''} (Github Actions; Saoutax-bot${suffix})`;
    const instance = new MediaWikiApi({
        baseURL: config.api,
        fexiosConfigs: {
            headers: {
                'user-agent': useragent,
                ...(cf !== undefined ? { 'saoutax-bot': cf } : {}),
            },
        },
    });
    return installDryRunInterceptor(instance);
};

const createTarget = (site: SiteId): { api: MediaWikiApi; site: SiteId } => ({
    site,
    api: createApi(site),
});
export { createApi, createTarget };
