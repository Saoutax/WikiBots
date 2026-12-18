import { Buffer } from 'node:buffer';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { applyEdits, findNodeAtLocation, getNodeValue, modify, parseTree } from 'jsonc-parser';
import { Octokit } from 'octokit';
import { logger } from '@/infra';
import { isSourceFile, resolvePrefix, scopesChanged } from './lib/scopes';

const octokit = new Octokit({
    auth: process.env.GITHUB_TOKEN,
});

const REPO_OWNER = 'Saoutax';
const REPO_NAME = 'WikiBots';

/** Path relative to the repository root - used for both local read and remote commit. */
const SETTINGS_REPO_PATH = '.vscode/settings.json';

/** Absolute path for local filesystem access. */
const SETTINGS_LOCAL_PATH = resolve(process.cwd(), SETTINGS_REPO_PATH);

const getScopes = async () => {
    const SRC = resolve(process.cwd(), 'src');
    const scopes: string[] = [];

    const walk = async (dir: string, segments: string[]): Promise<void> => {
        const entries = await readdir(dir, { withFileTypes: true });

        for (const entry of entries) {
            if (entry.isDirectory()) {
                await walk(join(dir, entry.name), [...segments, entry.name]);
                continue;
            }

            if (!isSourceFile(entry.name)) {
                continue;
            }

            const stem = entry.name.replace(/\.ts$/, '');

            if (stem === 'index') {
                continue;
            }

            const prefix = resolvePrefix(segments);
            if (prefix !== null) {
                scopes.push(`${prefix}/${stem}`);
            }
        }
    };

    await walk(SRC, []);
    return scopes.toSorted();
};

interface ScopesContext {
    raw: string;
    oldScopes: string[];
}

/**
 * Reads .vscode/settings.json and extracts current scopes without losing comments.
 */
const readLocalScopes = async (): Promise<ScopesContext> => {
    const raw = await readFile(SETTINGS_LOCAL_PATH, 'utf-8');
    const tree = parseTree(raw);
    const node = findNodeAtLocation(tree!, ['conventionalCommits.scopes']);
    const oldScopes = node ? (getNodeValue(node) as string[]) : [];

    return { raw, oldScopes };
};

/**
 * Modifies the scopes array in-place (preserving comments) and commits to the repo.
 */
const commitScopes = async (raw: string, newScopes: string[]) => {
    const { data } = await octokit.request('GET /repos/{owner}/{repo}/contents/{path}', {
        owner: REPO_OWNER,
        repo: REPO_NAME,
        path: SETTINGS_REPO_PATH,
        ref: 'main',
    });

    if (Array.isArray(data) || data.type !== 'file') {
        throw new Error(`Unexpected response type for ${SETTINGS_REPO_PATH}`);
    }

    const edits = modify(raw, ['conventionalCommits.scopes'], newScopes, {
        formattingOptions: { insertSpaces: true, tabSize: 4, eol: '\n' },
    });
    const newContent = applyEdits(raw, edits);
    const content = Buffer.from(newContent, 'utf-8').toString('base64');

    await octokit.request('PUT /repos/{owner}/{repo}/contents/{path}', {
        owner: REPO_OWNER,
        repo: REPO_NAME,
        path: SETTINGS_REPO_PATH,
        message: 'chore: auto generate conventionalCommits.scopes',
        content,
        sha: data.sha,
        branch: 'main',
    });
};

(async () => {
    const { raw, oldScopes } = await readLocalScopes();
    const scopes = await getScopes();

    if (!scopesChanged(oldScopes, scopes)) {
        logger.info('No changes in scopes; skipping commit.');
        return;
    }

    await commitScopes(raw, scopes);

    logger.success('Updated conventionalCommits.scopes and committed.');
})();
