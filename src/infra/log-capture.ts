import { format, stripVTControlCharacters } from 'node:util';
import { type ConsolaReporter, logger } from './logger';

interface LogCaptureOptions {
    /** 保留的最大行数，默认 2000 */
    maxLines?: number;
    /** 保留的最大字节数，默认 256 KB */
    maxBytes?: number;
}

interface LogCapture {
    /** 获取当前捕获的日志文本 */
    text: () => string;
    /** 恢复原始 console 方法 */
    restore: () => void;
}

const DEFAULT_MAX_LINES = 2000;
const DEFAULT_MAX_BYTES = 256 * 1024;

/**
 * 捕获当前进程的 logger（consola）与 console.log/info/warn/error 输出，
 * 剥离 ANSI 颜色控制字符后存入缓冲区，并原样透传到原输出
 */
const startLogCapture = ({
    maxLines = DEFAULT_MAX_LINES,
    maxBytes = DEFAULT_MAX_BYTES,
}: LogCaptureOptions = {}): LogCapture => {
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;

    const lines: string[] = [];
    let totalBytes = 0;

    const append = (text: string) => {
        const clean = stripVTControlCharacters(text);
        for (const line of clean.split(/\r?\n/)) {
            const lineBytes = Buffer.byteLength(`${line}\n`, 'utf8');
            lines.push(line);
            totalBytes += lineBytes;

            while (lines.length > maxLines || (totalBytes > maxBytes && lines.length > 1)) {
                const removed = lines.shift()!;
                totalBytes -= Buffer.byteLength(`${removed}\n`, 'utf8');
            }
        }
    };

    const wrap =
        (orig: (...args: unknown[]) => void) =>
        (...args: unknown[]) => {
            append(format(...args));
            orig.apply(console, args);
        };

    const reporter: ConsolaReporter = {
        log: logObj => {
            const message = format(...logObj.args);
            const prefix = logObj.tag ? `[${logObj.tag}] ` : '';
            append(`[${logObj.type}] ${prefix}${message}`);
        },
    };

    console.log = wrap(origLog);
    console.info = wrap(origInfo);
    console.warn = wrap(origWarn);
    console.error = wrap(origError);
    logger.addReporter(reporter);

    return {
        text: () => lines.join('\n'),
        restore: () => {
            console.log = origLog;
            console.info = origInfo;
            console.warn = origWarn;
            console.error = origError;
            logger.removeReporter(reporter);
        },
    };
};

/**
 * 截取日志尾部（同时满足行数与字节数上限）
 */
const tailLog = (
    text: string,
    maxLines = DEFAULT_MAX_LINES,
    maxBytes = DEFAULT_MAX_BYTES,
): { tail: string; truncated: boolean } => {
    const trimmed = text.trimEnd();
    if (!trimmed) {
        return { tail: '(无日志输出)', truncated: false };
    }

    const allLines = trimmed.split(/\r?\n/);
    const sliced = allLines.slice(-maxLines);
    let truncated = allLines.length > maxLines;

    while (sliced.length > 1 && Buffer.byteLength(sliced.join('\n'), 'utf8') > maxBytes) {
        sliced.shift();
        truncated = true;
    }

    let tail = sliced.join('\n');
    if (Buffer.byteLength(tail, 'utf8') > maxBytes) {
        const buf = Buffer.from(tail, 'utf8');
        let start = buf.length - maxBytes;
        // 跳过位于起始位置的多字节 UTF-8 续字节（10xxxxxx），避免截断中文产生乱码字符。
        while (start < buf.length && (buf[start]! & 0xc0) === 0x80) {
            start += 1;
        }
        tail = buf.subarray(start).toString('utf8');
        truncated = true;
    }

    return { tail, truncated };
};

export { startLogCapture, tailLog };
export type { LogCapture, LogCaptureOptions };
