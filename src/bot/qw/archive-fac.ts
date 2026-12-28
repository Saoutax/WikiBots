import Parser from 'wikiparser-node';
import qwTemplates from '#config/templates/qw.json';
import { createRateLimiter, dayjs, type Dayjs, logger, pluralize } from '#infra';
import type { PageContent } from '#lib';
import { run } from '#runner';
import {
    deriveTalkPage,
    extractChineseDate,
    findTemplates,
    getLatestSignature,
    normalizeHeadingSpacing,
    sameTitle,
    toSimplified,
} from '#wikitext';

type ActionCode = 'FAC' | 'FAR' | 'GA' | 'GAR' | 'POTD';

type ActionResult = 'pass' | 'fail' | 'failbutga';

type ArticleMarker = 'FA' | 'GA';

interface ActionInfo {
    code: ActionCode;
    result: ActionResult;
    marker: ArticleMarker | undefined;
    date: string;
    legacyLink: string;
    subject: string | undefined;
    cutoff: string | undefined;
}

interface Section {
    title: string;
    start: number;
    end: number;
    text: string;
    plainHeading: boolean;
}

interface ThreadInfo extends Section {
    targets: string[];
    nomination: Nomination;
    archiveTitle: string;
    fallback: boolean;
    action: ActionInfo | undefined;
    body: string;
}

interface Nomination {
    subject: string | undefined;
    code: ActionCode | undefined;
    nominator: string | undefined;
    signature: string | undefined;
}

interface Closing {
    date: string;
    cutoff: string | undefined;
}

interface SavedSection {
    title: string;
    text: string;
    nomination: Nomination;
    from: Parser.TranscludeToken | undefined;
    start: number;
}

interface Destination {
    page: PageContent | undefined;
    saved: SavedSection[];
}

interface ArchivePlan extends Destination {
    pending: ThreadInfo[];
    counts: Map<string, number>;
}

interface TalkPlan extends Destination {
    threads: ThreadInfo[];
    existing: Map<ThreadInfo, SavedSection>;
    conflict: boolean;
}

/**
 * 解析讨论串的第二存档目标
 *
 * @param root - 讨论串解析结果
 * @param article2 - Article2 模板
 * @returns 目标页标题
 */
const resolveTargets = (
    root: ReturnType<typeof Parser.parse>,
    article2: Parser.TranscludeToken | undefined,
): string[] => {
    const archiveTo = findTemplates(root, ...qwTemplates['存档至']);

    if (archiveTo.length > 0) {
        const targets = new Set<string>();

        for (const template of archiveTo) {
            for (let i = 1; i <= 10; i++) {
                const value = template.getValue(i)?.trim();
                if (value) {
                    targets.add(value);
                }
            }
        }

        return [...targets];
    }

    const raw = article2?.getValue('1')?.trim();
    const target = raw ? deriveTalkPage(raw) : undefined;

    return target ? [target] : [];
};

/**
 * 按关键词判断评选类型
 *
 * @param text - 包含评选类型说明的文本
 * @returns 评选类型代码
 */
const classifyType = (text: string): ActionCode | undefined => {
    const content = text.replaceAll("'", '').replaceAll('_', ' ');

    if (content.includes('每日影像')) {
        return 'POTD';
    }

    const reselect = content.includes('重选') || content.includes('重审');

    if (content.includes('特色')) {
        return reselect ? 'FAR' : 'FAC';
    }

    if (content.includes('好文章') || content.includes('优良')) {
        return reselect ? 'GAR' : 'GA';
    }

    return undefined;
};

const confirmsGA = (text: string): boolean =>
    text.split(/[，,。；;：:！!]|落选/u).some(clause => {
        const statement = clause.replace(
            /^(?:但|惟|不过|同时|故|现)?(?:该条目|本条目)?(?:按特殊程序)?/u,
            '',
        );
        return /^(?:已|仍)?(?:直接|转而|改|被)?(?:入选|当选|获评|评为|列为|纳入|转为|转)为?好文章(?!的|标准|评选)/u.test(
            statement,
        );
    });

