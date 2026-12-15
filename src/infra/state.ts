import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { delay } from './delay';
import { readGHFile, writeGHFile } from './github';
import { dayjs } from './time';

// 兼容历史日期与分钟精度记录；先校验日历日期，避免溢出日期被自动顺延。
const timestamp = z.union([
    z.iso.datetime({ offset: true }),
    z.iso.date(),
    z.string().refine(value => dayjs.utc(value, 'YYYY-MM-DD HH:mm', true).isValid()),
]);

const timeRecordSchema = z.record(z.string(), z.string());

const parseTimeRecord = (content: string): Record<string, string> => {
    if (content.trim() === '') {
        return {};
    }
    const parsed = parse(content);
    if (parsed === undefined || parsed === null) {
        return {};
    }
    return timeRecordSchema.parse(parsed);
};

/**
 * 获取时间戳记录
 *
 * @param name 任务名称
 * @returns 时间戳，未记录时返回 undefined
 */
const getTimeData = async (name: string): Promise<string | undefined> => {
    const { content } = await readGHFile('data/time.yaml'),
        record = parseTimeRecord(content);
    const value = record[name];
    return value === undefined ? undefined : timestamp.parse(value);
};

/**
 * 更新时间戳记录
 *
 * @param name 任务名称
 * @param time 时间戳
 */
const updateTimeData = async (name: string, time: string): Promise<void> => {
    const next = dayjs(timestamp.parse(time));
    if (!next.isValid()) {
        throw new Error(`Invalid timestamp for ${name}: ${time}`);
    }

    // 不同任务共享文件；发生写冲突后基于新版本重新合并，不能重放旧快照。
    for (let attempt = 1; ; attempt++) {
        const { content, sha } = await readGHFile('data/time.yaml'),
            record = parseTimeRecord(content),
            previous = record[name];
        if (previous !== undefined) {
            const current = dayjs(timestamp.parse(previous));
            if (!current.isValid()) {
                throw new Error(`Invalid stored timestamp for ${name}: ${previous}`);
            }
            if (!next.isAfter(current)) {
                return;
            }
        }
        record[name] = time;
        try {
            await writeGHFile(
                'data/time.yaml',
                stringify(record),
                `chore: auto record last run time of ${name}`,
                sha,
            );
            return;
        } catch (error) {
            if (
                attempt >= 3 ||
                !(error instanceof Error && 'status' in error && error.status === 409)
            ) {
                throw error;
            }
            await delay(100 * attempt + Math.floor(Math.random() * 100));
        }
    }
};

export { getTimeData, updateTimeData };
