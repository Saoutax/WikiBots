import { describe, expect, it } from 'vitest';
import { logger, pluralize } from '@/infra/logger';

describe('pluralize', () => {
    it('按数量返回自然英语单复数短语', () => {
        expect(pluralize(0, 'page')).toBe('0 pages');
        expect(pluralize(1, 'page')).toBe('1 page');
        expect(pluralize(2, 'page')).toBe('2 pages');
        expect(pluralize(1, 'entry', 'entries')).toBe('1 entry');
        expect(pluralize(3, 'entry', 'entries')).toBe('3 entries');
    });
});

describe('logger', () => {
    it('启用彩色输出并暴露常用日志方法', () => {
        expect(logger.options.formatOptions.colors).toBe(true);
        expect(logger.options.formatOptions.date).toBe(false);
        expect(typeof logger.start).toBe('function');
        expect(typeof logger.info).toBe('function');
        expect(typeof logger.success).toBe('function');
        expect(typeof logger.warn).toBe('function');
        expect(typeof logger.error).toBe('function');
    });
});
