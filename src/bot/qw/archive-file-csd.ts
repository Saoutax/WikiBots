import { createTarget } from '#api';
import { dayjs, loadEnvironment } from '#infra';
import { run } from '#runner';
import { archiveList } from '#tasks';

const getReportedTitle = (
    _firstLine: string,
    links: Array<{ title: string; ns: number }>,
): string | undefined => links.find(({ ns }) => ns === 6)?.title;

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const TARGET = 'Qiuwen_talk:存废讨论/文件快速删除提报';

    await run(
        loginTarget,
        () =>
            archiveList(api, {
                target: TARGET,
                archiveTitle: `${TARGET}/存档/${dayjs().tz().format('YYYY年')}`,
                getReportedTitle,
            }),
        true,
    );
};
if (import.meta.main) {
    await main();
}
