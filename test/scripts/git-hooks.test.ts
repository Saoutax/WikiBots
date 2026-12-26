import { readFile } from 'node:fs/promises';
import { GitPluginError } from 'simple-git';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import {
    checkRemoteSync,
    formatRemoteSyncOutput,
    type LockfileSyncGitClient,
    parseLockfileSyncArgs,
    type RemoteSyncGitClient,
    syncLockfileIfNeeded,
} from '../../scripts/lib/git-hooks';

const createRemoteGitStub = (
    overrides: Partial<RemoteSyncGitClient> = {},
): RemoteSyncGitClient => ({
    status: vi.fn<RemoteSyncGitClient['status']>(() =>
        Promise.resolve({ detached: false, current: 'main', tracking: 'origin/main', behind: 0 }),
    ),
    getConfig: vi.fn<RemoteSyncGitClient['getConfig']>(key => {
        if (key === 'branch.main.remote') {
            return Promise.resolve({ value: 'origin' });
        }
        if (key === 'branch.main.merge') {
            return Promise.resolve({ value: 'refs/heads/main' });
        }
        return Promise.resolve({ value: null });
    }),
    fetch: vi.fn<RemoteSyncGitClient['fetch']>(() => Promise.resolve()),
    log: vi.fn<RemoteSyncGitClient['log']>(() => Promise.resolve({ all: [] })),
    diff: vi.fn<RemoteSyncGitClient['diff']>(() => Promise.resolve('')),
    ...overrides,
});

const createLockfileGitStub = (
    overrides: Partial<LockfileSyncGitClient> = {},
): LockfileSyncGitClient => ({
    revparse: vi.fn<LockfileSyncGitClient['revparse']>(() => Promise.resolve('aaa\n')),
    diff: vi.fn<LockfileSyncGitClient['diff']>(() => Promise.resolve('')),
    ...overrides,
});

