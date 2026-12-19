import { type ConsolaInstance, type ConsolaOptions, createConsola, LogLevels } from 'consola';

const options: Partial<ConsolaOptions> & { fancy: boolean } = {
    level: LogLevels.info,
    fancy: true,
    formatOptions: {
        colors: true,
        date: false,
    },
};

/**
 * 统一的彩色日志实例（基于 consola）。
 *
 * 在本地终端与 GitHub Actions（CI）下均启用彩色与图标输出；
 * 飞书日志捕获会通过 reporter 自动剥离 ANSI 控制字符。
 */
const logger: ConsolaInstance = createConsola(options);

/**
 * 按数量返回自然英语单复数短语（如 `1 page` / `2 pages`）。
 *
 * @param count 数量
 * @param singular 单数形式
 * @param plural 复数形式（默认在单数后追加 `s`）
 * @returns 格式化后的计数短语
 */
const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
    `${count} ${count === 1 ? singular : plural}`;

export { logger, pluralize };
export type { ConsolaInstance, ConsolaReporter } from 'consola';
