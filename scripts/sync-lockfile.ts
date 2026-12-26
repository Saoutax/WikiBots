import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { simpleGit } from 'simple-git';
import { logger } from '#infra';
import { parseLockfileSyncArgs, syncLockfileIfNeeded } from './lib/git-hooks';

const installFrozen = () => {
    logger.start(
        '[sync-lockfile] Detected pnpm-lock.yaml changes; running pnpm install --frozen-lockfile...',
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

const main = async (): Promise<void> => {
    const trigger = parseLockfileSyncArgs(process.argv.slice(2));
    if (!trigger) {
        logger.warn('[sync-lockfile] Unknown hook arguments; skipped.');
        return;
    }

    const result = await syncLockfileIfNeeded(trigger, {
        git: simpleGit(),
        installFrozen,
    });
    if (result.status === 'synced') {
        logger.success('[sync-lockfile] Dependencies synced successfully.');
    } else if (result.status === 'install-failed') {
        logger.warn(
            `[sync-lockfile] Automatic dependency sync failed (${result.message}); please run \`pnpm install\` manually.`,
        );
    }
};

if (import.meta.main) {
    await main();
}
