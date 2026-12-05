import { describe, expect, it } from 'vitest';
import { dayjs } from '@/infra/time';
import { getLatestTimestamp } from '@/wikitext/get-latest-timestamp';

/**
 * 现行为：解析时间戳时忽略时区后缀，一律按 UTC 处理。
 */
const parsedAsUtc = (input: string): number | undefined => getLatestTimestamp(input)?.valueOf();

const utcValue = (expected: string): number => dayjs.utc(expected, 'YYYY-MM-DD HH:mm').valueOf();

describe('getLatestTimestamp', () => {
    it('解析 CST 时间戳', () => {
        expect(parsedAsUtc('2024年1月1日 12:00 (CST)')).toBe(utcValue('2024-01-01 12:00'));
    });

    it('忽略星期后缀', () => {
        expect(parsedAsUtc('2024年1月1日 (星期一) 12:00 (UTC)')).toBe(utcValue('2024-01-01 12:00'));
    });

    it('忽略 (月) 星期缩写与 UTC+8 时区后缀', () => {
        expect(parsedAsUtc('2024年1月1日 (月) 12:00 (UTC+8)')).toBe(utcValue('2024-01-01 12:00'));
    });

    it('秒为可选部分', () => {
        expect(parsedAsUtc('2024年1月1日 12:00:30 (CST)')).toBe(utcValue('2024-01-01 12:00'));
    });

    it('解析 JST 时间戳', () => {
        expect(parsedAsUtc('2024年1月1日 12:00 (JST)')).toBe(utcValue('2024-01-01 12:00'));
    });

    it('不同时区后缀一律按 UTC 处理', () => {
        const timestamps = [
            getLatestTimestamp('2024年1月1日 12:00 (CST)'),
            getLatestTimestamp('2024年1月1日 12:00 (UTC)'),
            getLatestTimestamp('2024年1月1日 12:00 (UTC+8)'),
            getLatestTimestamp('2024年1月1日 12:00 (JST)'),
        ].map(timestamp => timestamp?.valueOf());

        expect(new Set(timestamps).size).toBe(1);
        expect(timestamps[0]).toBe(utcValue('2024-01-01 12:00'));
    });

    it('多个时间戳取最新', () => {
        const content = [
            '2024年1月1日 12:00 (CST)',
            '2024年6月1日 12:00 (CST)',
            '2024年3月1日 12:00 (CST)',
        ].join('\n');

        expect(parsedAsUtc(content)).toBe(utcValue('2024-06-01 12:00'));
    });

    it('无匹配时返回 undefined', () => {
        expect(getLatestTimestamp('这里没有任何签名时间戳')).toBeUndefined();
    });

    it('非法月份不匹配', () => {
        expect(getLatestTimestamp('2024年13月1日 12:00 (CST)')).toBeUndefined();
    });
});
