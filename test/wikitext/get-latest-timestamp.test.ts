import { describe, expect, it } from 'vitest';
import { getLatestTimestamp } from '@/wikitext/get-latest-timestamp';

describe('getLatestTimestamp', () => {
    it.each([
        ['2024年1月1日 12:00 (UTC+0)', '2024-01-01T12:00:00.000Z'],
        ['2024年1月1日 12:00 (UTC-0)', '2024-01-01T12:00:00.000Z'],
        ['2024年1月1日 12:00 (UTC+00:00)', '2024-01-01T12:00:00.000Z'],
        ['2024年1月1日 12:00 (UTC+05:30)', '2024-01-01T06:30:00.000Z'],
        ['2024年1月1日 12:00 (UTC-00:30)', '2024-01-01T12:30:00.000Z'],
        ['2024年1月1日 12:00 (UTC+13)', '2023-12-31T23:00:00.000Z'],
        ['2024年1月1日 12:00 (UTC+14)', '2023-12-31T22:00:00.000Z'],
        ['2024年1月1日 (星期一) 12:00 (UTC)', '2024-01-01T12:00:00.000Z'],
        ['2024年1月1日 12:00:30 (CST)', '2024-01-01T04:00:30.000Z'],
        ['2024年1月1日 (月) 12:00 (UTC+8)', '2024-01-01T04:00:00.000Z'],
        ['2024年1月1日 00:00（JST）', '2023-12-31T15:00:00.000Z'],
        ['2024年1月1日 23:30 (UTC-5)', '2024-01-02T04:30:00.000Z'],
    ])('按签名时区解析 %s', (signature, expected) => {
        expect(getLatestTimestamp(signature)?.toISOString()).toBe(expected);
    });

    it('按实际时间而非表盘时间取最新签名', () => {
        const content = [
            '2024年1月1日 12:00 (CST)',
            '2024年1月1日 05:00 (UTC)',
            '2024年1月1日 13:30 (JST)',
        ].join('\n');
        expect(getLatestTimestamp(content)?.toISOString()).toBe('2024-01-01T05:00:00.000Z');
    });

    it('无匹配时返回 undefined', () => {
        expect(getLatestTimestamp('这里没有任何签名时间戳')).toBeUndefined();
    });

    it('非法月份不匹配', () => {
        expect(getLatestTimestamp('2024年13月1日 12:00 (CST)')).toBeUndefined();
    });
});
