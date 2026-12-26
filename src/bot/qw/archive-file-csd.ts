import { dayjs } from '#infra';
import { run } from '#runner';
import { archiveList } from '#tasks';

const getReportedTitle = (
    _firstLine: string,
    links: Array<{ title: string; ns: number }>,
): string | undefined => links.find(({ ns }) => ns === 6)?.title;

await run(
    'qw',
    async ({ api }) => {
        const TARGET = 'Qiuwen_talk:存废讨论/文件快速删除提报';

        await archiveList(api, {
            target: TARGET,
            archiveTitle: `${TARGET}/存档/${dayjs().tz().format('YYYY年')}`,
            getReportedTitle,
        });
    },
    { notify: true },
);
