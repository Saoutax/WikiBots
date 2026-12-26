import Parser from 'wikiparser-node';
import { createApi } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, loadEnvironment } from '#infra';
import { run } from '#runner';
import { archiveList } from '#tasks';
import { findTemplates } from '#wikitext';

loadEnvironment();
const api = createApi('qw');

const TARGET = 'Qiuwen_talk:存废讨论/关注度提报';

const getReportedTitle = (
    firstLine: string,
    links: Array<{ title: string; ns: number }>,
): string | undefined => {
    const fromTemplate = findTemplates(Parser.parse(firstLine), ...qwTemplates['Find sources'])[0]
        ?.getValue('1')
        ?.trim();

    if (fromTemplate) {
        return fromTemplate;
    }

    return (links.find(({ ns }) => ns !== 2 && ns !== 3) ?? links[0])?.title;
};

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
