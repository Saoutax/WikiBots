import type { MediaWikiApi } from 'wiki-saikou';
import { logger } from '#infra';
import { readConfig } from './config';
import type { SiteAccount } from './types';

const SITE_NAMES: Record<SiteAccount['site'], string> = {
    zh: 'MoegirlPedia(zh)',
    cm: 'MoegirlPedia(commons)',
    vjp: 'Vocawiki',
    uew: 'United Earth Wiki',
    qw: 'QiuwenBaike',
    elaina: 'ElainaWiki',
};

class Login {
    constructor(private readonly api: MediaWikiApi) {}

    login({ site, account }: SiteAccount): ReturnType<MediaWikiApi['login']> {
        const config = readConfig();
        const sitename = SITE_NAMES[site],
            siteConfig = config[site];

        if (!siteConfig.accounts[account]) {
            return Promise.reject(new Error(`Invalid account: ${account}`));
        }

        return this.api
            .login(
                siteConfig.accounts[account].name,
                siteConfig.accounts[account].password,
                undefined,
                { retry: 25, noCache: true },
            )
            .then(res => {
                logger.success(`Logged in to ${sitename} as User:${res.lgusername}.`);
                return res;
            });
    }
}

export { Login };
