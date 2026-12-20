import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { editedPage, runtime } from '../../../helpers/bot';

const TARGET = 'Qiuwen_talk:内容评选';
const ARCHIVE_TITLE = 'Qiuwen_talk:内容评选/存档/2026年11月';
const OCTOBER = 'Qiuwen_talk:内容评选/存档/2026年10月';
const SUMMARY = '[Bot] 存档讨论';
const MAIN_REVID = 201;

const HEADER = '<noinclude>{{/header}}</noinclude>';

const THREAD_A = `== 条目甲 ==
{{存档至|Talk:条目甲}}
{{Archive top|status=+|result=当选。2026年10月1日 (四) 16:01 (CST)}}
{{article2|条目甲}}，分类：，'''提名类型：'''[[Qiuwen:好文章|'''好文章''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)
{{Archive bottom}}`;

const THREAD_B = `== File:图片乙.jpg ==
{{Archive top|status=+|result=通过。}}
{{Make public|1=3|status=|note=|end=yes|endtime=2026年11月10日 (二) 12:00（CST）}}
{{article2|File:图片乙.jpg}}，分类：，'''提名类型：'''[[Qiuwen:每日影像|'''每日影像''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)
{{Archive bottom}}`;

const THREAD_C = `== 条目丙 ==
{{存档至}}
{{Archive top|status=-|result=落选。}}
{{article2|条目丙}}，分类：，'''提名类型：'''[[Qiuwen:特色条目|'''特色条目''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)
{{Archive bottom}}`;

const THREAD_D = `== 进行中 ==
{{article2|条目丁}}，分类：，'''提名类型：'''[[Qiuwen:好文章|'''好文章''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)`;

const CLAIM = `== 第一批特色条目认领 ==
本章节长期有效。

=== User:Example ===
{{Talkendh|通过}}
示例认领。
{{Talkendf}}`;

const CONTENT = `${[HEADER, THREAD_A, THREAD_B, THREAD_C, THREAD_D, CLAIM].join('\n\n')}\n`;

const ARCHIVE = [THREAD_B, THREAD_C].join('\n\n');

const DISCUSSION = `${[HEADER, THREAD_D, CLAIM].join('\n\n')}\n`;

const closedThread = (type: string, result: string, subject = '测试条目') => `== ${subject} ==
{{Archive top|${result}}}
{{article2|${subject}}}，提名类型：${type}
{{Archive bottom}}`;

const BODY_A = `{{Archive top|status=+|result=当选。2026年10月1日 (四) 16:01 (CST)}}
{{article2|条目甲}}，分类：，'''提名类型：'''[[Qiuwen:好文章|'''好文章''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)
{{Archive bottom}}`;

const BODY_B = `{{Archive top|status=+|result=通过。}}
{{Make public|1=3|status=|note=|end=yes|endtime=2026年11月10日 (二) 12:00（CST）}}
{{article2|File:图片乙.jpg}}，分类：，'''提名类型：'''[[Qiuwen:每日影像|'''每日影像''']]，提名人：Example 2026年10月1日 (四) 12:00 (CST)
{{Archive bottom}}`;

const BLOCK_A = `== 条目甲 ==
{{移动自|${OCTOBER}#条目甲}}
${BODY_A}`;

const BLOCK_B = `== File:图片乙.jpg ==
{{移动自|${ARCHIVE_TITLE}#File:图片乙.jpg}}
${BODY_B}`;

const PAGE_A_REVID = 301;

const PAGE_A_BEFORE = `{{Article history
| action1 = FAC
| action1date = 2026-01-01
| action1link = #旧评选
| action1result = pass
}}
旧讨论。2026年1月2日 (五) 12:00 (CST)`;

const PAGE_A_AFTER = `{{Article history
| action1 = FAC
| action1date = 2026-01-01
| action1link = #旧评选
| action1result = pass
|action2=GA
|action2date=2026-10-01
|action2oldid=801
|action2result=pass
}}
旧讨论。2026年1月2日 (五) 12:00 (CST)`;

const PAGE_B_AFTER = `{{Article history
|action1=POTD
|action1date=2026-11-10
|action1oldid=802
|action1result=pass
}}`;

interface PageFixture {
    content: string;
    revid: number;
}

interface StubOptions {
    mainContent: string;
    pages?: Record<string, PageFixture>;
    archiveExists?: boolean;
    revisionError?: boolean;
}

