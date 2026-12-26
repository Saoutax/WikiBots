import { glob, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import process from 'node:process';
import { applyEdits, findNodeAtLocation, getNodeValue, modify, parseTree } from 'jsonc-parser';
import { logger } from '#infra';
import { isSourceFile, resolvePrefix, scopesChanged } from './lib/scopes';

/** Path relative to the repository root. */
const SETTINGS_REPO_PATH = '.vscode/settings.json';

/** Absolute path for local filesystem access. */
const SETTINGS_LOCAL_PATH = resolve(process.cwd(), SETTINGS_REPO_PATH);

const getScopes = async (): Promise<string[]> => {
    const srcDir = resolve(process.cwd(), 'src');
    const scopes: string[] = [];

    for await (const relativePath of glob('**/*.ts', { cwd: srcDir })) {
        const fileName = basename(relativePath);
        if (!isSourceFile(fileName)) {
            continue;
        }

        const stem = fileName.slice(0, -'.ts'.length);
        if (stem === 'index') {
            continue;
        }

        const dir = dirname(relativePath);
        const segments = dir === '.' ? [] : dir.split(sep);
        const prefix = resolvePrefix(segments);
        if (prefix !== null) {
            scopes.push(`${prefix}/${stem}`);
        }
    }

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
 * Modifies the scopes array in-place (preserving comments) and writes .vscode/settings.json.
 */
const writeScopes = async (raw: string, newScopes: string[]): Promise<void> => {
    const edits = modify(raw, ['conventionalCommits.scopes'], newScopes, {
        formattingOptions: { insertSpaces: true, tabSize: 4, eol: '\n' },
    });
    const newContent = applyEdits(raw, edits);

    await writeFile(SETTINGS_LOCAL_PATH, newContent, 'utf-8');
};

const main = async (): Promise<void> => {
    if (process.env.GITHUB_ACTIONS !== 'true') {
        throw new Error('This script is intended for GitHub Actions only; do not run it locally.');
    }

    const { raw, oldScopes } = await readLocalScopes();
    const scopes = await getScopes();

    if (!scopesChanged(oldScopes, scopes)) {
        logger.info('No changes in scopes; skipping update.');
        return;
    }

    await writeScopes(raw, scopes);

    logger.success('Updated conventionalCommits.scopes.');
};

if (import.meta.main) {
    await main();
}
