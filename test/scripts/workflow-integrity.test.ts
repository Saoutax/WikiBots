import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

interface Job {
    env?: unknown;
    permissions?: { contents: string };
    concurrency?: { group: string; queue: string };
    steps: Array<{ uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }>;
}
const workflow = async (file: string) => {
    const raw = await readFile(
        new URL(`../../.github/workflows/${file}.yaml`, import.meta.url),
        'utf8',
    );
    return parse(raw) as {
        env?: unknown;
        permissions: { contents: string };
        jobs: Record<string, Job>;
    };
};

it.each(['MGP daily', 'UEW daily', 'QW daily', 'VJP daily', 'Elaina daily', 'Manually'])(
    '%s 限制凭证、写权限与运行时版本',
    async file => {
        const config = await workflow(file);
        expect(config.env).toBeUndefined();
        expect(config.permissions.contents).toBe('read');
        for (const job of Object.values(config.jobs)) {
            expect(job.env).toBeUndefined();
            expect(job.concurrency?.queue).toBe('max');
            const [checkout, setup, run] = job.steps;
            expect(checkout?.with?.['persist-credentials']).toBe(false);
            expect(checkout?.env).toBeUndefined();
            expect(setup?.uses).toBe('./.github/actions/setup-bot');
            expect(setup?.env).toBeUndefined();
            expect(setup?.with?.['node-version']).toBeUndefined();
            expect(run?.uses).toBe('./.github/actions/run-bot');
            expect(run?.env?.API_USER_AGENT).toBeTruthy();
            const script = String(run?.with?.script);
            const writes =
                /\/(?:delete-redirect|mark-img|remove-extra-pipe|invisible-character|isbn-normalise|lint-fix)\.ts$/u.test(
                    script,
                );
            expect(job.permissions?.contents ?? 'read').toBe(writes ? 'write' : 'read');
            expect(Boolean(run?.env?.GITHUB_TOKEN)).toBe(writes);
        }
    },
);

it('清理与重定向任务共享队列，模板同步使用统一启动入口', async () => {
    const { jobs } = await workflow('Repository');
    const { jobs: mgp } = await workflow('MGP daily');
    expect(jobs.removeOutdateRecord?.concurrency).toEqual(mgp.deleteRedirect?.concurrency);
    expect(jobs.removeOutdateRecord?.permissions?.contents).toBe('write');
    expect(jobs.syncTemplateAliases?.steps[1]?.with?.['node-version']).toBeUndefined();
    expect(jobs.syncTemplateAliases?.steps[2]).toMatchObject({
        run: 'pnpm start scripts/sync-template-aliases.ts',
    });
    for (const job of Object.values(jobs)) {
        expect(job.env).toBeUndefined();
        expect(job.steps[1]?.env).toBeUndefined();
    }
});

it('统一使用 Node 26，仅指定站点沿用专用入口', async () => {
    const file = async (path: string) =>
        readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
    expect((await file('.node-version')).trim()).toBe('26');
    expect(parse(await file('.github/actions/setup-bot/action.yaml'))).toMatchObject({
        runs: {
            steps: expect.arrayContaining([
                expect.objectContaining({
                    with: expect.objectContaining({ 'node-version-file': '.node-version' }),
                }),
            ]),
        },
    });
    expect(parse(await file('.github/actions/run-bot/action.yaml'))).toMatchObject({
        runs: { steps: [{ run: expect.stringContaining('*) pnpm exec tsx "$BOT_SCRIPT" ;;') }] },
    });
    expect(JSON.parse(await file('package.json'))).toMatchObject({
        engines: { node: '26.x' },
        scripts: { 'test:live': 'tsx src/bot/tmp/test.ts' },
    });
});