const setup = ({
    mainContent,
    pages = {},
    archiveExists = false,
    revisionError = false,
}: StubOptions) => {
    const stub = runtime.stubs.qw;

    stub.post.mockImplementation((params: { prop?: string; titles?: string; rvstart?: string }) => {
        const title = params.titles;

        if (params.prop === 'revisions') {
            if (params.rvstart) {
                if (revisionError) {
                    return Promise.resolve({ data: { errors: [{ code: 'maxlag' }] } });
                }
                const revid = title === 'File:图片乙.jpg' ? 802 : 801;
                return Promise.resolve({
                    data: { query: { pages: [{ title, revisions: [{ revid }] }] } },
                });
            }
            if (title === TARGET) {
                return Promise.resolve({
                    data: {
                        query: {
                            pages: [
                                {
                                    title,
                                    revisions: [{ content: mainContent, revid: MAIN_REVID }],
                                },
                            ],
                        },
                    },
                });
            }

            const results = title?.split('|').map(raw => {
                const name = raw.replaceAll('_', ' '),
                    page =
                        raw === ARCHIVE_TITLE && archiveExists
                            ? { content: '== 条目戊 ==', revid: 501 }
                            : (pages[raw] ?? pages[name]);
                return page ? { title: name, revisions: [page] } : { title: name, missing: true };
            });
            return Promise.resolve({ data: { query: { pages: results } } });
        }

        if (params.prop === 'info') {
            const titles = (title ?? '').split('|').filter(Boolean);
            const results = titles.map(item => {
                const exists =
                    item === TARGET ||
                    pages[item] !== undefined ||
                    (item === ARCHIVE_TITLE && archiveExists);
                return exists ? { title: item } : { title: item, missing: true };
            });

            return Promise.resolve({
                data: { query: { pages: results } },
            });
        }

        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });

    stub.postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

    return stub;
};

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.useFakeTimers({ now: new Date('2026-11-20T00:00:00+08:00') });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('存档已结案讨论串，移除提名模板并补写 Article history', async () => {
    const stub = setup({
        mainContent: CONTENT,
        pages: {
            条目甲: { content: '正文\n[[Category:测试]]\n', revid: 901 },
            'Talk:条目甲': {
                content: `{{GAC}}\n{{Template:GA nominee|提名理由}}\n{{GAN}}\n{{Template:Featured article candidates|条目甲}}\n{{FAC}}\n{{Talk header}}\n${PAGE_A_BEFORE}`,
                revid: PAGE_A_REVID,
            },
        },
    });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(6);

    const pageA = stub.postWithToken.mock.calls[0]![1];
    expect(pageA.title).toBe('Talk:条目甲');
    expect(pageA.text).toBe(`{{Talk header}}\n${PAGE_A_AFTER}\n\n${BLOCK_A}\n`);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({
            titles: '条目甲',
            rvstart: '2026-10-01T08:01:00Z',
            rvdir: 'older',
            rvlimit: 1,
        }),
    );
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({ titles: 'File:图片乙.jpg', rvstart: '2026-11-10T04:00:00Z' }),
    );
    expect(pageA.baserevid).toBe(PAGE_A_REVID);
    expect(pageA.summary).toBe(SUMMARY);

    const pageB = stub.postWithToken.mock.calls[1]![1];
    expect(pageB.title).toBe('File_talk:图片乙.jpg');
    expect(pageB.text).toBe(`${PAGE_B_AFTER}\n\n${BLOCK_B}\n`);
    expect(pageB.baserevid).toBeUndefined();

    const article = stub.postWithToken.mock.calls[2]![1];
    expect(article).toMatchObject({ title: '条目甲', baserevid: 901, nocreate: true });
    expect(editedPage(article)).toBe('正文\n[[Category:测试]]\n{{GA}}\n');

    expect(stub.postWithToken.mock.calls[3]![1]).toMatchObject({
        title: OCTOBER,
        text: `{{talkarchive}}\n\n${THREAD_A}`,
        createonly: true,
    });
    const archive = stub.postWithToken.mock.calls[4]![1];
    expect(archive.title).toBe(ARCHIVE_TITLE);
    expect(archive.text).toBe(`{{talkarchive}}\n\n${ARCHIVE}`);
    expect(archive.appendtext).toBeUndefined();

    const discussion = stub.postWithToken.mock.calls[5]![1];
    expect(discussion.title).toBe(TARGET);
    expect(discussion.text).toBe(DISCUSSION);
    expect(discussion.baserevid).toBe(MAIN_REVID);

    expect(runtime.logger.info).toHaveBeenCalledWith('Queued for archive: 条目甲 (Talk:条目甲).');
    expect(runtime.logger.info).toHaveBeenCalledWith(
        'Queued for archive: 条目丙 (no target page).',
    );
    expect(runtime.logger.info).toHaveBeenCalledWith('Skipped 进行中: not closed.');
    expect(runtime.logger.info).toHaveBeenCalledWith('Skipped 第一批特色条目认领: claim section.');
    expect(runtime.logger.success).toHaveBeenCalledWith('Archived 3 threads.');
});

