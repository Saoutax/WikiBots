import { loadEnvironment, logger, pluralize } from '#infra';
import { updateTaskState } from '#state';
import { filterOutdatedRecords } from './lib/outdated-records';

const main = async (): Promise<void> => {
    loadEnvironment();
    const taskName = 'deleteRedirect';
    const updated = await updateTaskState(taskName, 'chore: auto remove outdate record', state => {
        const data = (state.inUsedRedirect ?? {}) as Record<string, string[]>;
        const { filtered, removed } = filterOutdatedRecords(data);

        removed.forEach(timestamp => {
            logger.info(
                `Removed record older than 14 days: ${timestamp} (${pluralize(data[timestamp]?.length ?? 0, 'item')}).`,
            );
        });

        logger.info(`Removed ${pluralize(removed.length, 'record')} older than 14 days in total.`);

        if (removed.length === 0) {
            logger.info('No outdated records to remove; skipping update.');
            return undefined;
        }

        return {
            ...state,
            inUsedRedirect: filtered,
        };
    });

    if (updated) {
        logger.success(`Updated ${taskName} state.`);
    }
};

if (import.meta.main) {
    await main();
}
