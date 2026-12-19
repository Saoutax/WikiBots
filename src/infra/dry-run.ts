import process from 'node:process';
import { createTwoFilesPatch } from 'diff';
import { logger } from './logger';

const actionCounts = new Map<string, number>();
let diffPrintedCount = 0;

const ANSI = {
    reset: '\u001b[0m',
    bold: '\u001b[1m',
    red: '\u001b[31m',
    green: '\u001b[32m',
    cyan: '\u001b[36m',
    dim: '\u001b[2m',
} as const;

const shouldUseColor = (): boolean =>
    !Object.hasOwn(process.env, 'NO_COLOR') && process.env.FORCE_COLOR !== '0';

const formatMeta = (meta?: Record<string, unknown>): string => {
    if (!meta) {
        return '';
    }
    const entries = Object.entries(meta).filter(([, value]) => value !== undefined && value !== '');
    if (entries.length === 0) {
        return '';
    }
    return entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(', ');
};

const colorizePatch = (patch: string): string => {
    if (!shouldUseColor()) {
        return patch;
    }
    return patch
        .split('\n')
        .map(line => {
            if (line.startsWith('===') || line.startsWith('Index:')) {
                return `${ANSI.dim}${line}${ANSI.reset}`;
            }
            if (line.startsWith('---') || line.startsWith('+++')) {
                return `${ANSI.bold}${line}${ANSI.reset}`;
            }
            if (line.startsWith('@@')) {
                return `${ANSI.cyan}${line}${ANSI.reset}`;
            }
            if (line.startsWith('+')) {
                return `${ANSI.green}${line}${ANSI.reset}`;
            }
            if (line.startsWith('-')) {
                return `${ANSI.red}${line}${ANSI.reset}`;
            }
            return line;
        })
        .join('\n');
};

const countChangedLines = (patch: string): { added: number; removed: number } => {
    let added = 0;
    let removed = 0;
    for (const line of patch.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
            added += 1;
        } else if (line.startsWith('-') && !line.startsWith('---')) {
            removed += 1;
        }
    }
    return { added, removed };
};

/**
 * 判断当前是否处于 dry-run 调试模式（支持 `--dry-run` 或 `DRY_RUN=1` / `DRY_RUN=true`）
 */
const isDryRun = (): boolean => {
    if (process.argv.includes('--dry-run')) {
        return true;
    }
    const env = process.env.DRY_RUN?.trim().toLowerCase();
    return env === '1' || env === 'true';
};

/**
 * 获取可选的 diff 打印页数上限（`DRY_RUN_LIMIT`）
 */
const getDryRunLimit = (): number | undefined => {
    const raw = process.env.DRY_RUN_LIMIT?.trim();
    if (!raw) {
        return undefined;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/**
 * 重置单次运行内的 dry-run 计数与统计
 */
const resetDryRunCounter = (): void => {
    actionCounts.clear();
    diffPrintedCount = 0;
};

/**
 * 记录一次被拦截的写操作
 *
 * @param kind - 操作类型标识（如 `edit`、`delete`、`protect`、`state`）
 */
const recordDryRunAction = (kind: string): void => {
    actionCounts.set(kind, (actionCounts.get(kind) ?? 0) + 1);
};

/**
 * 获取当前累计的 dry-run 拦截操作统计
 */
const getDryRunSummary = (): Record<string, number> => Object.fromEntries(actionCounts.entries());

/**
 * 打印 dry-run 写操作头部信息
 *
 * @param title - 目标页面或文件标题
 * @param action - 操作类型
 * @param meta - 附加参数摘要
 */
const printDryRunHeader = (title: string, action: string, meta?: Record<string, unknown>): void => {
    const metaText = formatMeta(meta);
    const suffix = metaText ? ` (${metaText})` : '';
    logger.info(`[dry-run] ${action.toUpperCase()} ${title}${suffix}`);
};

/**
 * 计算并在终端打印彩色 unified diff
 *
 * @param title - 目标页面或文件标题
 * @param before - 修改前内容
 * @param after - 修改后内容
 * @param meta - 附加参数摘要（如 summary、tags）
 */
const printDryRunDiff = (
    title: string,
    before: string,
    after: string,
    meta?: Record<string, unknown>,
): void => {
    if (before === after) {
        logger.info(`[dry-run] No changes for ${title}.`);
        return;
    }

    const rawPatch = createTwoFilesPatch('a', 'b', before, after, 'before', 'after', {
        context: 3,
    });
    // diff 库会将非 ASCII 文件名按八进制转义，替换为原始标题以保持可读性。
    const patch = rawPatch
        .replace(/^Index: .+$/m, `Index: ${title}`)
        .replace(/^--- .+$/m, `--- ${title}\tbefore`)
        .replace(/^\+\+\+ .+$/m, `+++ ${title}\tafter`);
    const limit = getDryRunLimit();
    const { added, removed } = countChangedLines(patch);

    if (limit !== undefined && diffPrintedCount >= limit) {
        const metaText = formatMeta(meta);
        const suffix = metaText ? ` (${metaText})` : '';
        logger.info(
            `[dry-run] EDIT ${title} (+${added} -${removed})${suffix} [diff omitted: limit ${limit} reached]`,
        );
        return;
    }

    diffPrintedCount += 1;
    printDryRunHeader(title, 'edit', meta);
    logger.log(colorizePatch(patch));
};

export {
    getDryRunLimit,
    getDryRunSummary,
    isDryRun,
    printDryRunDiff,
    printDryRunHeader,
    recordDryRunAction,
    resetDryRunCounter,
};