it('存档页已存在时追加，支持繁体存檔至与无链接的重选类型', async () => {
    const thread = `== 条目戊 ==
{{存檔至|Talk:条目戊}}
{{Archive top|status=-|result=落选。}}
{{article2|条目戊}}，分类：，提名类型：'''特色条目重选'''，提名人：Example 2026年10月5日 (一) 00:15 (JST)
{{Archive bottom}}`;

    const stub = setup({
        mainContent: `${HEADER}\n\n${thread}\n`,
        archiveExists: true,
    });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);

    const page = stub.postWithToken.mock.calls[0]![1];
    expect(page.title).toBe('Talk:条目戊');
    expect(page.text).toContain(`{{移动自|${ARCHIVE_TITLE}}}`);
    expect(page.text).toContain('|action1=FAR');
    expect(page.text).toContain('|action1result=fail\n}}');
    expect(page.text).toContain('|action1date=2026-11-20');
    expect(page.text).not.toMatch(/action1(?:oldid|link)/u);
    expect(page.text).toContain('== 条目戊 ==');

    const archive = stub.postWithToken.mock.calls[1]![1];
    expect(archive.title).toBe(ARCHIVE_TITLE);
    expect(archive.text).toBe(`== 条目戊 ==\n\n${thread}`);
    expect(archive.baserevid).toBe(501);

    const discussion = stub.postWithToken.mock.calls[2]![1];
    expect(discussion.title).toBe(TARGET);
    expect(discussion.text).toBe(`${HEADER}\n`);
});

it('没有已结案讨论串时不产生编辑', async () => {
    const stub = setup({ mainContent: `${HEADER}\n\n${THREAD_D}\n`, archiveExists: true });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(runtime.logger.info).toHaveBeenCalledWith('No threads need to be archived.');
});

it('空存档至与无法判定的类型只写当月存档页', async () => {
    const thread = `== 无效评选 ==
{{存档至}}
{{Archive top|status=-|result=快速删除。}}
{{Archive bottom}}`;

    const stub = setup({ mainContent: `${HEADER}\n\n${thread}\n` });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);

    const archive = stub.postWithToken.mock.calls[0]![1];
    expect(archive.text).toBe(`{{talkarchive}}\n\n${thread}`);

    const discussion = stub.postWithToken.mock.calls[1]![1];
    expect(discussion.text).toBe(`${HEADER}\n`);
});

it('重试时跳过已存档的讨论页，仍补齐条目模板', async () => {
    const page = `{{GAC}}\n${PAGE_A_BEFORE}\n\n${BLOCK_A}\n`;
    const stub = setup({
        mainContent: `${HEADER}\n\n${THREAD_A}\n`,
        pages: {
            'Talk:条目甲': { content: page, revid: PAGE_A_REVID },
            条目甲: { content: '正文', revid: 902 },
        },
    });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);
    expect(stub.postWithToken.mock.calls[0]![1]).toMatchObject({
        title: '条目甲',
        text: '正文\n{{GA}}',
    });
    expect(stub.postWithToken.mock.calls[1]![1].title).toBe(OCTOBER);
    expect(runtime.logger.info).toHaveBeenCalledWith(
        'Skipped Talk:条目甲: 条目甲 already archived.',
    );
});

it('同一目标页的两条讨论串合并写入并依次续号', async () => {
    const first = `== 条目己 ==
{{存档至|Talk:条目己}}
{{Archive top|status=+|result=当选。}}
{{article2|条目己}}，分类：，'''提名类型：'''[[Qiuwen:好文章|'''好文章''']]，提名人：Example 2026年10月5日 (一) 12:00 (CST)
{{Archive bottom}}`;

    const second = `== 条目庚 ==
{{存档至|Talk:条目己}}
{{Archive top|status=+|result=当选。}}
{{article2|条目庚}}，分类：，'''提名类型：'''[[Qiuwen:特色条目|'''特色条目''']]，提名人：Example 2026年10月6日 (二) 12:00 (CST)
{{Archive bottom}}`;

    const stub = setup({
        mainContent: `${HEADER}\n\n${first}\n\n${second}\n`,
        pages: {
            条目己: { content: '正文己', revid: 903 },
            条目庚: { content: '正文庚\n{{好文章}}', revid: 904 },
        },
    });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(5);
    expect(stub.postWithToken.mock.calls[1]![1]).toMatchObject({
        title: '条目己',
        text: '正文己\n{{GA}}',
    });
    expect(stub.postWithToken.mock.calls[2]![1]).toMatchObject({
        title: '条目庚',
        text: '正文庚\n{{FA}}',
    });

    const page = stub.postWithToken.mock.calls[0]![1];
    expect(page.title).toBe('Talk:条目己');
    expect(page.text).toContain('|action1=GA');
    expect(page.text).toContain('|action2=FAC');
    expect(page.text).toContain('== 条目己 ==');
    expect(page.text).toContain('== 条目庚 ==');
});

