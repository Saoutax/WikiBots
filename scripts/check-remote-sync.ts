import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { simpleGit } from 'simple-git';
import { logger } from '#infra';
import { checkRemoteSync, formatRemoteSyncOutput } from './lib/git-hooks';

const FETCH_TIMEOUT_MS = 10_000;

const main = async (): Promise<void> => {
    const git = simpleGit({
        timeout: { block: FETCH_TIMEOUT_MS },
        allowEnvironment: ['GIT_TERMINAL_PROMPT'],
    }).env('GIT_TERMINAL_PROMPT', '0');

    const gitDirRaw = await git.revparse(['--git-dir']).catch(() => '.git');
    const gitDir = resolve(process.cwd(), gitDirRaw.trim());

    const result = await checkRemoteSync({
        git,
        hasGitPath: relativePath => existsSync(resolve(gitDir, relativePath)),
    });

    const output = formatRemoteSyncOutput(result);
    for (const line of output.lines) {
        if (output.level === 'error') {
            logger.error(line);
        } else if (output.level === 'warn') {
            logger.warn(line);
        } else {
            logger.info(line);
        }
    }

    process.exitCode = output.exitCode;
};

if (import.meta.main) {
    await main();
}