const closingDate = (text: string): Closing | undefined => {
    const match =
        /(\d{4}年\d{1,2}月\d{1,2}日)(?:\s*[(（](?:星期)?[一二三四五六日天金木水火土月][)）])?(?:\s*((?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(?:\s*[(（]([CJ]ST|UTC(?:[+-]\d{1,2}(?::?\d{2})?)?)[)）])?)?/u.exec(
            text,
        );
    const date = match && extractChineseDate(match[1]!);
    if (!date) {
        return undefined;
    }
    const time = match[2]?.replace(/^(\d):/u, '0$1:');
    if (!time) {
        return { date, cutoff: undefined };
    }
    const stamp = getLatestSignature(`${match[1]} ${time} (${match[3] ?? 'CST'})`)?.timestamp;
    return {
        date: stamp?.tz().format('YYYY-MM-DD') ?? date,
        cutoff: stamp?.format('YYYY-MM-DD[T]HH:mm:ss[Z]'),
    };
};

/**
 * 生成目标讨论页正文：去掉原标题与存档至提示
 *
 * @param text - 讨论串原文
 * @returns 目标页正文
 */
const buildBody = (text: string): string => {
    const root = Parser.parse(text);

    root.querySelector<Parser.HeadingToken>('heading')?.remove(true);
    for (const template of findTemplates(root, ...qwTemplates['存档至'])) {
        template.remove(true);
    }

    return root.toString().trim();
};

const anchorKey = (title: string): string => title.trim().replaceAll(/[ _]+/gu, '_');

const canonical = (text: string): string => text.replaceAll('\r\n', '\n').trimEnd();

const parseNomination = (
    root: ReturnType<typeof Parser.parse>,
    article2 = findTemplates(root, ...qwTemplates.Article2)[0],
): Nomination => {
    const index = article2?.getAbsoluteIndex() ?? -1,
        line = root.getLines().find(([, start, end]) => index >= start && index < end)?.[0] ?? '',
        plain = toSimplified(Parser.parse(line).plainText()),
        field = /提名类型\s*[:：]?\s*([^，,；;]*?)(?=提名人|[，,；;]|$)/u.exec(plain)?.[1],
        // 若显示文字仅为缩写，仍可从类型字段中的链接目标识别评选。
        rawField = /提名[类類]型([^，,；;]*?)(?=提名人|[，,；;]|$)/u.exec(line)?.[1],
        subject = article2?.getValue('1')?.trim().replace(/^:/u, ''),
        nomination = /提名人\s*[:：]\s*(.+)/u.exec(plain)?.[1];
    return {
        subject,
        code: classifyType(field ?? plain) ?? classifyType(toSimplified(rawField ?? '')),
        nominator: nomination?.split(/\d{4}年/u)[0]?.trim(),
        signature: closingDate(nomination ?? '')?.cutoff,
    };
};

const articleMarker = (code: ActionCode, result: ActionResult): ArticleMarker | undefined => {
    if (result === 'failbutga' || (code === 'GA' && result === 'pass')) {
        return 'GA';
    }
    return code === 'FAC' && result === 'pass' ? 'FA' : undefined;
};

const deriveClosing = (
    root: ReturnType<typeof Parser.parse>,
    archiveTop: Parser.TranscludeToken,
    conclusion: string,
    result: ActionResult | undefined,
    now: Dayjs,
): Closing | undefined => {
    const declared = closingDate(conclusion),
        signed = getLatestSignature(archiveTop.toString())?.timestamp,
        // 机器人可能在原定期限之后才运行。结案时尚未到期的期限仍须排除。
        closedAt = signed ?? (declared?.cutoff ? dayjs.utc(declared.cutoff) : undefined),
        limit = closedAt?.isBefore(now) ? closedAt : now,
        usable = (value: Closing | undefined): value is Closing =>
            value !== undefined &&
            (!declared || value.date <= declared.date) &&
            (value.cutoff
                ? !dayjs.utc(value.cutoff).isAfter(limit)
                : value.date <= limit.tz().format('YYYY-MM-DD'));

    // 提前结束、撤回等情形不能套用原定期限。已撤销的公示不能决定结束日期。
    if (!/提前|撤回|快速关闭|即时不合标准/u.test(conclusion)) {
        // 在副本中把未展开的公示统一成站内显示格式，按实际顺序取最后一次有效公示。
        const copy = root.cloneNode();
        for (const notice of findTemplates(copy, ...qwTemplates['Make public'])) {
            const endtime = notice.getValue('endtime');
            if (endtime) {
                notice.replaceWith(`公示至${endtime}结束`);
            }
        }
        const plain = toSimplified(copy.plainText()),
            notice = [
                ...plain.matchAll(
                    /撤销公示|取消公示|公示\s*(?:至|(?:\d+|[一二三四五六七八九十]+)\s*[日天]\s*[，,：:])\s*(\d{4}年[^\n，。]{1,55}?)\s*(?:结束|期满)/gu,
                ),
            ].at(-1),
            publicEnd = closingDate(notice?.[1] ?? '');
        if (usable(publicEnd)) {
            return publicEnd;
        }

        const deadline =
            /评选期\s*[:：]?[^\n至]*至\s*(\d{4}年[^\n]{1,55})/u.exec(plain)?.[1] ??
            (result === 'fail'
                ? /若在\s*(\d{4}年[^前\n]{1,55})前未获通过/u.exec(plain)?.[1]
                : undefined);
        const end = closingDate(deadline ?? '');
        if (usable(end)) {
            return end;
        }
    }

    if (usable(declared)) {
        return declared;
    }
    if (signed && !signed.isAfter(now)) {
        return {
            date: signed.tz().format('YYYY-MM-DD'),
            cutoff: signed.format('YYYY-MM-DD[T]HH:mm:ss[Z]'),
        };
    }
    return undefined;
};

/**
 * 生成当月存档页片段
 *
 * @param thread - 讨论串
 * @returns 存档片段
 */
const buildArchiveBlock = ({ text }: ThreadInfo): string => text.trimEnd();

/**
 * 生成目标讨论页片段
 *
 * @param thread - 讨论串
 * @param archiveTitle - 当月存档页标题
 * @returns 目标页片段
 */
const buildDestinationBlock = ({ title, body }: ThreadInfo, archiveTitle: string): string =>
    `== ${title} ==\n{{移动自|${archiveTitle}}}\n${body}`;

const sections = (content: string): Section[] => {
    const result: Section[] = [];
    for (const heading of Parser.parse(content).querySelectorAll<Parser.HeadingToken>('heading')) {
        if (heading.level !== 2) {
            continue;
        }
        const section = heading.section();
        if (!section) {
            continue;
        }
        const start = heading.getAbsoluteIndex(),
            end = section.endIndex,
            title = heading.innerText.trim();
        result.push({
            start,
            end,
            title,
            text: content.slice(start, end),
            plainHeading:
                heading.toString().trim().slice(2, -2).trim() === title &&
                /^[\p{L}\p{N} ：:（）().·—–“”‘’、，。！？《》「」『』-]+$/u.test(title),
        });
    }
    return result;
};

/**
 * 删除已归档段落
 *
 * @param content - 页面内容
 * @param threads - 已归档讨论串
 * @returns 剩余内容
 */
const removeThreads = (content: string, threads: ThreadInfo[]): string => {
    let discussion = content;

    for (const { start, end } of [...threads].toSorted((a, b) => b.start - a.start)) {
        discussion = discussion.slice(0, start) + discussion.slice(end);
    }

    const trimmed = normalizeHeadingSpacing(discussion).trimEnd();

    return content.endsWith('\n') ? `${trimmed}\n` : trimmed;
};

const markArticle = (content: string, marker: ArticleMarker): string => {
    const root = Parser.parse(content);
    if (root.querySelector('redirect')) {
        return content;
    }

    const topLevel = (...names: string[]) =>
            findTemplates(root, ...names).filter(template => template.parentNode === root),
        hasFA = topLevel(...qwTemplates['Featured article']).length > 0,
        ga = topLevel(...qwTemplates['好文章']);

    if (marker === 'GA' && (hasFA || ga.length > 0)) {
        return content;
    }
    if (hasFA && ga.length === 0) {
        return content;
    }
    for (const template of ga) {
        template.remove(true);
    }

    const body = root.toString().trimEnd(),
        updated = hasFA ? body : [body, `{{${marker}}}`].filter(Boolean).join('\n');
    return content.endsWith('\n') ? `${updated}\n` : updated;
};

const sameNomination = (thread: ThreadInfo, saved: SavedSection): boolean => {
    const { subject, code, signature } = thread.nomination,
        other = saved.nomination;
    if (!subject || !other.subject || !sameTitle(subject, other.subject) || code !== other.code) {
        return false;
    }
    if (
        thread.nomination.nominator &&
        other.nominator &&
        thread.nomination.nominator !== other.nominator
    ) {
        return false;
    }
    if (signature && other.signature) {
        return signature === other.signature;
    }
    return sameTitle(thread.title, saved.title);
};

const sourceLink = (thread: ThreadInfo, archives: Map<string, ArchivePlan>): string => {
    const { archiveTitle, plainHeading, title } = thread;
    return plainHeading && archives.get(archiveTitle)!.counts.get(anchorKey(title)) === 1
        ? `${archiveTitle}#${title}`
        : archiveTitle;
};

const parseDestination = (page: PageContent | undefined, talk: boolean): Destination => {
    const saved: SavedSection[] = [];
    for (const section of sections(page?.content ?? '')) {
        const root = Parser.parse(section.text),
            top = findTemplates(root, ...qwTemplates['Archive top'])[0];
        if (!top) {
            continue;
        }
        const from = talk
            ? findTemplates(root, ...qwTemplates['移动自']).find(
                  template =>
                      template.parentNode === root &&
                      template.getAbsoluteIndex() < top.getAbsoluteIndex(),
              )
            : undefined;
        const text = talk
            ? section.text
                  .slice(
                      from
                          ? from.getAbsoluteIndex() + from.toString().length
                          : top.getAbsoluteIndex(),
                  )
                  .trimStart()
            : section.text;
        saved.push({
            title: section.title,
            text: canonical(text),
            nomination: parseNomination(root),
            from,
            start: section.start + (from?.getAbsoluteIndex() ?? 0),
        });
    }
    return { page, saved };
};

await run(
    'qw',
    async ({ api, bot }) => {
        const limiter = createRateLimiter();

        const TARGET = 'Qiuwen_talk:内容评选';
        const CLAIM_HEADING = '第一批特色条目认领';
        const SUMMARY = '[Bot] 存档讨论';

        const PASS_WORDS = ['当选', '入选', '通过', '维持', '恭喜', '获评'];

        // 先读完整的提名类型字段。「重选」有时在链接外，分类和提名人也可能带链接。

        // 仅识别结案人明确授予的资格，排除建议、否定、条件及过往评选。

        // 里程碑和正文共用同一结论，转评结果优先于原提名的通过或落选状态。
        const parseResult = (
            code: ActionCode | undefined,
            status: string | undefined,
            text: string,
        ): ActionResult | undefined => {
            const conclusion = text.replaceAll(/[\s“”「」『』"']/gu, '');
            if (code === 'FAC' && (status === 'failbutga' || status === '落选转好文章')) {
                return 'failbutga';
            }
            const rejection =
                    /落选|撤销|移除|不符|未(?:能)?(?:通过|当选|入选|获评|达)|不通过|不予/u.exec(
                        conclusion,
                    ),
                failed = status === '-' || !!rejection;
            if (code === 'FAC' && conclusion.includes('好文章')) {
                // 「已入选好文章，本次特色落选」中的旧资格不能当成本次转评。
                const decision = rejection
                    ? conclusion.slice(rejection.index + rejection[0].length)
                    : conclusion;
                if (failed && confirmsGA(decision)) {
                    return 'failbutga';
                }
                if (!failed && !/(?:当选|入选|获评|评为)为?特色条目/u.test(conclusion)) {
                    return undefined;
                }
            }
            if (failed) {
                return 'fail';
            }
            if ((code === 'FAC' || code === 'GA') && /维持|建议参选/u.test(conclusion)) {
                return undefined;
            }
            if (status === '+' || status === 'done') {
                return 'pass';
            }
            return PASS_WORDS.some(word => text.includes(word)) ? 'pass' : undefined;
        };

        // 公示模板展开后常省略时区。无时区的时刻按站点北京时间解释，查版本时统一转 UTC。

        // Article history 将 oldid 链接到当前讨论页的主题页，而非评选页。
        const resolveOldid = async (target: string, { subject, cutoff }: ActionInfo) => {
            const talk = subject && deriveTalkPage(subject);
            if (!subject || !talk || !sameTitle(talk, target) || !cutoff) {
                logger.info(`Skipped oldid for ${target}: unconfirmed subject or closing time.`);
                return undefined;
            }
            const { data } = await api.post<{
                query?: {
                    pages?: Array<{ missing?: boolean; revisions?: Array<{ revid: number }> }>;
                };
                error?: unknown;
                errors?: unknown;
            }>({
                action: 'query',
                prop: 'revisions',
                titles: subject,
                rvprop: 'ids',
                rvlimit: 1,
                rvstart: cutoff,
                rvdir: 'older',
                formatversion: 2,
            });
            const pages = data.query?.pages,
                page = pages?.[0];
            if (data.error || data.errors || pages?.length !== 1 || !page) {
                throw new Error(`Failed to read revisions for ${subject}`);
            }
            if (page.missing || page.revisions?.length === 0) {
                logger.info(`Skipped oldid for ${target}: no revision at closing time.`);
                return undefined;
            }
            const id = page.revisions?.[0]?.revid;
            if (!id || !Number.isSafeInteger(id) || id < 1) {
                throw new Error(`Invalid revision for ${subject}`);
            }
            return String(id);
        };

        /**
         * 更新目标页的 Article history
         *
         * @param target - 目标页标题
         * @param content - 目标页原文
         * @param action - 评选信息
         * @returns 更新后的内容
         */
        const updateArticleHistory = async (
            target: string,
            content: string,
            action: ActionInfo | undefined,
        ) => {
            const root = Parser.parse(content),
                template = findTemplates(root, ...qwTemplates['Article history'])[0];

            if (!action) {
                return content;
            }

            const history =
                template ??
                Parser.parse('{{Article history}}').querySelectorAll<Parser.TranscludeToken>(
                    'template',
                )[0]!;
            let max = 0;

            for (const key of history.getKeys()) {
                if (!key.toLowerCase().startsWith('action')) {
                    continue;
                }

                const index = Number.parseInt(key.slice(6), 10);
                if (Number.isFinite(index)) {
                    max = Math.max(max, index);
                }
            }

            for (let i = 1; i <= max; i++) {
                if (history.getValue(`action${i}link`)?.trim() === action.legacyLink) {
                    return content;
                }
            }

            const index = max + 1,
                start = history.getAbsoluteIndex(),
                length = history.toString().length,
                oldid = await limiter.run(() => resolveOldid(target, action));

            history.setValue(`action${index}`, action.code, true);
            history.setValue(`action${index}date`, action.date, true);
            if (oldid) {
                history.setValue(`action${index}oldid`, oldid, true);
            }
            history.setValue(`action${index}result`, action.result, true);

            const updated = history.toString().replace(/\s*\}\}$/u, '\n}}');
            if (!template) {
                return content.trim() ? `${updated}\n\n${content.trimStart()}` : updated;
            }
            return content.slice(0, start) + updated + content.slice(start + length);
        };

        const monthTitle = (date: Dayjs): string => `${TARGET}/存档/${date.format('YYYY年M月')}`;

        const parseClosedThreads = (content: string, revid: number, now: Dayjs): ThreadInfo[] => {
            const threads: ThreadInfo[] = [];
            for (const section of sections(content)) {
                const { title, text } = section;
                if (title === CLAIM_HEADING) {
                    logger.info(`Skipped ${title}: claim section.`);
                    continue;
                }
                const root = Parser.parse(text),
                    archiveTop = findTemplates(root, ...qwTemplates['Archive top'])[0],
                    bottom = findTemplates(root, ...qwTemplates['Archive bottom']).at(-1);
                if (
                    !archiveTop ||
                    !bottom ||
                    bottom.getAbsoluteIndex() < archiveTop.getAbsoluteIndex()
                ) {
                    logger.info(`Skipped ${title}: not closed.`);
                    continue;
                }
                const article2 = findTemplates(root, ...qwTemplates.Article2)[0],
                    nomination = parseNomination(root, article2),
                    { code, subject } = nomination,
                    targets = resolveTargets(root, article2).filter(
                        target =>
                            !sameTitle(target, TARGET) &&
                            !target.replaceAll(' ', '_').startsWith(`${TARGET}/存档/`),
                    ),
                    conclusion = toSimplified(
                        Parser.parse(archiveTop.getValue('result') ?? '').plainText(),
                    ),
                    result = parseResult(
                        code,
                        archiveTop.getValue('status')?.trim().toLowerCase(),
                        conclusion,
                    ),
                    closing = deriveClosing(root, archiveTop, conclusion, result, now),
                    date = closing?.date ?? now.format('YYYY-MM-DD'),
                    action =
                        code && result
                            ? {
                                  code,
                                  result,
                                  date,
                                  subject,
                                  cutoff: closing?.cutoff,
                                  marker: articleMarker(code, result),
                                  legacyLink: `Special:固定链接/${revid}#${title}`,
                              }
                            : undefined;
                threads.push({
                    ...section,
                    targets,
                    action,
                    nomination,
                    archiveTitle: monthTitle(dayjs(date)),
                    fallback: !closing,
                    body: buildBody(text),
                });
                logger.info(
                    `Queued for archive: ${title} (${targets.join(', ') || 'no target page'}).`,
                );
            }
            return threads;
        };

        // 只处理正文顶层的标记，保留示例、注释和其他模板参数中的内容。

        const markArticles = async (threads: ThreadInfo[]): Promise<void> => {
            // 存档至可以指定多个讨论页，正文始终以 article2 为准。
            const markers = new Map<string, ArticleMarker>();
            for (const { action } of threads) {
                if (!action?.marker || !action.subject) {
                    continue;
                }
                const page = Parser.normalizeTitle(action.subject, 0);
                if (!page.valid || page.ns !== 0 || page.fragment || page.interwiki) {
                    continue;
                }
                if (markers.get(page.displayTitle) !== 'FA') {
                    markers.set(page.displayTitle, action.marker);
                }
            }
            if (markers.size === 0) {
                return;
            }

            const pages = await bot.query.batchPages([...markers.keys()], 50);
            for (const [title, marker] of markers) {
                const page = pages[title];
                if (!page) {
                    logger.warn(`Skipped ${title}: article content is unavailable.`);
                    continue;
                }
                const text = markArticle(page.content, marker);
                if (text !== page.content) {
                    await limiter.run(() =>
                        bot.edit({
                            title,
                            text,
                            summary: `[Bot] 根据内容评选结果更新{{${marker}}}标记`,
                            baserevid: page.revid,
                            nocreate: true,
                        }),
                    );
                }
            }
        };

        // 只忽略传输产生的换行差异及章节末尾的空白，保留讨论中的实质变化。

        const readDestinationBatch = async (
            titles: readonly string[],
            talk: boolean,
        ): Promise<Map<string, Destination>> => {
            const uniqueTitles = [...new Set(titles)];
            const existMap = await bot.page.checkExist(uniqueTitles);
            const destinations = new Map<string, Destination>();

            for (const title of uniqueTitles) {
                const exists = existMap[title];
                if (exists === undefined) {
                    throw new Error(`Cannot determine whether page exists: ${title}`);
                }
                const page = exists
                    ? await limiter.run(() => bot.page.getContent(title))
                    : undefined;
                destinations.set(title, parseDestination(page, talk));
            }

            return destinations;
        };

        // 同名不等于同一次提名。签名时间不同的重提应分别处理。

        const readDestinations = async (threads: ThreadInfo[], now: Dayjs) => {
            const talks = new Map<string, TalkPlan>(),
                months = new Set(threads.map(thread => thread.archiveTitle)),
                archives = new Map<string, ArchivePlan>();
            if (threads.some(thread => thread.fallback)) {
                months.add(monthTitle(now.subtract(1, 'month')));
            }
            const targetDestinations = await readDestinationBatch(
                threads.flatMap(thread => thread.targets),
                true,
            );
            for (const [target, talk] of targetDestinations) {
                talks.set(target, { ...talk, threads: [], existing: new Map(), conflict: false });
                // 只回查与本批提名有关、确实指向本站内容评选月档的来源。
                for (const entry of talk.saved) {
                    const source = entry.from
                        ?.getValue('1')
                        ?.split('#')[0]
                        ?.trim()
                        .replaceAll(' ', '_');
                    if (
                        source &&
                        /^Qiuwen_talk:内容评选\/存档\/\d{4}年(?:[1-9]|1[0-2])月$/u.test(source) &&
                        threads.some(
                            thread =>
                                thread.targets.includes(target) &&
                                (entry.text === canonical(thread.body) ||
                                    sameNomination(thread, entry)),
                        )
                    ) {
                        months.add(source);
                    }
                }
            }
            const archiveDestinations = await readDestinationBatch([...months], false);
            for (const [month, archive] of archiveDestinations) {
                archives.set(month, { ...archive, pending: [], counts: new Map() });
            }
            return { talks, archives };
        };

        const planArchives = async (threads: ThreadInfo[], now: Dayjs) => {
            const { talks, archives } = await readDestinations(threads, now);
            // 先比对已有副本，按出现次数抵扣。每条只在自己的月档与讨论页都核实后才参与写回。
            const used = new Set<SavedSection>(),
                ready: ThreadInfo[] = [];
            for (const thread of threads) {
                const original = canonical(thread.text),
                    body = canonical(thread.body);
                let conflict = false,
                    matched: SavedSection | undefined;
                for (const [month, archive] of archives) {
                    const exact = archive.saved.find(
                        entry => !used.has(entry) && entry.text === original,
                    );
                    if (exact) {
                        thread.archiveTitle = month;
                        matched = exact;
                        break;
                    }
                    if (
                        archive.saved.some(
                            entry => !used.has(entry) && sameNomination(thread, entry),
                        )
                    ) {
                        conflict = true;
                    }
                }
                const copies = new Map<TalkPlan, SavedSection>();
                for (const target of thread.targets) {
                    const talk = talks.get(target)!;
                    const exact = talk.saved.find(
                        entry =>
                            !used.has(entry) &&
                            entry.text === body &&
                            sameTitle(thread.title, entry.title),
                    );
                    if (exact) {
                        copies.set(talk, exact);
                    } else if (
                        talk.saved.some(entry => !used.has(entry) && sameNomination(thread, entry))
                    ) {
                        conflict = true;
                    }
                }
                if (conflict) {
                    logger.warn(
                        `Skipped ${thread.title}: the saved discussion differs from the current nomination. Please review it manually.`,
                    );
                    for (const target of thread.targets) {
                        talks.get(target)!.conflict = true;
                    }
                    continue;
                }
                if (matched) {
                    used.add(matched);
                } else {
                    archives.get(thread.archiveTitle)!.pending.push(thread);
                }
                for (const [talk, entry] of copies) {
                    used.add(entry);
                    talk.existing.set(thread, entry);
                }
                for (const target of thread.targets) {
                    talks.get(target)!.threads.push(thread);
                }
                ready.push(thread);
            }
            for (const { page, pending, counts } of archives.values()) {
                const archive = [page?.content ?? '', ...pending.map(buildArchiveBlock)].join(
                    '\n\n',
                );
                for (const heading of Parser.parse(archive).querySelectorAll<Parser.HeadingToken>(
                    'heading',
                )) {
                    const key = anchorKey(heading.innerText);
                    counts.set(key, (counts.get(key) ?? 0) + 1);
                }
            }
            return { talks, archives, ready };
        };

        const savePage = async (title: string, text: string, page?: PageContent): Promise<void> => {
            await limiter.run(() =>
                bot.edit({
                    title,
                    text,
                    summary: SUMMARY,
                    ...(page ? { baserevid: page.revid, nocreate: true } : { createonly: true }),
                }),
            );
        };

        const archiveToTalkPages = async (
            talks: Map<string, TalkPlan>,
            archives: Map<string, ArchivePlan>,
        ): Promise<void> => {
            for (const [target, { page, threads, existing, conflict }] of talks) {
                const content = page?.content ?? '';
                let updated = content;
                // 讨论页已成功、月档尚未写入时，只修正对应的来源，不重复写里程碑。
                for (const [thread, saved] of [...existing].toSorted(
                    (a, b) => b[1].start - a[1].start,
                )) {
                    const from = saved.from,
                        source = sourceLink(thread, archives);
                    if (from && from.getValue('1') !== source) {
                        const end = saved.start + from.toString().length;
                        from.setValue('1', source);
                        updated =
                            updated.slice(0, saved.start) + from.toString() + updated.slice(end);
                    }
                    logger.info(`Skipped ${target}: ${thread.title} already archived.`);
                }
                const pending = threads.filter(thread => !existing.has(thread));
                // 共享讨论页出现冲突时，无法确定提名模板归属，保留原模板。
                if (pending.length && !conflict) {
                    const root = Parser.parse(updated),
                        names = new Set<string>();
                    for (const { nomination } of pending) {
                        if (nomination.code === 'FAR' || nomination.code === 'GAR') {
                            for (const name of qwTemplates[nomination.code]) {
                                names.add(name);
                            }
                        } else if (nomination.code === 'FAC' || nomination.code === 'GA') {
                            for (const name of [
                                ...qwTemplates['GA nominee'],
                                ...qwTemplates['Featured article candidates'],
                            ]) {
                                names.add(name);
                            }
                        }
                    }
                    const nominees = findTemplates(root, ...names).filter(
                        template => template.parentNode === root,
                    );
                    for (const template of nominees) {
                        template.remove(true);
                    }
                    if (nominees.length) {
                        updated = root.toString().replace(/^(?:[\t ]*\r?\n)+/u, '');
                    }
                }
                const blocks: string[] = [];
                for (const thread of pending) {
                    if (!thread.action) {
                        logger.info(
                            `Skipped Article history for ${thread.title}: unknown type or result.`,
                        );
                    }
                    updated = await updateArticleHistory(target, updated, thread.action);
                    blocks.push(buildDestinationBlock(thread, sourceLink(thread, archives)));
                }
                if (blocks.length) {
                    updated = `${[updated.trimEnd(), ...blocks].filter(Boolean).join('\n\n')}\n`;
                }
                if (updated !== content) {
                    await savePage(target, updated, page);
                    logger.success(
                        `Updated ${target} with ${pluralize(blocks.length, 'new thread')}.`,
                    );
                }
            }
        };

        const now = dayjs().tz(),
            { content, revid } = await bot.page.getContent(TARGET),
            threads = parseClosedThreads(content, revid, now);

        if (threads.length === 0) {
            logger.info('No threads need to be archived.');
            return;
        }

        const { talks, archives, ready } = await planArchives(threads, now);
        if (!ready.length) {
            return;
        }
        await archiveToTalkPages(talks, archives);
        await markArticles(ready);

        // 月档与源页分别校验版本。中途失败时保留源串，下次按已写入的章节续跑。
        for (const [title, { page, pending }] of archives) {
            if (pending.length) {
                const text = [
                    page?.content ?? '{{talkarchive}}',
                    ...pending.map(buildArchiveBlock),
                ].join('\n\n');
                await savePage(title, text, page);
            }
        }
        await savePage(TARGET, removeThreads(content, ready), { content, revid });
        logger.success(`Archived ${pluralize(ready.length, 'thread')}.`);
    },
    { notify: true },
);
