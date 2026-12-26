import { access, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { format, type FormatConfig } from 'oxfmt';
import { logger, pluralize } from '#infra';
import oxfmtConfig from '../oxfmt.config';
import { buildSiteReadmes, type WorkflowFile } from './lib/readmes';

const WORKFLOW_DIR = resolve(process.cwd(), '.github/workflows');

const { ignorePatterns: _ignorePatterns, overrides: _overrides, ...formatConfig } = oxfmtConfig;
const README_FORMAT_CONFIG: FormatConfig = formatConfig;

const isWorkflowFile = (fileName: string) => /\.ya?ml$/i.test(fileName);

const readWorkflowFiles = async (): Promise<WorkflowFile[]> => {
    const entries = await readdir(WORKFLOW_DIR, { withFileTypes: true });
    const files: WorkflowFile[] = [];

    for (const entry of entries) {
        if (!entry.isFile() || !isWorkflowFile(entry.name)) {
            continue;
        }

        files.push({
            fileName: entry.name,
            raw: await readFile(join(WORKFLOW_DIR, entry.name), 'utf-8'),
        });
    }

    return files.toSorted((a, b) =>
        a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0,
    );
};

const readExisting = async (path: string) => {
    try {
        return await readFile(resolve(process.cwd(), path), 'utf-8');
    } catch {
        return undefined;
    }
};

const main = async (): Promise<void> => {
    const files = await readWorkflowFiles();
    const { readmes, warnings, scripts } = buildSiteReadmes(files);

    warnings.forEach(warning => logger.warn(warning));

    for (const script of scripts) {
        try {
            await access(resolve(process.cwd(), script));
        } catch {
            throw new Error(`Referenced script does not exist: ${script}.`);
        }
    }

    let changed = 0;
    for (const { path, content } of readmes) {
        const formatted = await format(path, content, README_FORMAT_CONFIG);
        if (formatted.errors.length > 0) {
            throw new Error(
                `Formatting failed for ${path}:\n${formatted.errors.map(error => error.message).join('\n')}`,
            );
        }

        const current = await readExisting(path);
        if (current === formatted.code) {
            logger.info(`Unchanged: ${path}.`);
            continue;
        }

        await writeFile(resolve(process.cwd(), path), formatted.code, 'utf-8');
        changed += 1;
        logger.success(`${current === undefined ? 'Created' : 'Updated'}: ${path}.`);
    }

    logger.success(`Completed: updated ${pluralize(changed, 'file')}.`);
};

if (import.meta.main) {
    await main();
}
