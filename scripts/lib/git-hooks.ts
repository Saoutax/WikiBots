import { GitPluginError } from 'simple-git';
import { pluralize } from '@/infra';

/** 远程同步检查所需的最小 Git 客户端接口（兼容 SimpleGit）。 */
export interface RemoteSyncGitClient {
    status: () => Promise<{
        detached: boolean;
        current: string | null;
        tracking: string | null;
        behind: number;
    }>;
    getConfig: (key: string) => Promise<{ value: string | null }>;
    fetch: (args: string[]) => Promise<unknown>;
    log: (options: {
        from: string;
        to: string;
        maxCount: number;
    }) => Promise<{ all: ReadonlyArray<{ hash: string; message: string }> }>;
    diff: (args: string[]) => Promise<string>;
}

/** Lockfile 同步检查所需的最小 Git 客户端接口（兼容 SimpleGit）。 */
export interface LockfileSyncGitClient {
    revparse: (args: string[]) => Promise<string>;
    diff: (args: string[]) => Promise<string>;
}

/** 远程同步检查结果。 */
export type RemoteSyncResult =
    | { status: 'skipped'; reason: 'in-progress-op' | 'detached-head' | 'no-upstream' }
    | { status: 'fetch-failed'; message: string; timedOut: boolean }
    | { status: 'up-to-date'; upstream: string }
    | {
          status: 'behind';
          upstream: string;
          behindCount: number;
          commits: string[];
          lockfileChanged: boolean;
      };

/** 远程同步检查依赖。 */
export interface CheckRemoteSyncDeps {
    git: RemoteSyncGitClient;
    hasGitPath: (relativePath: string) => boolean;
}

/** 格式化后的输出描述。 */
export interface FormattedOutput {
    exitCode: number;
    level: 'info' | 'warn' | 'error';
    lines: string[];
}

/** 触发 lockfile 同步的钩子上下文。 */
export type LockfileSyncTrigger =
    | { hook: 'post-merge' }
    | { hook: 'post-rewrite'; command: string }
    | { hook: 'post-checkout'; prevHead: string; nextHead: string; isBranchCheckout: boolean };

/** Lockfile 同步检查结果。 */
export type LockfileSyncResult =
    | {
          status: 'skipped';
          reason: 'not-branch-checkout' | 'not-rebase' | 'missing-range' | 'unchanged';
      }
    | { status: 'synced' }
    | { status: 'install-failed'; message: string };

/** Lockfile 同步依赖。 */
export interface SyncLockfileDeps {
    git: LockfileSyncGitClient;
    installFrozen: () => { ok: boolean; message?: string };
}

const MAX_DISPLAY_COMMITS = 10;
const LOCKFILE_NAME = 'pnpm-lock.yaml';
const NULL_SHA = '0000000000000000000000000000000000000000';

/** 正在进行中的 Git 操作标记文件（位于 .git 目录下）。 */
const IN_PROGRESS_GIT_PATHS = [
    'rebase-merge',
    'rebase-apply',
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
] as const;

const isTimeoutError = (error: unknown): boolean =>
    error instanceof GitPluginError && error.plugin === 'timeout';

const getErrorMessage = (error: unknown, fallback: string): string => {
    if (error instanceof Error && error.message.trim()) {
        return error.message.trim();
    }
    return fallback;
};

/** 解析 fetch 参数：优先仅拉取当前分支对应的远程分支以减少耗时。 */
const resolveFetchArgs = async (git: RemoteSyncGitClient, branch: string): Promise<string[]> => {
    const [remoteConfig, mergeConfig] = await Promise.all([
        git.getConfig(`branch.${branch}.remote`).catch(() => ({ value: null })),
        git.getConfig(`branch.${branch}.merge`).catch(() => ({ value: null })),
    ]);

    const remote = remoteConfig.value?.trim() ?? '';
    const mergeRef = mergeConfig.value?.trim() ?? '';
    if (remote && mergeRef.startsWith('refs/heads/')) {
        const remoteBranch = mergeRef.slice('refs/heads/'.length);
        if (remoteBranch) {
            return ['--quiet', remote, remoteBranch];
        }
    }

    return ['--quiet'];
};

/** 检查当前分支是否落后于远程上游分支，以及远程是否更新了 pnpm-lock.yaml。 */
export const checkRemoteSync = async ({
    git,
    hasGitPath,
}: CheckRemoteSyncDeps): Promise<RemoteSyncResult> => {
    if (IN_PROGRESS_GIT_PATHS.some(path => hasGitPath(path))) {
        return { status: 'skipped', reason: 'in-progress-op' };
    }

    const initialStatus = await git.status();
    if (initialStatus.detached || !initialStatus.current) {
        return { status: 'skipped', reason: 'detached-head' };
    }
    if (!initialStatus.tracking) {
        return { status: 'skipped', reason: 'no-upstream' };
    }

    const upstream = initialStatus.tracking;
    const fetchArgs = await resolveFetchArgs(git, initialStatus.current);
    try {
        await git.fetch(fetchArgs);
    } catch (error) {
        return {
            status: 'fetch-failed',
            message: getErrorMessage(error, 'git fetch failed'),
            timedOut: isTimeoutError(error),
        };
    }

    const syncedStatus = await git.status();
    if (syncedStatus.behind <= 0) {
        return { status: 'up-to-date', upstream };
    }

    const [logResult, lockDiff] = await Promise.all([
        git
            .log({ from: 'HEAD', to: '@{u}', maxCount: MAX_DISPLAY_COMMITS })
            .catch(() => ({ all: [] })),
        git.diff(['--name-only', 'HEAD..@{u}', '--', LOCKFILE_NAME]).catch(() => ''),
    ]);

    return {
        status: 'behind',
        upstream,
        behindCount: syncedStatus.behind,
        commits: logResult.all.map(entry => `${entry.hash.slice(0, 7)} ${entry.message}`),
        lockfileChanged: lockDiff.trim().length > 0,
    };
};

