import { z } from 'zod';
import type { Config } from './types';

const envSchema = z.object({
    API_USER_AGENT: z.string().default(''),
    ZH_BOT: z.string().default(''),
    ZH_MAIN: z.string().default(''),
    CM_BOT: z.string().default(''),
    CM_MAIN: z.string().default(''),
    VJP_BOT: z.string().default(''),
    VJP_MAIN: z.string().default(''),
    UEW_CF: z.string().optional(),
    UEW_BOT: z.string().default(''),
    UEW_MAIN: z.string().default(''),
    QW_BOT: z.string().default(''),
    QW_MAIN: z.string().default(''),
    MH_BOT: z.string().default(''),
    MH_MAIN: z.string().default(''),
});

const readConfig = (): Config => {
    const env = envSchema.parse(process.env);

    return {
        useragent: `${env.API_USER_AGENT} (Github Actions; Saoutax-bot) `,
        zh: {
            api: 'https://mzh.moegirl.org.cn/api.php',
            accounts: {
                bot: {
                    name: '机娘亚衣琴@saoutaxbot',
                    password: env.ZH_BOT,
                },
                main: {
                    name: 'SaoMikoto@SaoMikoto',
                    password: env.ZH_MAIN,
                },
            },
        },
        cm: {
            api: 'https://commons.moegirl.org.cn/api.php',
            accounts: {
                bot: {
                    name: '机娘亚衣琴@saoutaxbot',
                    password: env.CM_BOT,
                },
                main: {
                    name: 'SaoMikoto@saomikoto',
                    password: env.CM_MAIN,
                },
            },
        },
        vjp: {
            api: 'https://voca.wiki/api.php',
            accounts: {
                bot: {
                    name: 'MisakaNetwork@MisakaNetwork',
                    password: env.VJP_BOT,
                },
                main: {
                    name: 'SaoMikoto@saomikoto',
                    password: env.VJP_MAIN,
                },
            },
        },
        uew: {
            api: 'https://unitedearth.wiki/api.php',
            ...(env.UEW_CF !== undefined ? { cf: env.UEW_CF } : {}),
            accounts: {
                bot: {
                    name: 'Saoutax-bot@saoutaxbot',
                    password: env.UEW_BOT,
                },
                main: {
                    name: 'SaoMikoto@SaoMikoto',
                    password: env.UEW_MAIN,
                },
            },
        },
        qw: {
            api: 'https://www.qiuwenbaike.cn/api.php',
            useragent: `${env.API_USER_AGENT} (Github Actions; Saoutax-bot; Qiuwen/1.1)`,
            accounts: {
                bot: {
                    name: 'Saoutax-bot@Saoutax-bot',
                    password: env.QW_BOT,
                },
                main: {
                    name: 'SaoMikoto@SaoMikoto',
                    password: env.QW_MAIN,
                },
            },
        },
        elaina: {
            api: 'https://elaina.miraheze.org/w/api.php',
            accounts: {
                bot: {
                    name: 'MisakaNetwork@MisakaNetwork',
                    password: env.MH_BOT,
                },
                main: {
                    name: 'Saoutax@Saoutax',
                    password: env.MH_MAIN,
                },
            },
        },
    };
};
export { readConfig };
