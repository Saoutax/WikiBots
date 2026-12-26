import Parser from 'wikiparser-node';
import { createTarget } from '#api';
import qwTemplates from '#config/templates/qw.json';
import { dayjs, loadEnvironment } from '#infra';
import { run } from '#runner';
import { archiveList } from '#tasks';
import { findTemplates } from '#wikitext';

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

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('qw');
    const { api } = loginTarget;

    const TARGET = 'Qiuwen_talk:存废讨论/关注度提报';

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
