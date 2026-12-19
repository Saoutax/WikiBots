import pRetry from 'p-retry';
import { z } from 'zod';
import { isDryRun, printDryRunDiff, recordDryRunAction } from './dry-run';
import { readGHFile, writeGHFile } from './github';
import { dayjs } from './time';

const stateBranch = 'bot-state';
const safeTaskName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

// 兼容历史日期与分钟精度记录；先校验日历日期，避免溢出日期被自动顺延。
const timestamp = z.union([
    z.iso.datetime({ offset: true }),
    z.iso.date(),
    z.string().refine(value => dayjs.utc(value, 'YYYY-MM-DD HH:mm', true).isValid()),
]);

const taskStateSchema = z.record(z.string(), z.unknown());

const isHttpStatus = (error: unknown, status: number): boolean =>
    typeof error === 'object' && error !== null && 'status' in error && error.status === status;

const getStatePath = (name: string): string => {
    if (!safeTaskName.test(name)) {
        throw new Error(`Invalid task state name: ${name}`);
    }
    return `${name}.json`;
};

const parseTaskState = (content: string): Record<string, unknown> => {
    if (content.trim() === '') {
        return {};
    }
    const parsed: unknown = JSON.parse(content);
    return taskStateSchema.parse(parsed);
};

const formatTaskState = (state: Record<string, unknown>): string =>
    `${JSON.stringify(state, null, 2)}\n`;

const readStateFile = async (
    name: string,
): Promise<{ state: Record<string, unknown>; sha: string } | undefined> => {
    const path = getStatePath(name);
    try {
        const { content, sha } = await readGHFile(path, stateBranch);
        return { state: parseTaskState(content), sha };
    } catch (error) {
        if (isHttpStatus(error, 404)) {
            return undefined;
        }
        throw error;
    }
};

const retryOnConflict = async <T>(fn: () => Promise<T>): Promise<T> =>
    pRetry(fn, {
        retries: 2,
        minTimeout: 100,
        factor: 2,
        randomize: true,
        shouldRetry: ({ error }) => isHttpStatus(error, 409),
    });

/**
 * 读取任务状态文件（不存在时返回空对象）
 *
 * @param name 任务名称
 * @returns 状态对象
 */
const readTaskState = async (name: string): Promise<Record<string, unknown>> => {
    const file = await readStateFile(name);
    return file?.state ?? {};
};

/**
 * 基于最新版本更新任务状态文件（自动处理 409 冲突重试）
 *
 * @param name 任务名称
 * @param message 提交信息
 * @param updater 接收当前状态并返回新状态；返回 undefined 表示无需写入
 * @returns 是否实际写入了更新
 */
const updateTaskState = async (
    name: string,
    message: string,
    updater: (state: Record<string, unknown>) => Record<string, unknown> | undefined,
): Promise<boolean> => {
    const path = getStatePath(name);
    return retryOnConflict(async () => {
        const file = await readStateFile(name),
            current = file?.state ?? {},
            next = updater(structuredClone(current));
        if (next === undefined) {
            return false;
        }
        if (isDryRun()) {
            printDryRunDiff(path, formatTaskState(current), formatTaskState(next), {
                branch: stateBranch,
                message,
            });
            recordDryRunAction('state');
            return true;
        }
        await writeGHFile(path, formatTaskState(next), message, file?.sha, stateBranch);
        return true;
    });
};

/**
 * 获取时间戳记录
 *
 * @param name 任务名称
 * @returns 时间戳，未记录时返回 undefined
 */
const getTimeData = async (name: string): Promise<string | undefined> => {
    const state = await readTaskState(name),
        value = state.time;
    return value === undefined ? undefined : timestamp.parse(value);
};

/**
 * 更新时间戳记录（仅保留较新时间，并保留同任务的其他状态字段）
 *
 * @param name 任务名称
 * @param time 时间戳
 */
const updateTimeData = async (name: string, time: string): Promise<void> => {
    const next = dayjs(timestamp.parse(time));
    if (!next.isValid()) {
        throw new Error(`Invalid timestamp for ${name}: ${time}`);
    }

    await updateTaskState(name, `chore: auto record last run time of ${name}`, state => {
        const previous = state.time;
        if (previous !== undefined) {
            const parsedPrevious = timestamp.parse(previous),
                current = dayjs(parsedPrevious);
            if (!current.isValid()) {
                throw new Error(`Invalid stored timestamp for ${name}: ${parsedPrevious}`);
            }
            if (!next.isAfter(current)) {
                return undefined;
            }
        }
        return { ...state, time };
    });
};

export { getTimeData, readTaskState, stateBranch, updateTaskState, updateTimeData };