describe('checkRemoteSync', () => {
    it('存在进行中的 rebase / merge 等操作时直接跳过', async () => {
        const git = createRemoteGitStub();

        await expect(
            checkRemoteSync({
                git,
                hasGitPath: path => path === 'rebase-merge',
            }),
        ).resolves.toEqual({ status: 'skipped', reason: 'in-progress-op' });
        expect(git.status).not.toHaveBeenCalled();
    });

    it('detached HEAD 时跳过', async () => {
        const git = createRemoteGitStub({
            status: vi.fn<RemoteSyncGitClient['status']>(() =>
                Promise.resolve({ detached: true, current: 'HEAD', tracking: null, behind: 0 }),
            ),
        });

        await expect(checkRemoteSync({ git, hasGitPath: () => false })).resolves.toEqual({
            status: 'skipped',
            reason: 'detached-head',
        });
    });

    it('当前分支无上游追踪分支时跳过', async () => {
        const git = createRemoteGitStub({
            status: vi.fn<RemoteSyncGitClient['status']>(() =>
                Promise.resolve({
                    detached: false,
                    current: 'feat/local',
                    tracking: null,
                    behind: 0,
                }),
            ),
        });

        await expect(checkRemoteSync({ git, hasGitPath: () => false })).resolves.toEqual({
            status: 'skipped',
            reason: 'no-upstream',
        });
    });

    it('git fetch 超时时返回 fetch-failed 并放行', async () => {
        const git = createRemoteGitStub({
            fetch: vi.fn<RemoteSyncGitClient['fetch']>(() =>
                Promise.reject(new GitPluginError(undefined, 'timeout', 'block timeout reached')),
            ),
        });

        const result = await checkRemoteSync({ git, hasGitPath: () => false });
        expect(result).toEqual({
            status: 'fetch-failed',
            message: 'block timeout reached',
            timedOut: true,
        });
        expect(formatRemoteSyncOutput(result)).toEqual({
            exitCode: 0,
            level: 'warn',
            lines: [
                '[remote-sync] Skipped remote sync check (connection timed out); allowing commit.',
            ],
        });
    });

    it('远程无新提交时返回 up-to-date', async () => {
        const git = createRemoteGitStub();

        const result = await checkRemoteSync({ git, hasGitPath: () => false });
        expect(result).toEqual({ status: 'up-to-date', upstream: 'origin/main' });
        expect(git.fetch).toHaveBeenCalledWith(['--quiet', 'origin', 'main']);
        expect(formatRemoteSyncOutput(result).exitCode).toBe(0);
    });

    it('远程领先且包含 pnpm-lock.yaml 更新时返回 behind 并标记 lockfileChanged', async () => {
        const status = vi
            .fn<RemoteSyncGitClient['status']>()
            .mockResolvedValueOnce({
                detached: false,
                current: 'main',
                tracking: 'origin/main',
                behind: 0,
            })
            .mockResolvedValueOnce({
                detached: false,
                current: 'main',
                tracking: 'origin/main',
                behind: 2,
            });
        const git = createRemoteGitStub({
            status,
            log: vi.fn<RemoteSyncGitClient['log']>(() =>
                Promise.resolve({
                    all: [
                        { hash: 'abc1234567890', message: 'chore: update deps' },
                        { hash: 'def5678901234', message: 'chore: bot' },
                    ],
                }),
            ),
            diff: vi.fn<RemoteSyncGitClient['diff']>(() => Promise.resolve('pnpm-lock.yaml\n')),
        });

        const result = await checkRemoteSync({ git, hasGitPath: () => false });
        expect(result).toEqual({
            status: 'behind',
            upstream: 'origin/main',
            behindCount: 2,
            commits: ['abc1234 chore: update deps', 'def5678 chore: bot'],
            lockfileChanged: true,
        });

        const formatted = formatRemoteSyncOutput(result);
        expect(formatted.exitCode).toBe(1);
        expect(formatted.level).toBe('error');
        expect(formatted.lines.join('\n')).toContain('pnpm-lock.yaml');
        expect(formatted.lines.join('\n')).toContain('git pull --rebase');
    });

    it('无法读取 branch remote/merge 配置时回退到 git fetch --quiet', async () => {
        const status = vi
            .fn<RemoteSyncGitClient['status']>()
            .mockResolvedValueOnce({
                detached: false,
                current: 'main',
                tracking: 'origin/main',
                behind: 0,
            })
            .mockResolvedValueOnce({
                detached: false,
                current: 'main',
                tracking: 'origin/main',
                behind: 1,
            });
        const git = createRemoteGitStub({
            status,
            getConfig: vi.fn<RemoteSyncGitClient['getConfig']>(() =>
                Promise.resolve({ value: null }),
            ),
            log: vi.fn<RemoteSyncGitClient['log']>(() =>
                Promise.resolve({ all: [{ hash: '1111111aaaa', message: 'chore: sync' }] }),
            ),
        });

        const result = await checkRemoteSync({ git, hasGitPath: () => false });
        expect(git.fetch).toHaveBeenCalledWith(['--quiet']);
        expect(result).toEqual({
            status: 'behind',
            upstream: 'origin/main',
            behindCount: 1,
            commits: ['1111111 chore: sync'],
            lockfileChanged: false,
        });
    });
});

