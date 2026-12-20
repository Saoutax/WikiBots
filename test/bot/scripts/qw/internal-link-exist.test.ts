import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MediaWikiApiError } from 'wiki-saikou';
import { runtime } from '../../../helpers/bot';

const CATEGORY = 'Category:有蓝链却未移除内部链接助手模板的页面';
const SUMMARY_REPLACE = '[Bot] 移除已有蓝链的内部链接助手模板';
const SUMMARY_NULL_EDIT = '[Bot] 零编辑';

interface PostParams {
    list?: string;
    prop?: string;
    titles?: string;
    cmtitle?: string;
    converttitles?: boolean;
    redirects?: boolean;
}

interface PageEntry {
    title: string;
    content: string;
    revid: number;
}

interface InfoResponse {
    normalized?: Array<{ from: string; to: string }>;
    converted?: Array<{ from: string; to: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: Array<{ title: string; missing?: boolean; invalid?: boolean }>;
}

interface StubOptions {
    pages: PageEntry[];
    info?: InfoResponse | ((titles: string[]) => InfoResponse);
}

const configureStub = ({ pages, info }: StubOptions) => {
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
                        pages: requested.flatMap(rawTitle => {
                            const key = rawTitle.replaceAll('_', ' ');
                            const page = byTitle.get(rawTitle) ?? byTitle.get(key);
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

        if (params.prop === 'info') {
            const requested = (params.titles ?? '').split('|').filter(Boolean);
            const resolved = typeof info === 'function' ? info(requested) : (info ?? { pages: [] });
            return Promise.resolve({ data: { query: resolved } });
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

it('分类为空时直接结束且不发起正文与存在性查询', async () => {
    const stub = configureStub({ pages: [] });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledTimes(1);
    expect(stub.post).toHaveBeenCalledWith({
        action: 'query',
        list: 'categorymembers',
        cmtitle: CATEGORY,
        cmprop: 'title',
        cmnamespace: '*',
        cmtype: 'page',
        cmcontinue: undefined,
        cmlimit: 'max',
    });
    expect(stub.postWithToken).not.toHaveBeenCalled();
});

it('正文没有内部链接助手模板时执行零编辑', async () => {
    const stub = configureStub({
        pages: [{ title: 'Page A', content: '正文没有模板，仅有 [[目标]] 链接。', revid: 31 }],
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![0]).toBe('csrf');
    expect(first![1].title).toBe('Page A');
    expect(first![1].appendtext).toBe('');
    expect(first![1].text).toBeUndefined();
    expect(first![1].baserevid).toBe(31);
    expect(first![1].nocreate).toBe(true);
    expect(first![1].summary).toBe(SUMMARY_NULL_EDIT);
    expect(first![2]).toEqual({ retry: 10, noCache: true });
    expect(runtime.logger.info).toHaveBeenCalledWith(
        'Null-edited page (no replaceable blue-link template): Page A.',
    );
});

it('仅替换目标已存在的蓝链模板，保留红链模板，支持带空格模板名、d/3 参数与相同显示文本简写', async () => {
    const stub = configureStub({
        pages: [
            {
                title: 'Page B',
                content: [
                    '{{Internal link helper/en|存在条目|Existing}}',
                    '{{Ilh|存在条目|Foo|显示文本}}',
                    '{{link-en|存在条目|Foo|d=命名显示}}',
                    '{{le|存在条目|Foo|d=存在条目}}',
                    '{{link-ja|红链条目|Redlink|红链显示}}',
                ].join(' '),
                revid: 32,
            },
        ],
        info: {
            pages: [{ title: '存在条目' }, { title: '红链条目', missing: true }],
        },
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledWith({
        action: 'query',
        prop: 'info',
        titles: '存在条目|红链条目',
        converttitles: true,
        redirects: true,
    });
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![1].title).toBe('Page B');
    expect(first![1].text).toBe(
        [
            '[[存在条目]]',
            '[[存在条目|显示文本]]',
            '[[存在条目|命名显示]]',
            '[[存在条目]]',
            '{{link-ja|红链条目|Redlink|红链显示}}',
        ].join(' '),
    );
    expect(first![1].appendtext).toBeUndefined();
    expect(first![1].baserevid).toBe(32);
    expect(first![1].nocreate).toBe(true);
    expect(first![1].summary).toBe(SUMMARY_REPLACE);
    expect(runtime.logger.success).toHaveBeenCalledWith(
        'Replaced 4 internal link helper templates on Page B.',
    );
});

it('支持简繁转换与重定向解析，同时排除断链重定向', async () => {
    const stub = configureStub({
        pages: [
            {
                title: 'Page Conv',
                content: '{{le|简体目标|A}} {{le|重定向源|B}} {{le|断链重定向|C}}',
                revid: 34,
            },
        ],
        info: {
            converted: [{ from: '简体目标', to: '繁體目標' }],
            redirects: [
                { from: '重定向源', to: '最终目标' },
                { from: '断链重定向', to: '不存在的目标' },
            ],
            pages: [
                { title: '繁體目標' },
                { title: '最终目标' },
                { title: '不存在的目标', missing: true },
            ],
        },
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![1].text).toBe('[[简体目标]] [[重定向源]] {{le|断链重定向|C}}');
});

it('处理 #章节 锚点、Category/File 前导冒号，并安全跳过空目标或含模板的目标', async () => {
    const stub = configureStub({
        pages: [
            {
                title: 'Page Edge',
                content: [
                    '{{le|目标页#历史|A}}',
                    '{{le|Category:示例分类|B}}',
                    '{{le|File:Example.png|C|图片}}',
                    '{{le|:Category:已有冒号|D}}',
                    '{{le||空目标}}',
                    '{{le|#纯锚点|E}}',
                    '{{le|{{PAGENAME}}|F}}',
                ].join(' '),
                revid: 35,
            },
        ],
        info: {
            pages: [
                { title: '目标页' },
                { title: 'Category:示例分类' },
                { title: 'File:Example.png' },
                { title: 'Category:已有冒号' },
            ],
        },
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.post).toHaveBeenCalledWith({
        action: 'query',
        prop: 'info',
        titles: '目标页|Category:示例分类|File:Example.png|Category:已有冒号',
        converttitles: true,
        redirects: true,
    });
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![1].text).toBe(
        [
            '[[目标页#历史]]',
            '[[:Category:示例分类]]',
            '[[:File:Example.png|图片]]',
            '[[:Category:已有冒号]]',
            '{{le||空目标}}',
            '{{le|#纯锚点|E}}',
            '{{le|{{PAGENAME}}|F}}',
        ].join(' '),
    );
});

it('页面中所有内部链接助手模板均为红链时执行零编辑', async () => {
    const stub = configureStub({
        pages: [
            {
                title: 'Page RedOnly',
                content: '{{le|不存在A|A}} {{le|不存在B|B}}',
                revid: 36,
            },
        ],
        info: {
            pages: [
                { title: '不存在A', missing: true },
                { title: '不存在B', missing: true },
            ],
        },
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![1].appendtext).toBe('');
    expect(first![1].text).toBeUndefined();
    expect(first![1].summary).toBe(SUMMARY_NULL_EDIT);
});

it('模板位于 nowiki 内时解析器不可见，只执行零编辑而不改写正文', async () => {
    const stub = configureStub({
        pages: [{ title: 'Page C', content: '<nowiki>{{Ilh|目标}}</nowiki>', revid: 33 }],
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(stub.postWithToken).toHaveBeenCalledTimes(1);
    const [first] = stub.postWithToken.mock.calls;
    expect(first![1].title).toBe('Page C');
    expect(first![1].appendtext).toBe('');
    expect(first![1].text).toBeUndefined();
    expect(first![1].baserevid).toBe(33);
    expect(first![1].summary).toBe(SUMMARY_NULL_EDIT);
});

it('遇到受保护页面时跳过不中断，遇到编辑冲突时重新拉取并重试一次', async () => {
    const stub = runtime.stubs.qw;
    let revQueries = 0;

    stub.post.mockImplementation((params: PostParams) => {
        if (params.list === 'categorymembers') {
            return Promise.resolve({
                data: {
                    query: {
                        categorymembers: [
                            { ns: 0, title: 'Protected Page' },
                            { ns: 0, title: 'Conflict Page' },
                        ],
                    },
                },
            });
        }
        if (params.prop === 'revisions') {
            revQueries++;
            if (revQueries === 1) {
                return Promise.resolve({
                    data: {
                        query: {
                            pages: [
                                {
                                    title: 'Protected Page',
                                    revisions: [{ content: '{{le|存在|A}}', revid: 40 }],
                                },
                                {
                                    title: 'Conflict Page',
                                    revisions: [{ content: '{{le|存在|A}}', revid: 41 }],
                                },
                            ],
                        },
                    },
                });
            }
            return Promise.resolve({
                data: {
                    query: {
                        pages: [
                            {
                                title: 'Conflict Page',
                                revisions: [{ content: '新内容 {{le|存在|A}}', revid: 42 }],
                            },
                        ],
                    },
                },
            });
        }
        if (params.prop === 'info') {
            return Promise.resolve({
                data: { query: { pages: [{ title: '存在' }] } },
            });
        }
        return Promise.reject(new Error(`Unexpected request: ${JSON.stringify(params)}`));
    });

    let conflictAttempt = 0;
    stub.postWithToken.mockImplementation((_token, params: { title?: string }) => {
        if (params.title === 'Protected Page') {
            return Promise.reject(
                new MediaWikiApiError([{ code: 'protectedpage', text: 'Protected' }]),
            );
        }
        if (params.title === 'Conflict Page') {
            conflictAttempt++;
            if (conflictAttempt === 1) {
                return Promise.reject(
                    new MediaWikiApiError([{ code: 'editconflict', text: 'Conflict' }]),
                );
            }
            return Promise.resolve({ data: { edit: { result: 'Success' } } });
        }
        return Promise.reject(new Error(`Unexpected edit: ${params.title}`));
    });

    await import('@/bot/qw/internal-link-exist');
    const result = await runtime.drain();

    expect(result.errors).toEqual([]);
    expect(runtime.logger.warn).toHaveBeenCalledWith(
        'Skipped protected page: Protected Page (protectedpage).',
    );
    expect(stub.postWithToken).toHaveBeenCalledTimes(3);
    const lastCall = stub.postWithToken.mock.calls[2];
    expect(lastCall![1].title).toBe('Conflict Page');
    expect(lastCall![1].text).toBe('新内容 [[存在]]');
    expect(lastCall![1].baserevid).toBe(42);
});
