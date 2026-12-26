import { createApi } from '#api';
import { dayjs, loadEnvironment } from '#infra';
import { run } from '#runner';
import { archiveList } from '#tasks';

loadEnvironment();
const api = createApi('qw');

const TARGET = 'Qiuwen_talk:存废讨论/文件快速删除提报';

const getReportedTitle = (
    _firstLine: string,
    links: Array<{ title: string; ns: number }>,
): string | undefined => links.find(({ ns }) => ns === 6)?.title;

(async () => {
    await run(
        { api, site: 'qw' },
        () =>
            archiveList(api, {
                target: TARGET,
                archiveTitle: `${TARGET}/存档/${dayjs().tz().format('YYYY年')}`,
                getReportedTitle,
            }),
        true,
    );
})();
