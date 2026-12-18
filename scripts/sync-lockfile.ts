import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { simpleGit } from 'simple-git';
import { parseLockfileSyncArgs, syncLockfileIfNeeded } from './lib/git-hooks';

const installFrozen = () => {
    console.log(
        '[sync-lockfile] 检测到 pnpm-lock.yaml 更新，正在执行 pnpm install --frozen-lockfile...',
    );
    const res = spawnSync('pnpm', ['install', '--frozen-lockfile'], {
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });

    return {
        ok: res.status === 0 && !res.error,
        ...(res.error?.message ? { message: res.error.message } : {}),
    };
};

(async () => {
    const trigger = parseLockfileSyncArgs(process.argv.slice(2));
    if (!trigger) {
        console.warn('[sync-lockfile] 未知的钩子参数，已跳过。');
        return;
    }

    const result = await syncLockfileIfNeeded(trigger, {
        git: simpleGit(),
        installFrozen,
    });
    if (result.status === 'synced') {
        console.log('[sync-lockfile] 依赖已同步完成。');
    } else if (result.status === 'install-failed') {
        console.warn(
            `[sync-lockfile] 自动同步依赖失败（${result.message}），请手动执行 \`pnpm install\`。`,
        );
    }
})();