it('status 缺失时按 result 文本判定结果', async () => {
    const thread = `== 条目辛 ==
{{存档至|Talk:条目辛}}
{{Archive top|result=净支持票不足，落选。}}
{{article2|条目辛}}，分类：，'''提名类型：'''[[Qiuwen:特色条目|'''特色条目''']]，提名人：Example 2026年10月5日 (一) 12:00 (CST)
{{Archive bottom}}`;

    const stub = setup({ mainContent: `${HEADER}\n\n${thread}\n` });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);

    const page = stub.postWithToken.mock.calls[0]![1];
    expect(page.title).toBe('Talk:条目辛');
    expect(page.text).toContain('|action1=FAC');
    expect(page.text).toContain('|action1result=fail\n}}');
});

it('无法判定评选类型时仍存档讨论串但不写 Article history', async () => {
    const thread = `== 无类型 ==
{{存档至|Talk:无类型}}
{{Archive top|status=+|result=当选。}}
{{Archive bottom}}`;

    const stub = setup({ mainContent: `${HEADER}\n\n${thread}\n` });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);

    const page = stub.postWithToken.mock.calls[0]![1];
    expect(page.title).toBe('Talk:无类型');
    expect(page.text).toBe(
        `== 无类型 ==\n{{移动自|${ARCHIVE_TITLE}#无类型}}\n{{Archive top|status=+|result=当选。}}\n{{Archive bottom}}\n`,
    );
    expect(page.text).not.toContain('Article history');
    expect(runtime.logger.info).toHaveBeenCalledWith(
        'Skipped Article history for 无类型: unknown type or result.',
    );
});

it('已登记相同评选链接时不再新增 action 参数', async () => {
    const page = `{{Article history
|action1=GA
|action1date=2026-10-01
|action1link=Special:固定链接/201#条目甲
|action1result=pass}}`;

    const stub = setup({
        mainContent: `${HEADER}\n\n${THREAD_A}\n`,
        pages: { 'Talk:条目甲': { content: page, revid: PAGE_A_REVID } },
    });

    await import('@/bot/qw/archive-fac');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);

    const pageEdit = stub.postWithToken.mock.calls[0]![1];
    expect(pageEdit.title).toBe('Talk:条目甲');
    expect(pageEdit.text).toBe(`${page}\n\n${BLOCK_A}\n`);
    expect(pageEdit.text).not.toContain('action2');
});

it('两个讨论共用同一条目版本时仍分别登记，其他讨论页不引用异页版本', async () => {
    const second = THREAD_A.replace('== 条目甲 ==', '== 第二次评选 ==').replace(
        'Talk:条目甲',
        'Talk:条目甲|Talk:其他',
    );
    const stub = setup({ mainContent: [HEADER, THREAD_A, second].join('\n\n') });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls;
    expect(edits[0]![1].text).toContain('|action1oldid=801');
    expect(edits[0]![1].text).toContain('|action2oldid=801');
    expect(edits[1]![1].title).toBe('Talk:其他');
    expect(edits[1]![1].text).not.toMatch(/action1(?:oldid|link)/u);
});

