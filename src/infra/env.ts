import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

/** 仅由可执行入口加载本地配置，工作流直接使用注入的环境变量。 */
const loadEnvironment = (): void => {
    if (!process.env.GITHUB_ACTIONS && existsSync('.env')) {
        loadEnvFile();
    }
};

const requireEnv = (key: string): string => {
    const value = process.env[key];
    if (!value?.trim()) {
        throw new Error(`Missing required environment variable: ${key}.`);
    }
    return value;
};
export { loadEnvironment, requireEnv };
