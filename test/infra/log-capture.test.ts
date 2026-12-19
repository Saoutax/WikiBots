import { afterEach, describe, expect, it, vi } from 'vitest';
import { startLogCapture, tailLog } from '@/infra/log-capture';
import { logger } from '@/infra/logger';

describe('startLogCapture', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('捕获 log/info/warn/error 输出并透传到原 console，restore 后不再捕获', () => {
        const origLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const origInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined);
        const origWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const origError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        const capture = startLogCapture();
        console.log('hello %s', 'world');
        console.info('info line');
        console.warn('warn line');
        console.error('error line');

        expect(origLog).toHaveBeenCalledWith('hello %s', 'world');
        expect(origInfo).toHaveBeenCalledWith('info line');
        expect(origWarn).toHaveBeenCalledWith('warn line');
        expect(origError).toHaveBeenCalledWith('error line');
        expect(capture.text()).toBe('hello world\ninfo line\nwarn line\nerror line');

        capture.restore();
        console.log('after restore');
        expect(capture.text()).toBe('hello world\ninfo line\nwarn line\nerror line');
    });

    it('捕获 logger 输出并剥离 ANSI 颜色控制字符，restore 后卸载 reporter', () => {
        const savedReporters = [...logger.options.reporters];
        logger.setReporters([]);

        try {
            const capture = startLogCapture();
            logger.info('\u001b[32mcolored info\u001b[0m');
            logger.success('updated %s', 'Page A');
            logger.warn('warning message');
            logger.error('error message');

            expect(capture.text()).toBe(
                '[info] colored info\n[success] updated Page A\n[warn] warning message\n[error] error message',
            );

            capture.restore();
            logger.info('after restore');
            expect(capture.text()).toBe(
                '[info] colored info\n[success] updated Page A\n[warn] warning message\n[error] error message',
            );
        } finally {
            logger.setReporters(savedReporters);
        }
    });

    it('超出 maxLines 或 maxBytes 时只保留尾部日志', () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const capture = startLogCapture({ maxLines: 3, maxBytes: 25 });
        console.log('line-1');
        console.log('line-2');
        console.log('line-3');
        console.log('line-4');

        const lines = capture.text().split('\n');
        expect(lines.length).toBeLessThanOrEqual(3);
        expect(lines.at(-1)).toBe('line-4');

        capture.restore();
    });
});

describe('tailLog', () => {
    it('按行数与字节数截断并标记 truncated', () => {
        const { tail, truncated } = tailLog('a\nb\nc\nd', 2, 100);
        expect(tail).toBe('c\nd');
        expect(truncated).toBe(true);
    });

    it('单行按字节截断尾部时不破坏多字节 UTF-8 中文字符', () => {
        // 每个中文字符占 3 字节，"甲乙丙丁" 共 12 字节；上限 7 字节应跳过残缺续字节并保留完整 "丙丁"
        const { tail, truncated } = tailLog('甲乙丙丁', 10, 7);
        expect(tail).toBe('丙丁');
        expect(tail).not.toContain('\uFFFD');
        expect(truncated).toBe(true);
    });
});