/** 将远程同步检查结果格式化为用户可读的终端提示。 */
export const formatRemoteSyncOutput = (result: RemoteSyncResult): FormattedOutput => {
    switch (result.status) {
        case 'skipped':
            return { exitCode: 0, level: 'info', lines: [] };
        case 'up-to-date':
            return { exitCode: 0, level: 'info', lines: [] };
        case 'fetch-failed': {
            const detail = result.timedOut ? 'connection timed out' : result.message;
            return {
                exitCode: 0,
                level: 'warn',
                lines: [`[remote-sync] Skipped remote sync check (${detail}); allowing commit.`],
            };
        }
        case 'behind': {
            const lines = [
                `[remote-sync] Remote branch ${result.upstream} is ahead by ${pluralize(result.behindCount, 'commit')}; commit blocked.`,
            ];
            if (result.commits.length > 0) {
                lines.push('New remote commits:');
                for (const commit of result.commits) {
                    lines.push(`  - ${commit}`);
                }
                if (result.behindCount > result.commits.length) {
                    lines.push(
                        `  ... and ${result.behindCount - result.commits.length} more not shown`,
                    );
                }
            }
            if (result.lockfileChanged) {
                lines.push(
                    `[remote-sync] Note: remote commits modified ${LOCKFILE_NAME}. Ensure dependencies are synced after rebasing (the post-rewrite hook runs pnpm install --frozen-lockfile automatically).`,
                );
            }
            lines.push(
                'Run `git pull --rebase` to sync before committing, or use `git commit --no-verify` to bypass temporarily.',
            );
            return { exitCode: 1, level: 'error', lines };
        }
        default: {
            const exhaustive: never = result;
            return exhaustive;
        }
    }
};

const hasOrigHead = async (git: LockfileSyncGitClient): Promise<boolean> => {
    try {
        await git.revparse(['--verify', '--quiet', 'ORIG_HEAD']);
        return true;
    } catch {
        return false;
    }
};

/** 计算 post-* 钩子中用于检测 pnpm-lock.yaml 变更的起止提交范围。 */
const resolveLockfileDiffRange = async (
    trigger: LockfileSyncTrigger,
    git: LockfileSyncGitClient,
): Promise<
    | { ok: true; fromRef: string; toRef: string }
    | { ok: false; reason: 'not-branch-checkout' | 'not-rebase' | 'missing-range' }
> => {
    switch (trigger.hook) {
        case 'post-merge':
            return (await hasOrigHead(git))
                ? { ok: true, fromRef: 'ORIG_HEAD', toRef: 'HEAD' }
                : { ok: false, reason: 'missing-range' };
        case 'post-rewrite':
            if (trigger.command !== 'rebase') {
                return { ok: false, reason: 'not-rebase' };
            }
            return (await hasOrigHead(git))
                ? { ok: true, fromRef: 'ORIG_HEAD', toRef: 'HEAD' }
                : { ok: false, reason: 'missing-range' };
        case 'post-checkout':
            if (!trigger.isBranchCheckout) {
                return { ok: false, reason: 'not-branch-checkout' };
            }
            if (
                !trigger.prevHead ||
                !trigger.nextHead ||
                trigger.prevHead === trigger.nextHead ||
                trigger.prevHead === NULL_SHA
            ) {
                return { ok: false, reason: 'missing-range' };
            }
            return { ok: true, fromRef: trigger.prevHead, toRef: trigger.nextHead };
        default: {
            const exhaustive: never = trigger;
            return exhaustive;
        }
    }
};

/** 在 pull / rebase / checkout 后检测 pnpm-lock.yaml 变动并自动同步依赖。 */
export const syncLockfileIfNeeded = async (
    trigger: LockfileSyncTrigger,
    deps: SyncLockfileDeps,
): Promise<LockfileSyncResult> => {
    const range = await resolveLockfileDiffRange(trigger, deps.git);
    if (!range.ok) {
        return { status: 'skipped', reason: range.reason };
    }

    const diffOutput = await deps.git
        .diff(['--name-only', range.fromRef, range.toRef, '--', LOCKFILE_NAME])
        .catch(() => '');
    if (diffOutput.trim().length === 0) {
        return { status: 'skipped', reason: 'unchanged' };
    }

    const installRes = deps.installFrozen();
    if (!installRes.ok) {
        const detail = installRes.message?.trim();
        return {
            status: 'install-failed',
            message: detail && detail.length > 0 ? detail : 'pnpm install failed',
        };
    }

    return { status: 'synced' };
};

/** 解析 sync-lockfile CLI 参数为钩子触发上下文。 */
export const parseLockfileSyncArgs = (argv: readonly string[]): LockfileSyncTrigger | undefined => {
    const [hook = '', arg1 = '', arg2 = '', arg3 = ''] = argv;
    switch (hook) {
        case 'post-merge':
            return { hook: 'post-merge' };
        case 'post-rewrite':
            return { hook: 'post-rewrite', command: arg1 };
        case 'post-checkout':
            return {
                hook: 'post-checkout',
                prevHead: arg1,
                nextHead: arg2,
                isBranchCheckout: arg3 === '1',
            };
        default:
            return undefined;
    }
};
