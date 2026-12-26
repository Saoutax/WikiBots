import type { MediaWikiApi } from 'wiki-saikou';
import { logger } from '#infra';
import { readCredentials, type SiteAccount, sites } from './config';

class Login {
    constructor(private readonly api: MediaWikiApi) {}

    async login({ site, account }: SiteAccount): ReturnType<MediaWikiApi['login']> {
        const sitename = sites[site].name;
        const { name, password } = readCredentials({ site, account });
        const res = await this.api.login(name, password, undefined, { retry: 25, noCache: true });
        logger.success(`Logged in to ${sitename} as User:${res.lgusername}.`);
        return res;
    }
}

export { Login };
