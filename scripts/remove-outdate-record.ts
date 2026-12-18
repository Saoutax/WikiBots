import { logger, pluralize, readGHFile, writeGHFile } from '@/infra';
import { filterOutdatedRecords } from './lib/outdated-records';

(async () => {
    const filepath = 'data/inUsedRedirect.json',
        { content, sha } = await readGHFile(filepath),
        data = JSON.parse(content) as Record<string, string[]>,
        original = JSON.stringify(data, null, 4);

    const { filtered, removed } = filterOutdatedRecords(data);

    removed.forEach(timestamp => {
        logger.info(
            `Removed record older than 14 days: ${timestamp} (${pluralize(data[timestamp]?.length ?? 0, 'item')}).`,
        );
    });

    logger.info(`Removed ${pluralize(removed.length, 'record')} older than 14 days in total.`);

    const newContent = JSON.stringify(filtered, null, 4);

    if (newContent === original) {
        logger.info('No outdated records to remove; skipping update.');
        return;
    }
    await writeGHFile(filepath, newContent, 'chore: auto remove outdate record', sha);

    logger.success(`Updated ${filepath}.`);
})();
