import { posix } from 'node:path';
import { chunk } from 'es-toolkit';
import pMap from 'p-map';
import type { ApiQueryContinue, ApiQueryResponseWithResult } from 'types-mediawiki-response';
import Parser from 'wikiparser-node';
import { z } from 'zod';
import { createTarget } from '#api';
import { createRateLimiter, dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance, collectRecentChanges } from '#lib';
import { run } from '#runner';
import { getTimeData, updateTimeData } from '#state';

const extractFilenameFromUrl = (rawUrl: string): string | undefined => {
    try {
        const { hostname, pathname } = new URL(rawUrl);
        if (hostname === 'storage.moegirl.org.cn') {
            if (!pathname.startsWith('/moegirl/commons/')) {
                return undefined;
            }
            return decodeURIComponent(posix.basename(pathname)).trim();
        }
        // img/commons.moegirl.org.cn/(common|thumb)/<h1/<h2/<filename>(/<thumb>)?
        const parts = pathname.split('/').filter(Boolean);
        if (parts.length < 4 || (parts[0] !== 'common' && parts[0] !== 'thumb')) {
            return undefined;
        }
        return decodeURIComponent(parts[3]!).trim();
    } catch {
        return undefined;
    }
};

export const main = async (): Promise<void> => {
    loadEnvironment();
    const cmTarget = createTarget('cm');
    const cmapi = cmTarget.api;
    const zhTarget = createTarget('zh');
    const zhapi = zhTarget.api;

    const configSchema = z.object({
        excludeCategory: z.array(z.string()),
        excludePrefix: z.array(z.string()),
        excludeTitle: z.array(z.string()),
        excludeFile: z.array(z.string()),
    });

    const ALLOWED_EXTENSIONS = new Set([
        '.png',
        '.gif',
        '.jpg',
        '.jpeg',
        '.webp',
        '.svg',
        '.pdf',
        '.jp2',
        '.mp3',
        '.ttf',
        '.woff2',
        '.ogg',
        '.ogv',
        '.oga',
        '.flac',
        '.opus',
        '.wav',
        '.webm',
        '.midi',
        '.mid',
        '.mpg',
        '.mpeg',
    ]);

    const MOEGIRL_URL_RE =
        /https?:\/\/(?:(?:img|commons)\.moegirl\.org\.cn\/(?:common|thumb)\/[^\s"'<>|[\]{}]+|storage\.moegirl\.org\.cn\/moegirl\/commons\/[^\s"'<>|[\]{}?!#]+)/giu;

    const zhbot = new BotInstance(zhapi),
        cmbot = new BotInstance(cmapi);

    const hasAllowedExtension = (file: string): boolean =>
        ALLOWED_EXTENSIONS.has(posix.extname(file).toLowerCase());

    const getPages = async (rcstart: string, rcend: string | undefined) => {
        const pages = new Set<string>();

        await collectRecentChanges<{ title: string }>(
            zhapi,
            {
                rcprop: 'title|timestamp',
                rctype: 'edit|new',
                rctag: '疑似外链调用内部文件',
                rcnamespace: '0|4|8|10|12|14|274|828',
                rcstart,
                rcend,
                rclimit: 'max',
            },
            list => {
                for (const rc of list) {
                    pages.add(rc.title);
                }
            },
        );

        return Array.from(pages);
    };

    const matchFiles = async (titles: string[]): Promise<Map<string, string>> => {
        const matches = new Map<string, string>();

        const { excludeCategory, excludePrefix, excludeTitle, excludeFile } =
            await zhbot.page.getJson('User:SaoMikoto/Bot/config/markImg.json', configSchema);

        const excludeFiles = new Set(excludeFile);
        const exclude = new Set([
            ...(await zhbot.query.categoryMembers(excludeCategory, false, ['page'])),
            ...excludeTitle,
        ]);

        const filteredTitles = titles.filter(
            title => !exclude.has(title) && !excludePrefix.some(prefix => title.startsWith(prefix)),
        );

        const pages = await zhbot.query.batchPages(filteredTitles);

        const record = (file: string, title: string): void => {
            if (!hasAllowedExtension(file)) {
                return;
            }
            const fileName = `File:${file}`;
            if (!excludeFiles.has(fileName)) {
                matches.set(fileName, title);
            }
        };

        for (const [title, { content }] of Object.entries(pages)) {
            const root = Parser.parse(content);
            for (const mw of root.querySelectorAll<Parser.TranscludeToken>('magic-word')) {
                if (mw.name.toLowerCase() !== 'filepath') {
                    continue;
                }
                const file = mw.getValue(1)?.trim();
                if (file) {
                    record(file, title);
                }
            }

            for (const match of content.matchAll(MOEGIRL_URL_RE)) {
                const file = extractFilenameFromUrl(match[0]);
                if (file) {
                    record(file, title);
                }
            }
        }

        return matches;
    };

    const notInCat = async (
        fileList: Map<string, string>,
        category: string,
    ): Promise<Map<string, string>> => {
        const targetCategory = `Category:${category}`;
        const limiter = createRateLimiter({ concurrency: 5 });

        const batches = await pMap(
            chunk([...fileList], 50),
            async files => {
                const titles = files.map(([file]) => file).join('|');
                const normalized = new Map<string, string>();
                const existing = new Set<string>();
                const categorized = new Set<string>();
                let continuation: ApiQueryContinue | undefined;
                do {
                    const { data } = await limiter.run(() =>
                        cmapi.post<ApiQueryResponseWithResult>({
                            action: 'query',
                            prop: 'categories',
                            titles,
                            clcategories: targetCategory,
                            cllimit: 'max',
                            ...continuation,
                        }),
                    );
                    for (const { from, to } of data.query.normalized ?? []) {
                        if (from && to) {
                            normalized.set(from, to);
                        }
                    }
                    for (const page of data.query.pages ?? []) {
                        if (page.title && !page.missing && !page.invalid) {
                            existing.add(page.title);
                            if (page.categories?.length) {
                                categorized.add(page.title);
                            }
                        }
                    }
                    continuation = data.continue;
                } while (continuation?.clcontinue);

                const missingCategory: Array<[string, string]> = [];
                for (const [file, source] of files) {
                    const title = normalized.get(file) ?? file;
                    if (existing.has(title) && !categorized.has(title)) {
                        missingCategory.push([title, source]);
                    }
                }
                return missingCategory;
            },
            { concurrency: 5 },
        );

        return new Map(batches.flat());
    };

    const addTemplate = async (file: string, pageName: string): Promise<void> => {
        await cmbot.edit({
            title: file,
            appendtext: `\n{{非链入使用|[[zhmoe:${pageName}]]}}`,
            summary: '标记存在非链入使用的文件',
            tags: 'Bot',
        });

        logger.success(`Marked file with non-linked usage template: ${file}.`);
    };

    await run([zhTarget, cmTarget], async () => {
        const now = dayjs.tz(),
            rcstart = now.toISOString(),
            rcend = await getTimeData('markImg');

        const pages = await getPages(rcstart, rcend);
        const fileList = await matchFiles(pages);
        const needMark = await notInCat(fileList, '非链入使用的文件');
        logger.info(
            `Window ${rcend ?? 'initial'} ~ ${rcstart}: scanned ${pluralize(pages.length, 'candidate page')}, matched ${pluralize(fileList.size, 'file')}, ${needMark.size} to mark.`,
        );
        const limiter = createRateLimiter();

        await limiter.map([...needMark], ([file, source]) => addTemplate(file, source));
        if (needMark.size > 0) {
            logger.success(`Completed: marked ${pluralize(needMark.size, 'file')}.`);
        } else {
            logger.info('No files need to be marked.');
        }

        await updateTimeData('markImg', rcstart);
    });
};
if (import.meta.main) {
    await main();
}
