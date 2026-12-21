import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MediaWikiApiError } from 'wiki-saikou';
import { runtime } from '../../../helpers/bot';

const CATEGORY = 'Category:含有空的问题条目模板的条目';

interface PostParams {
    list?: string;
    prop?: string;
    titles?: string;
    cmtitle?: string;
    cmnamespace?: string;
    cmtype?: string;
}

interface PageEntry {
    title: string;
    content: string;
    revid: number;
}

const configureStub = (pages: PageEntry[]) => {
    const stub = runtime.stubs.qw;
    const byTitle = new Map(pages.map(page => [page.title, page]));

    stub.post.mockImplementation((params: PostParams) => {
        if (params.list === 'categorymembers') {
            return Promise.resolve({
                data: {
                    query: {
                        categorymembers: pages.map(page => ({ ns: 0, title: page.title })),
                    },
                },
            });
        }

        if (params.prop === 'revisions') {
            const requested = (params.titles ?? '').split('|').filter(Boolean);
            return Promise.resolve({
                data: {
                    query: {
                        pages: requested.flatMap(title => {
                            const page = byTitle.get(title);
                            return page
                                ? [
                                      {
                                          title: page.title,
                                          revisions: [{ content: page.content, revid: page.revid }],
                                      },
                                  ]
                                : [];
                        }),
                    },
                },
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
});

afterEach(() => {
    vi.restoreAllMocks();
});

it('分类为空时直接结束且不查询页面正文', async () => {
    const stub = configureStub([]);

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(1);
    expect(stub.post).toHaveBeenCalledWith({
        action: 'query',
        list: 'categorymembers',
        cmtitle: CATEGORY,
        cmprop: 'title',
        cmnamespace: '0',
        cmtype: 'page',
        cmcontinue: undefined,
        cmlimit: 'max',
    });
    expect(stub.postWithToken).not.toHaveBeenCalled();
    expect(runtime.logger.info).toHaveBeenCalledWith(`No pages found in ${CATEGORY}.`);
});

it('识别全部 8 个模板名称（含首字母大小写、下划线与 Template 前缀）并清理独占行换行', async () => {
    const aliases = [
        'Multiple issues',
        'Multiple_issues',
        'Template:Multiple_issues',
        'Article issues',
        'Issues',
        'Mi',
        'mi',
        '多个问题',
        '多個問題',
        '问题条目',
        '問題條目',
    ];
    const stub = configureStub(
        aliases.map((alias, index) => ({
            title: `别名条目-${index}`,
            content: `{{${alias}}}\n条目正文`,
            revid: 10 + index,
        })),
    );

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(aliases.length);
    for (const [index, call] of stub.postWithToken.mock.calls.entries()) {
        expect(call[1].title).toBe(`别名条目-${index}`);
        expect(call[1].text).toBe('条目正文');
        expect(call[1].baserevid).toBe(10 + index);
        expect(call[1].nocreate).toBe(true);
        expect(call[1].summary).toBe('[Bot] 移除空的问题条目模板');
    }
});

it('保留首字母之外大小写不同或位于主命名空间的同名引用', async () => {
    const kept = '{{MI}}\n{{MULTIPLE ISSUES}}\n{{:Multiple issues}}\n条目正文';
    const stub = configureStub([
        { title: '混用同名引用', content: `{{Multiple issues}}\n${kept}`, revid: 99 },
    ]);

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    expect(stub.postWithToken.mock.calls[0]![1]).toMatchObject({
        title: '混用同名引用',
        text: kept,
        baserevid: 99,
    });
});

it('忽略空白、HTML 注释与纯展示/元参数，同时保留含有效参数的模板并跳过无改动页', async () => {
    const stub = configureStub([
        {
            title: '仅元参数与注释',
            content:
                '{{Multiple_issues|section=yes|collapsed=yes|talk=讨论|article=yes|date=2024年1月|nocat=yes|1= <!-- comment --> }}\n正文',
            revid: 101,
        },
        {
            title: '段落中与文末与同行',
            content: [
                '导言',
                '{{Multiple issues|}}',
                '{{Multiple issues}}{{Stub}}',
                '{{多个问题|{{Unreferenced}}}}',
                '<nowiki>{{Multiple issues}}</nowiki>',
                '{{Mi|1=  }}',
            ].join('\n'),
            revid: 102,
        },
        {
            title: '含子模板参数',
            content: '{{多个问题|{{Unreferenced|time=2024-01-01}}}}\n正文',
            revid: 103,
        },
        {
            title: '含旧版命名参数',
            content: '{{Multiple issues|wikify=2024年1月}}\n正文',
            revid: 104,
        },
        {
            title: '含未知命名参数',
            content: '{{Multiple issues|section=yes|foo=bar}}\n正文',
            revid: 105,
        },
        {
            title: '间接嵌入条目',
            content: '{{某个其他模板}}\n正文',
            revid: 106,
        },
    ]);

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);

    const editedByTitle = new Map(
        stub.postWithToken.mock.calls.map(call => [
            call[1].title as string,
            call[1].text as string,
        ]),
    );
    expect(editedByTitle.get('仅元参数与注释')).toBe('正文');
    expect(editedByTitle.get('段落中与文末与同行')).toBe(
        [
            '导言',
            '{{Stub}}',
            '{{多个问题|{{Unreferenced}}}}',
            '<nowiki>{{Multiple issues}}</nowiki>',
        ].join('\n'),
    );

    for (const skippedTitle of [
        '含子模板参数',
        '含旧版命名参数',
        '含未知命名参数',
        '间接嵌入条目',
    ]) {
        expect(runtime.logger.warn).toHaveBeenCalledWith(
            `Skipped page with no removable empty Multiple_issues template: ${skippedTitle}.`,
        );
    }
});

it('遇到受保护页面时记录 warn 并跳过，不中断任务', async () => {
    const stub = configureStub([
        {
            title: '受保护条目',
            content: '{{Mi}}\n正文',
            revid: 201,
        },
        {
            title: '正常条目',
            content: '{{Issues}}\n正文',
            revid: 202,
        },
    ]);

    stub.postWithToken.mockImplementation((_token: string, body: { title: string }) => {
        if (body.title === '受保护条目') {
            return Promise.reject(
                new MediaWikiApiError([{ code: 'protectedpage', text: 'Protected' }]),
            );
        }
        return Promise.resolve({ data: { edit: { result: 'Success' } } });
    });

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);
    expect(runtime.logger.warn).toHaveBeenCalledWith(
        'Skipped protected page: 受保护条目 (protectedpage).',
    );
    expect(runtime.logger.success).toHaveBeenCalledWith(
        'Removed 1 empty Multiple_issues template on 正常条目.',
    );
});

it('遇到编辑冲突时重新拉取最新版本并重试一次', async () => {
    const stub = runtime.stubs.qw;
    let queryCount = 0;

    stub.post.mockImplementation((params: PostParams) => {
        if (params.list === 'categorymembers') {
            return Promise.resolve({
                data: { query: { categorymembers: [{ ns: 0, title: '冲突条目' }] } },
            });
        }
        if (params.prop === 'revisions') {
            queryCount++;
            return Promise.resolve({
                data: {
                    query: {
                        pages: [
                            {
                                title: '冲突条目',
                                revisions: [
                                    queryCount === 1
                                        ? { content: '{{Multiple issues}}\n旧正文', revid: 301 }
                                        : { content: '{{Multiple issues}}\n新正文', revid: 302 },
                                ],
                            },
                        ],
                    },
                },
            });
        }
        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });

    let editCount = 0;
    stub.postWithToken.mockImplementation(() => {
        editCount++;
        if (editCount === 1) {
            return Promise.reject(
                new MediaWikiApiError([{ code: 'editconflict', text: 'Edit conflict' }]),
            );
        }
        return Promise.resolve({ data: { edit: { result: 'Success' } } });
    });

    await import('@/bot/qw/empty-multiple-issues');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(2);
    expect(stub.postWithToken.mock.calls[0]![1].baserevid).toBe(301);
    expect(stub.postWithToken.mock.calls[1]![1].baserevid).toBe(302);
    expect(stub.postWithToken.mock.calls[1]![1].text).toBe('新正文');
});
