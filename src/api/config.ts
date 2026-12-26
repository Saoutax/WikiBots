import { requireEnv } from '#infra';

interface SiteDefinition {
    name: string;
    api: string;
    accounts: Record<string, { name: string; passwordEnv: string }>;
    suffix?: string;
    cfEnv?: string;
}
const sites = {
    zh: {
        name: 'MoegirlPedia(zh)',
        api: 'https://mzh.moegirl.org.cn/api.php',
        accounts: {
            bot: { name: '机娘亚衣琴@saoutaxbot', passwordEnv: 'ZH_BOT' },
            main: { name: 'SaoMikoto@SaoMikoto', passwordEnv: 'ZH_MAIN' },
        },
    },
    cm: {
        name: 'MoegirlPedia(commons)',
        api: 'https://commons.moegirl.org.cn/api.php',
        accounts: {
            bot: { name: '机娘亚衣琴@saoutaxbot', passwordEnv: 'CM_BOT' },
            main: { name: 'SaoMikoto@saomikoto', passwordEnv: 'CM_MAIN' },
        },
    },
    vjp: {
        name: 'Vocawiki',
        api: 'https://voca.wiki/api.php',
        accounts: {
            bot: { name: 'MisakaNetwork@MisakaNetwork', passwordEnv: 'VJP_BOT' },
            main: { name: 'SaoMikoto@saomikoto', passwordEnv: 'VJP_MAIN' },
        },
    },
    uew: {
        name: 'United Earth Wiki',
        api: 'https://unitedearth.wiki/api.php',
        cfEnv: 'UEW_CF',
        accounts: {
            bot: { name: 'Saoutax-bot@saoutaxbot', passwordEnv: 'UEW_BOT' },
            main: { name: 'SaoMikoto@SaoMikoto', passwordEnv: 'UEW_MAIN' },
        },
    },
    qw: {
        name: 'QiuwenBaike',
        api: 'https://www.qiuwenbaike.cn/api.php',
        suffix: '; Qiuwen/1.1',
        accounts: {
            bot: { name: 'Saoutax-bot@Saoutax-bot', passwordEnv: 'QW_BOT' },
            main: { name: 'SaoMikoto@SaoMikoto', passwordEnv: 'QW_MAIN' },
        },
    },
    elaina: {
        name: 'ElainaWiki',
        api: 'https://elaina.miraheze.org/w/api.php',
        accounts: {
            bot: { name: 'MisakaNetwork@MisakaNetwork', passwordEnv: 'MH_BOT' },
            main: { name: 'Saoutax@Saoutax', passwordEnv: 'MH_MAIN' },
        },
    },
} as const satisfies Record<string, SiteDefinition>;
type SiteId = keyof typeof sites;
type SiteAccount = {
    [S in SiteId]: { site: S; account: keyof (typeof sites)[S]['accounts'] };
}[SiteId];
const isSite = (value: string): value is SiteId => Object.hasOwn(sites, value);
const readCredentials = ({ site, account }: SiteAccount): { name: string; password: string } => {
    const { name, passwordEnv } = sites[site].accounts[account];
    return { name, password: requireEnv(passwordEnv) };
};
export { sites, isSite, readCredentials };
export type { SiteAccount, SiteId };
