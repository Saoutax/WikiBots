import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getDryRunLimit,
    getDryRunSummary,
    isDryRun,
    printDryRunDiff,
    printDryRunHeader,
    recordDryRunAction,
    resetDryRunCounter,
} from '@/infra/dry-run';
import { logger } from '@/infra/logger';

const originalArgv = [...process.argv];
const originalEnv = { ...process.env };

beforeEach(() => {
    resetDryRunCounter();
    process.argv = [...originalArgv];
    delete process.env.DRY_RUN;
    delete process.env.DRY_RUN_LIMIT;
    process.env.NO_COLOR = '1';
});

afterEach(() => {
    process.argv = [...originalArgv];
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
});

describe('isDryRun', () => {
    it('默认返回 false', () => {
        expect(isDryRun()).toBe(false);
    });

    it('支持 --dry-run CLI 参数', () => {
        process.argv.push('--dry-run');
        expect(isDryRun()).toBe(true);
    });

    it.each(['1', 'true', 'TRUE', ' true '])('支持 DRY_RUN=%s', value => {
        process.env.DRY_RUN = value;
        expect(isDryRun()).toBe(true);
    });

    it.each(['0', 'false', ''])('DRY_RUN=%s 返回 false', value => {
        process.env.DRY_RUN = value;
        expect(isDryRun()).toBe(false);
    });
});

describe('getDryRunLimit', () => {
    it('未设置或非法值时返回 undefined', () => {
        expect(getDryRunLimit()).toBeUndefined();
        process.env.DRY_RUN_LIMIT = '0';
        expect(getDryRunLimit()).toBeUndefined();
        process.env.DRY_RUN_LIMIT = 'abc';
        expect(getDryRunLimit()).toBeUndefined();
    });

    it('正整数时返回对应数值', () => {
        process.env.DRY_RUN_LIMIT = '5';
        expect(getDryRunLimit()).toBe(5);
    });
});

describe('printDryRunDiff', () => {
    it('内容无变更时仅输出单行提示', () => {
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);

        printDryRunDiff('Page:A', 'same\n', 'same\n', { summary: 'noop' });

        expect(info).toHaveBeenCalledWith('[dry-run] No changes for Page:A.');
        expect(log).not.toHaveBeenCalled();
    });

    it('内容有变更时输出 unified diff 与摘要信息（中文标题不转义）', () => {
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);

        printDryRunDiff('Vocawiki:全站累计编辑报告', 'line1\nold\nline3\n', 'line1\nnew\nline3\n', {
            summary: 'fix typo',
        });

        expect(info).toHaveBeenCalledWith(
            '[dry-run] EDIT Vocawiki:全站累计编辑报告 (summary="fix typo")',
        );
        const patch = String(log.mock.calls[0]?.[0] ?? '');
        expect(patch).toContain('--- Vocawiki:全站累计编辑报告\tbefore');
        expect(patch).toContain('+++ Vocawiki:全站累计编辑报告\tafter');
        expect(patch).not.toContain('\\345\\205\\250');
        expect(patch).toContain('-old');
        expect(patch).toContain('+new');
    });

    it('达到 DRY_RUN_LIMIT 后截断 diff 正文', () => {
        process.env.DRY_RUN_LIMIT = '1';
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);

        printDryRunDiff('Page:1', 'a\n', 'b\n');
        printDryRunDiff('Page:2', 'c\n', 'd\n', { summary: 'second' });

        expect(log).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenLastCalledWith(
            '[dry-run] EDIT Page:2 (+1 -1) (summary="second") [diff omitted: limit 1 reached]',
        );
    });
});

describe('printDryRunHeader / counter', () => {
    it('正确打印非 diff 操作摘要并统计次数', () => {
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

        printDryRunHeader('File:Demo.png', 'delete', { reason: 'unused', empty: '' });
        recordDryRunAction('delete');
        recordDryRunAction('delete');
        recordDryRunAction('edit');

        expect(info).toHaveBeenCalledWith('[dry-run] DELETE File:Demo.png (reason="unused")');
        expect(getDryRunSummary()).toEqual({ delete: 2, edit: 1 });

        resetDryRunCounter();
        expect(getDryRunSummary()).toEqual({});
    });
});