describe('syncLockfileIfNeeded', () => {
    it('post-merge 检测到 pnpm-lock.yaml 变动时执行冻结安装', async () => {
        const installFrozen = vi.fn<() => { ok: boolean }>(() => ({ ok: true }));
        const git = createLockfileGitStub({
            diff: vi.fn<LockfileSyncGitClient['diff']>(() => Promise.resolve('pnpm-lock.yaml\n')),
        });

        await expect(
            syncLockfileIfNeeded({ hook: 'post-merge' }, { git, installFrozen }),
        ).resolves.toEqual({ status: 'synced' });
        expect(installFrozen).toHaveBeenCalledTimes(1);
    });

    it('post-merge 中 pnpm-lock.yaml 未变化时跳过安装', async () => {
        const installFrozen = vi.fn<() => { ok: boolean }>(() => ({ ok: true }));
        const git = createLockfileGitStub();

        await expect(
            syncLockfileIfNeeded({ hook: 'post-merge' }, { git, installFrozen }),
        ).resolves.toEqual({ status: 'skipped', reason: 'unchanged' });
        expect(installFrozen).not.toHaveBeenCalled();
    });

    it('post-rewrite 仅在 rebase 时生效，amend 时跳过', async () => {
        const installFrozen = vi.fn<() => { ok: boolean }>(() => ({ ok: true }));
        const git = createLockfileGitStub();

        await expect(
            syncLockfileIfNeeded(
                { hook: 'post-rewrite', command: 'amend' },
                { git, installFrozen },
            ),
        ).resolves.toEqual({ status: 'skipped', reason: 'not-rebase' });
        expect(git.revparse).not.toHaveBeenCalled();
    });

    it('post-checkout 仅在分支切换时触发', async () => {
        const installFrozen = vi.fn<() => { ok: boolean }>(() => ({ ok: true }));
        const git = createLockfileGitStub();

        await expect(
            syncLockfileIfNeeded(
                {
                    hook: 'post-checkout',
                    prevHead: 'aaa',
                    nextHead: 'bbb',
                    isBranchCheckout: false,
                },
                { git, installFrozen },
            ),
        ).resolves.toEqual({ status: 'skipped', reason: 'not-branch-checkout' });
        expect(git.diff).not.toHaveBeenCalled();
    });

    it('post-checkout 切换分支且 lockfile 变化但安装失败时返回 install-failed', async () => {
        const installFrozen = vi.fn<() => { ok: boolean; message?: string }>(() => ({
            ok: false,
            message: 'network error',
        }));
        const git = createLockfileGitStub({
            diff: vi.fn<LockfileSyncGitClient['diff']>(() => Promise.resolve('pnpm-lock.yaml\n')),
        });

        await expect(
            syncLockfileIfNeeded(
                { hook: 'post-checkout', prevHead: 'aaa', nextHead: 'bbb', isBranchCheckout: true },
                { git, installFrozen },
            ),
        ).resolves.toEqual({ status: 'install-failed', message: 'network error' });
    });
});

describe('parseLockfileSyncArgs', () => {
    it('正确解析三种钩子参数', () => {
        expect(parseLockfileSyncArgs(['post-merge'])).toEqual({ hook: 'post-merge' });
        expect(parseLockfileSyncArgs(['post-rewrite', 'rebase'])).toEqual({
            hook: 'post-rewrite',
            command: 'rebase',
        });
        expect(parseLockfileSyncArgs(['post-checkout', 'aaa', 'bbb', '1'])).toEqual({
            hook: 'post-checkout',
            prevHead: 'aaa',
            nextHead: 'bbb',
            isBranchCheckout: true,
        });
        expect(parseLockfileSyncArgs(['unknown'])).toBeUndefined();
    });
});

describe('Lefthook 配置', () => {
    const config = async (): Promise<unknown> =>
        parse(await readFile(new URL('../../lefthook.yaml', import.meta.url), 'utf8'));
    it('提交前先检查远程再格式化暂存文件，最后并行检查代码和锁文件', async () => {
        expect(await config()).toMatchObject({
            'pre-commit': {
                piped: true,
                jobs: [
                    { name: 'remote-sync', run: 'pnpm exec tsx scripts/check-remote-sync.ts' },
                    {
                        name: 'format',
                        stage_fixed: true,
                        run: 'pnpm exec oxfmt --no-error-on-unmatched-pattern {staged_files}',
                    },
                    {
                        name: 'check',
                        group: {
                            parallel: true,
                            jobs: expect.arrayContaining([
                                { name: 'lint', run: 'pnpm lint' },
                                { name: 'typecheck', run: 'pnpm typecheck' },
                                { name: 'test', run: 'pnpm test' },
                                {
                                    name: 'lockfile',
                                    glob: '{package.json,pnpm-lock.yaml,pnpm-workspace.yaml}',
                                    run: 'pnpm install --frozen-lockfile --lockfile-only',
                                },
                            ]),
                        },
                    },
                ],
            },
        });
    });
    it('合并、变基和分支切换均向依赖同步脚本传递对应参数', async () => {
        const hooks = await config();
        expect(hooks).not.toHaveProperty('pre-push');
        for (const [hook, args] of Object.entries({
            'post-merge': '',
            'post-rewrite': ' {1}',
            'post-checkout': ' {1} {2} {3}',
        })) {
            expect(hooks).toMatchObject({
                [hook]: {
                    jobs: [
                        {
                            name: 'sync-lockfile',
                            run: `pnpm exec tsx scripts/sync-lockfile.ts ${hook}${args}`,
                        },
                    ],
                },
            });
        }
    });
});