it('结案时间只有日期时不使用提名签名或当前版本', async () => {
    const stub = setup({
        mainContent: `${HEADER}\n\n${THREAD_B.replace(' (二) 12:00（CST）', '')}`,
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const text = stub.postWithToken.mock.calls[0]![1].text;
    expect(text).toContain('|action1date=2026-11-10');
    expect(text).not.toMatch(/action1(?:oldid|link)/u);
});

it('条目版本查询出错时不写入或移除讨论', async () => {
    const stub = setup({ mainContent: `${HEADER}\n\n${THREAD_A}`, revisionError: true });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

it('本批重名或含模板的标题只链接至当月存档', async () => {
    const second = THREAD_A.replace('当选。', '通过。');
    const third = THREAD_A.replace('== 条目甲 ==', '== {{示例|甲=乙}} ==').replace(
        '当选。',
        '已通过。',
    );
    const stub = setup({ mainContent: [HEADER, THREAD_A, second, third].join('\n\n') });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.postWithToken.mock.calls[0]![1].text.split(`{{移动自|${OCTOBER}}}`)).toHaveLength(
        4,
    );
});

it.each([
    'status=-|result=特色条目落选，但入选[[Qiuwen:好文章|好文章]]。',
    'result=未當選特色條目，直接獲評「好文章」。',
    'status=done|result=特色条目未通过，列为好文章。',
    'status=-|result=特色条目落选，按特殊程序直接纳入好文章。',
    'result=未达到特色条目标准，改评为好文章。',
])('特色落选后明确授予好文章资格时登记转评并仅加 GA（%s）', async result => {
    const stub = setup({
        mainContent: closedThread('特色条目', result),
        pages: { 测试条目: { content: '正文', revid: 506 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls;
    expect(edits[0]![1].text).toContain('|action1=FAC');
    expect(edits[0]![1].text).toContain('|action1result=failbutga');
    expect(edits[1]![1]).toMatchObject({ title: '测试条目', text: '正文\n{{GA}}' });
});

it.each([
    ['特色条目', 'status=-|result=落选，建议参选好文章。'],
    ['特色条目', 'result=特色条目落选，未入选好文章。'],
    ['特色条目', 'result=未入选好文章。'],
    ['特色条目', 'status=done|result=落选，可以直接纳入好文章。'],
    ['特色条目', 'status=-|result=已入选好文章，本次特色条目落选。'],
    ['特色条目', 'status=-|result=特色条目落选，但仅建议另行提名好文章。'],
    ['特色条目', 'result=结案。'],
    ['好文章', 'result=未入选。'],
    ['好文章重选', 'status=+|result=维持。'],
    ['特色条目重审', 'status=done|result=通过。'],
    ['特色条目重选', 'status=-|result=撤销。'],
    ['每日影像', 'status=+|result=当选。'],
])('%s 结案时不应添加标记（%s）', async (type, result) => {
    const stub = setup({
        mainContent: closedThread(type, result),
        pages: { 测试条目: { content: '正文', revid: 507 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.postWithToken.mock.calls.map(([, edit]) => edit.title)).toEqual([
        'Talk:测试条目',
        ARCHIVE_TITLE,
        TARGET,
    ]);
    expect(stub.post).not.toHaveBeenCalledWith(expect.objectContaining({ titles: '测试条目' }));
});

it.each([
    ['好文章', '{{GA}}'],
    ['好文章', '{{模板:好文章}}'],
    ['好文章', '{{FA}}'],
    ['好文章', '{{Featured article}}'],
    ['特色条目', '{{FA|B1}}'],
    ['特色条目', '{{Template:Featured_article}}'],
    ['特色条目', '#重定向 [[另一条目]]'],
])('%s 当选后跳过无需修改的正文（%s）', async (type, content) => {
    const stub = setup({
        mainContent: closedThread(type, 'status=+'),
        pages: { 测试条目: { content, revid: 508 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledWith(expect.objectContaining({ titles: '测试条目' }));
    expect(stub.postWithToken.mock.calls.map(([, edit]) => edit.title)).not.toContain('测试条目');
});

it('结案提及过去的好文章资格时仍以本次特色当选为准', async () => {
    const stub = setup({
        mainContent: closedThread('特色条目', 'status=+|result=已入选好文章，现当选特色条目。'),
        pages: { 测试条目: { content: '正文\n{{GA}}\n{{Featured article}}', revid: 511 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.postWithToken.mock.calls[1]![1]).toMatchObject({
        title: '测试条目',
        text: '正文\n{{Featured article}}',
    });
});

it('同一条目只写一次且 FA 优先，保留示例和分类', async () => {
    const body = '正文<!-- {{FA}} -->\n<nowiki>{{GA}}</nowiki>\n{{示例|{{GA}}}}\n[[Category:测试]]';
    const stub = setup({
        mainContent: [
            closedThread('特色条目', 'result=当选。', ':测试_条目'),
            closedThread('好文章', 'status=done', '测试 条目'),
        ].join('\n\n'),
        pages: { '测试 条目': { content: `${body}\n{{GA}}`, revid: 509 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const articles = stub.postWithToken.mock.calls.filter(([, edit]) => edit.title === '测试 条目');
    expect(articles).toHaveLength(1);
    expect(articles[0]![1]).toMatchObject({
        text: `${body}\n{{FA}}`,
        baserevid: 509,
        nocreate: true,
    });
});

it('正文写入冲突时保留原评选供下次重试', async () => {
    const stub = setup({
        mainContent: THREAD_A,
        pages: { 条目甲: { content: '正文', revid: 510 } },
    });
    stub.postWithToken
        .mockResolvedValueOnce({ data: { edit: { result: 'Success' } } })
        .mockResolvedValueOnce({ data: { error: { code: 'editconflict' } } });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toHaveLength(1);
    expect(stub.postWithToken.mock.calls.map(([, edit]) => edit.title)).toEqual([
        'Talk:条目甲',
        '条目甲',
    ]);
});

it.each([
    ["[[Qiuwen:特色条目|'''特色条目''']]重选", 'FAR', 'GAR'],
    ['[[Qiuwen:特色条目|特色条目重选]]', 'FAR', 'GAR'],
    ['[[Qiuwen:好文章|好文章]]重審', 'GAR', 'FAR'],
])('从完整提名字段识别 %s，移除对应的重选模板', async (type, code, other) => {
    const thread = closedThread(type, 'status=+|result=维持。')
        .replace('提名类型：', "分类：[[特色条目]]，'''提名類型：")
        .replace(type, `${type}'''，提名人：[[User:好文章|好文章]]`);
    const stub = setup({
        mainContent: thread,
        pages: {
            'Talk:测试条目': {
                content: `{{FAB1}}\n{{Template:${code}}}\n{{${other}}}`,
                revid: 520,
            },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const text = editedPage(stub.postWithToken.mock.calls[0]![1]);
    expect(text).toContain(`|action1=${code}\n`);
    expect(text).toContain('|action1result=pass');
    expect(text).toContain('{{FAB1}}');
    expect(text).toContain(`{{${other}}}`);
    expect(text).not.toContain(`{{Template:${code}}}`);
    expect(stub.post).not.toHaveBeenCalledWith(expect.objectContaining({ titles: '测试条目' }));
});

it.each([
    [
        '北京—拉萨高速公路',
        "'''公示3日，2026年10月31日 (六) 17:26结束{{#if:|||}}'''<!-- Template:Make public -->",
        '2026-10-31T09:26:00Z',
    ],
    [
        '梁宝寺煤矿“11·19”火灾事故',
        '{{Make public|end=yes|endtime=2026年10月31日 23:15}}',
        '2026-10-31T15:15:00Z',
    ],
    [
        '福州市初中毕业会考、高级中等学校招生考试',
        '公示三天，2026年10月31日 23:10（CST）期满',
        '2026-10-31T15:10:00Z',
    ],
    ['带时区的公示', '公示3日，2026年11月1日 00:15 (JST)结束', '2026-10-31T15:15:00Z'],
])('公示跨月签名按实际结束日期取版本，章节链接保留标点（%s）', async (subject, notice, cutoff) => {
    const thread = closedThread(
        '好文章',
        'status=+|result=当选。2026年11月1日 (日) 01:06 (CST)',
        subject,
    ).replace(
        '{{Archive bottom}}',
        `:${notice}——示例 2026年10月28日 (三) 17:26 (CST)\n{{Archive bottom}}`,
    );
    const stub = setup({ mainContent: thread });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const talk = editedPage(stub.postWithToken.mock.calls[0]![1]);
    expect(talk).toContain('|action1date=2026-10-31');
    expect(talk).toContain(`{{移动自|${OCTOBER}#${subject}}}`);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({ titles: subject, rvstart: cutoff }),
    );
    expect(stub.postWithToken.mock.calls[1]![1].title).toBe(OCTOBER);
});

it.each([
    [
        'status=-|result=落选。2026年11月2日 12:00 (CST)',
        '评选期：2026年10月3日 10:30至2026年10月31日 10:30',
        '2026-10-31',
        '2026-10-31T02:30:00Z',
    ],
    [
        'status=+|result=当选。2026年11月2日 12:00 (CST)',
        '评选期：2026年10月3日 10:30至2026年10月31日 10:30',
        '2026-10-31',
        '2026-10-31T02:30:00Z',
    ],
    [
        'status=-|result=提前关闭。2026年10月31日 23:20',
        '评选期：2026年10月3日 10:30至2026年11月12日 10:30',
        '2026-10-31',
        '2026-10-31T15:20:00Z',
    ],
    [
        'status=-|result=落选。2026年10月31日 9:20',
        '评选期：2026年10月3日 10:30至2026年11月1日 10:30',
        '2026-10-31',
        '2026-10-31T01:20:00Z',
    ],
    [
        'status=-|result=落选。2026年11月2日 12:00 (CST)',
        '公示3日，2026年10月31日 23:20结束。撤销公示。',
        '2026-11-02',
        '2026-11-02T04:00:00Z',
    ],
])('辨别有效期限与提前结案（%s，%s）', async (result, deadline, date, cutoff) => {
    const thread = closedThread('特色条目', result).replace(
        '{{Archive bottom}}',
        `${deadline}\n{{Archive bottom}}`,
    );
    const stub = setup({ mainContent: thread });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(editedPage(stub.postWithToken.mock.calls[0]![1])).toContain(`|action1date=${date}`);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({ titles: '测试条目', rvstart: cutoff }),
    );
});

it('跨年确认通过时，月档与里程碑均按北京时间的公示截止日确定', async () => {
    vi.setSystemTime(new Date('2027-01-01T01:00:00+08:00'));
    const thread = closedThread('好文章', 'status=+|result=当选。2027年1月1日 00:05').replace(
        '{{Archive bottom}}',
        '公示3日，2026年12月31日 23:59结束。\n{{Archive bottom}}',
    );
    const stub = setup({ mainContent: thread });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const [talk, archive] = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(talk.text).toContain('|action1date=2026-12-31');
    expect(talk.text).toContain(`{{移动自|${TARGET}/存档/2026年12月#测试条目}}`);
    expect(archive.title).toBe(`${TARGET}/存档/2026年12月`);
    expect(stub.post).toHaveBeenCalledWith(
        expect.objectContaining({ rvstart: '2026-12-31T15:59:00Z' }),
    );
});

it('跨月重试复用已写入的无日期月档与里程碑，新的评选使用本次运行日', async () => {
    const first = closedThread('好文章', 'status=-|result=落选。', '条目甲');
    vi.setSystemTime(new Date('2026-10-31T15:59:00Z'));
    const stub = setup({ mainContent: first });
    stub.postWithToken.mockImplementation((_token, { title }) =>
        Promise.resolve(
            title === TARGET
                ? { data: { error: { code: 'editconflict' } } }
                : { data: { edit: { result: 'Success' } } },
        ),
    );
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toHaveLength(1);
    const [talk, archive, cleanup] = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(talk.text).toContain('|action1date=2026-10-31');
    expect(talk.text).not.toContain('oldid');
    expect(archive.title).toBe(OCTOBER);
    expect(cleanup.baserevid).toBe(MAIN_REVID);

    vi.resetModules();
    runtime.reset();
    vi.setSystemTime(new Date('2026-10-31T16:01:00Z'));
    const next = closedThread('好文章', 'status=-|result=落选。', '条目乙');
    setup({
        mainContent: [first, next].join('\n\n'),
        pages: {
            'Talk:条目甲': { content: talk.text, revid: 601 },
            [OCTOBER]: { content: archive.text, revid: 602 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits.map(edit => edit.title)).toEqual(['Talk:条目乙', ARCHIVE_TITLE, TARGET]);
    expect(edits[0].text).toContain('|action1date=2026-11-01');
    expect(edits[1].text).toBe(`{{talkarchive}}\n\n${next}`);
    expect(edits[2].text).toBe('');
});

it('重试时只有讨论页已写入则校正来源，不重复登记历史', async () => {
    const partial = `${PAGE_A_AFTER}\n\n${BLOCK_A.replace(OCTOBER, ARCHIVE_TITLE)}\n`;
    const stub = setup({
        mainContent: THREAD_A,
        pages: {
            'Talk:条目甲': { content: partial, revid: 604 },
            条目甲: { content: '正文\n{{GA}}', revid: 605 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits[0]).toMatchObject({
        title: 'Talk:条目甲',
        baserevid: 604,
        text: `${PAGE_A_AFTER}\n\n${BLOCK_A}\n`,
    });
    expect(edits[1]).toMatchObject({ title: OCTOBER, text: `{{talkarchive}}\n\n${THREAD_A}` });
    expect(edits[2].title).toBe(TARGET);
});

it('旧月档与讨论页原文均匹配时沿用已经写入的月份', async () => {
    const stub = setup({
        mainContent: THREAD_A,
        pages: {
            'Talk:条目甲': { content: BLOCK_A.replace(OCTOBER, ARCHIVE_TITLE), revid: 606 },
            [ARCHIVE_TITLE]: { content: `{{talkarchive}}\n\n${THREAD_A}\n`, revid: 607 },
            条目甲: { content: '正文\n{{GA}}', revid: 608 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.postWithToken.mock.calls.map(([, edit]) => edit.title)).toEqual([TARGET]);
});

it('月档已收录相同章节时只补齐同名的另一次提名，不重复追加', async () => {
    const second = THREAD_A.replace('12:00 (CST)', '12:30 (CST)');
    const stub = setup({
        mainContent: [THREAD_A, second].join('\n\n'),
        pages: {
            [OCTOBER]: { content: `{{talkarchive}}\n\n${THREAD_A}`, revid: 609 },
            'Talk:条目甲': { content: `${PAGE_A_AFTER}\n\n${BLOCK_A}\n`, revid: 610 },
            条目甲: { content: '正文\n{{GA}}', revid: 611 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits[0].text).toContain('|action3=GA');
    expect(edits[0].text.split(`{{移动自|${OCTOBER}}}`)).toHaveLength(3);
    expect(edits[1]).toMatchObject({
        title: OCTOBER,
        baserevid: 609,
        text: ['{{talkarchive}}', THREAD_A, second].join('\n\n'),
    });
    expect(edits[2].text).toBe('');
});

it('提名签名未注明时区时按北京时间区分同名的两次评选', async () => {
    const second = THREAD_A.replace('12:00 (CST)', '12:30');
    const stub = setup({
        mainContent: second,
        pages: {
            [OCTOBER]: { content: THREAD_A, revid: 621 },
            'Talk:条目甲': { content: BLOCK_A, revid: 622 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits[0].text).toContain('12:30');
    expect(edits[1].text).toBe([THREAD_A, second].join('\n\n'));
    expect(edits[2].title).toBe(TARGET);
});

it('同一次提名新增回复时保留原串并告警，共用讨论页的其他提名照常处理', async () => {
    const changed = THREAD_A.replace('{{Archive bottom}}', '新增回复\n{{Archive bottom}}');
    const next = THREAD_A.replaceAll('条目甲', '条目乙')
        .replace('Talk:条目乙', 'Talk:条目甲')
        .replace('2026年10月1日 (四) 16:01', '2026年11月1日 (日) 16:01');
    const stub = setup({
        mainContent: [HEADER, changed, next].join('\n\n'),
        pages: {
            [OCTOBER]: { content: THREAD_A, revid: 612 },
            'Talk:条目甲': { content: `{{GAC}}\n${PAGE_A_AFTER}\n\n${BLOCK_A}`, revid: 613 },
            条目甲: { content: '正文甲', revid: 614 },
            条目乙: { content: '正文乙', revid: 615 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(runtime.logger.warn).toHaveBeenCalledWith(expect.stringContaining('条目甲'));
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits.map(edit => edit.title)).toEqual(['Talk:条目甲', '条目乙', ARCHIVE_TITLE, TARGET]);
    expect(edits[0].text).toContain('{{GAC}}');
    expect(edits[0].text).not.toContain('新增回复');
    expect(edits[0].text).toContain('|action3=GA');
    expect(edits[1].text).toBe('正文乙\n{{GA}}');
    expect(edits[2].text).toBe(`{{talkarchive}}\n\n${next}`);
    expect(edits[3].text).toBe([HEADER, changed].join('\n\n'));

    // 若最后清理源页失败，重读两个已写入的副本也只能清理乙。
    vi.resetModules();
    runtime.reset();
    setup({
        mainContent: [HEADER, changed, next].join('\n\n'),
        pages: {
            [OCTOBER]: { content: THREAD_A, revid: 612 },
            [ARCHIVE_TITLE]: { content: edits[2].text, revid: 623 },
            'Talk:条目甲': { content: edits[0].text, revid: 624 },
            条目甲: { content: '正文甲', revid: 614 },
            条目乙: { content: edits[1].text, revid: 625 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(runtime.logger.warn).toHaveBeenCalledWith(expect.stringContaining('条目甲'));
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken.mock.calls[0]![1]).toMatchObject({
        title: TARGET,
        text: edits[3].text,
    });
});

it('撤销后重新公示只采用最后一次有效日期，缺少时刻时不填版本号', async () => {
    const thread = closedThread(
        '好文章',
        'status=+|result=当选。2026年11月3日 09:00 (CST)',
    ).replace(
        '{{Archive bottom}}',
        [
            '{{Make public|endtime=2026年10月20日 17:00}}',
            '撤销公示。',
            '公示3日，2026年10月30日结束。——示例 2026年10月27日 17:00 (CST)',
            '{{Archive bottom}}',
        ].join('\n'),
    );
    const stub = setup({ mainContent: thread });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    const talk = editedPage(stub.postWithToken.mock.calls[0]![1]);
    expect(talk).toContain('|action1date=2026-10-30');
    expect(talk).not.toContain('oldid');
    expect(stub.postWithToken.mock.calls[1]![1].title).toBe(OCTOBER);
});

it('月档已写入而结案文字被修改时不覆盖、不清源', async () => {
    const stub = setup({
        mainContent: THREAD_A.replace('status=+|result=当选', 'status=-|result=落选'),
        pages: { [OCTOBER]: { content: THREAD_A, revid: 616 } },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(runtime.logger.warn).toHaveBeenCalledWith(expect.stringContaining('条目甲'));
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

it('某月存档写入失败时不清理源页，重试只写缺失的月份', async () => {
    const content = [THREAD_A, THREAD_B].join('\n\n');
    const stub = setup({ mainContent: content });
    stub.postWithToken.mockImplementation((_token, { title }) =>
        Promise.resolve(
            title === ARCHIVE_TITLE
                ? { data: { error: { code: 'articleexists' } } }
                : { data: { edit: { result: 'Success' } } },
        ),
    );
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toHaveLength(1);
    const edits = stub.postWithToken.mock.calls.map(([, edit]) => edit);
    expect(edits.map(edit => edit.title)).toEqual([
        'Talk:条目甲',
        'File_talk:图片乙.jpg',
        OCTOBER,
        ARCHIVE_TITLE,
    ]);
    vi.resetModules();
    runtime.reset();
    setup({
        mainContent: content,
        pages: {
            'Talk:条目甲': { content: edits[0].text, revid: 617 },
            'File_talk:图片乙.jpg': { content: edits[1].text, revid: 618 },
            [OCTOBER]: { content: edits[2].text, revid: 619 },
        },
    });
    await import('@/bot/qw/archive-fac');
    expect((await runtime.drain()).errors).toEqual([]);
    expect(stub.postWithToken.mock.calls.map(([, edit]) => edit.title)).toEqual([
        ARCHIVE_TITLE,
        TARGET,
    ]);
    expect(stub.postWithToken.mock.calls[0]![1].text).toBe(`{{talkarchive}}\n\n${THREAD_B}`);
});
