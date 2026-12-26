import { readdir, readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { isSite, sites } from '#api/config';
import { buildSiteReadmes } from '../../scripts/lib/readmes';

interface Job {
    if: string;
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
        on: {
            workflow_dispatch: { inputs: { task: { options: string[] } } };
            schedule?: Array<{ cron: string }>;
        };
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

it('真实工作流中的任务说明、调度和站点脚本清单一致', async () => {
    const dir = new URL('../../.github/workflows/', import.meta.url);
    const files = await Promise.all(
        (await readdir(dir))
            .filter(name => /\.ya?ml$/u.test(name))
            .map(async fileName => ({
                fileName,
                raw: await readFile(new URL(fileName, dir), 'utf8'),
            })),
    );
    const { warnings, scripts } = buildSiteReadmes(files);
    expect(warnings).toEqual([]);
    const botDir = new URL('../../src/bot/', import.meta.url);
    const entries = await readdir(botDir, { withFileTypes: true });
    const expected: string[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === 'tmp') {
            continue;
        }
        for (const name of await readdir(new URL(`${entry.name}/`, botDir))) {
            if (name.endsWith('.ts')) {
                expected.push(['src', 'bot', entry.name, name].join('/'));
            }
        }
    }
    expect(scripts).toEqual(expected.toSorted());
});

it.each([
    'MGP daily',
    'UEW daily',
    'QW daily',
    'VJP daily',
    'Elaina daily',
    'Manually',
    'Repository',
])('%s 手动选项与定时触发条件双向匹配', async file => {
    const { on, jobs } = await workflow(file);
    const options = on.workflow_dispatch.inputs.task.options;
    const schedules = new Set<string>();
    const choices: string[] = [];
    for (const job of Object.values(jobs)) {
        for (const match of job.if.matchAll(
            /github\.event\.inputs\.task\s*==\s*['"]([^'"]+)['"]/gu,
        )) {
            choices.push(match[1]!);
        }
        for (const match of job.if.matchAll(/github\.event\.schedule\s*==\s*['"]([^'"]+)['"]/gu)) {
            schedules.add(match[1]!);
        }
    }
    expect(choices.toSorted()).toEqual(options.toSorted());
    expect([...schedules].toSorted()).toEqual(
        (on.schedule ?? []).map(item => item.cron).toSorted(),
    );
});

it('模板同步仅为已登记的配置站点提供登录凭证', async () => {
    const { jobs } = await workflow('Repository');
    const env = jobs.syncTemplateAliases?.steps[2]?.env;
    const files = await readdir(new URL('../../src/config/templates/', import.meta.url));
    const keys = files
        .filter(file => file.endsWith('.json'))
        .map(file => {
            const site = file.slice(0, -5);
            if (!isSite(site)) {
                throw new Error(`Unknown template site: ${site}`);
            }
            return sites[site].accounts.bot.passwordEnv;
        });
    expect(
        Object.keys(env ?? {})
            .filter(key => key.endsWith('_BOT'))
            .toSorted(),
    ).toEqual(keys.toSorted());
});
