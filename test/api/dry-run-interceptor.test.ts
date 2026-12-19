import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaWikiApi } from 'wiki-saikou';
import { installDryRunInterceptor } from '@/api/dry-run-interceptor';
import { getDryRunSummary, resetDryRunCounter } from '@/infra/dry-run';
import { logger } from '@/infra/logger';

const originalEnv = { ...process.env };
const originalArgv = [...process.argv];

const makeApi = () => {
    const post = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const postWithToken = vi.fn<(...args: unknown[]) => Promise<unknown>>();
    const api = { post, postWithToken } as unknown as MediaWikiApi;
    installDryRunInterceptor(api);
    return { api, post, postWithToken };
};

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

describe('installDryRunInterceptor', () => {
    it('非 dry-run 模式下透传 postWithToken', async () => {
        const { api, postWithToken } = makeApi();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

        const res = await api.postWithToken('csrf', {
            action: 'edit',
            title: 'Test',
            text: 'new',
        });

        expect(postWithToken).toHaveBeenCalledTimes(1);
        expect(res).toEqual({ data: { edit: { result: 'Success' } } });
    });

    it('dry-run 模式下只读 query 请求正常透传', async () => {
        process.env.DRY_RUN = '1';
        const { api, postWithToken } = makeApi();
        postWithToken.mockResolvedValue({ data: { query: { allusers: [] } } });

        await api.postWithToken('csrf', { list: 'allusers' });
        expect(postWithToken).toHaveBeenCalledTimes(1);
    });

    it('dry-run 模式下拦截全量编辑并打印 diff', async () => {
        process.env.DRY_RUN = '1';
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);
        const { api, post, postWithToken } = makeApi();

        post.mockResolvedValue({
            data: {
                query: {
                    pages: [{ title: 'Page:A', revisions: [{ content: 'old line\n' }] }],
                },
            },
        });

        const res = await api.postWithToken('csrf', {
            action: 'edit',
            title: 'Page:A',
            text: 'new line\n',
            summary: 'update',
        });

        expect(postWithToken).not.toHaveBeenCalled();
        expect(post).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledWith('[dry-run] EDIT Page:A (summary="update")');
        expect(String(log.mock.calls[0]?.[0] ?? '')).toContain('-old line');
        expect(String(log.mock.calls[0]?.[0] ?? '')).toContain('+new line');
        expect(res).toEqual({
            response: { ok: true },
            data: { edit: { result: 'Success', title: 'Page:A' } },
        });
        expect(getDryRunSummary()).toEqual({ edit: 1 });
    });

    it('dry-run 模式下支持 section=new 和 appendtext', async () => {
        process.env.DRY_RUN = '1';
        vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);
        const { api, post, postWithToken } = makeApi();

        post.mockResolvedValue({
            data: {
                query: {
                    pages: [{ title: 'User talk:A', revisions: [{ content: 'existing' }] }],
                },
            },
        });

        await api.postWithToken('csrf', {
            action: 'edit',
            title: 'User talk:A',
            section: 'new',
            sectiontitle: 'Newsletter',
            text: 'Hello',
        });

        expect(postWithToken).not.toHaveBeenCalled();
        const patch = String(log.mock.calls[0]?.[0] ?? '');
        expect(patch).toContain('+== Newsletter ==');
        expect(patch).toContain('+Hello');
    });

    it('dry-run 模式下拦截 delete 和 protect 并返回兼容结构', async () => {
        process.env.DRY_RUN = '1';
        const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
        const { api, postWithToken } = makeApi();

        const delRes = await api.postWithToken('csrf', {
            action: 'delete',
            title: 'File:Unused.png',
            reason: 'unused',
        });
        const protectRes = await api.postWithToken('csrf', {
            action: 'protect',
            title: 'Archive:1',
            protections: 'edit=sysop|move=sysop',
            reason: 'archive',
        });

        expect(postWithToken).not.toHaveBeenCalled();
        expect(delRes).toEqual({
            response: { ok: true },
            data: { delete: { title: 'File:Unused.png', reason: 'unused' } },
        });
        expect(protectRes).toEqual({
            response: { ok: true },
            data: {
                protect: {
                    title: 'Archive:1',
                    protections: [{ edit: 'sysop' }, { move: 'sysop' }],
                    reason: 'archive',
                },
            },
        });
        expect(info).toHaveBeenCalledWith('[dry-run] DELETE File:Unused.png (reason="unused")');
        expect(info).toHaveBeenCalledWith(
            '[dry-run] PROTECT Archive:1 (protections="edit=sysop|move=sysop", reason="archive")',
        );
        expect(getDryRunSummary()).toEqual({ delete: 1, protect: 1 });
    });
});
