import { beforeEach, expect, it, vi } from 'vitest';
import { runtime } from '../../../helpers/bot';

beforeEach(() => {
    vi.resetModules();
    runtime.reset();
});

it('基于 AST 修复导航模板排版，不误改 nowiki 和注释内的文本', async () => {
    const { post, postWithToken } = runtime.stubs.zh;
    post.mockResolvedValueOnce({
        data: { query: { embeddedin: [{ title: 'Template:Foo' }] } },
    })
        .mockResolvedValueOnce({
            data: { query: { pages: [{ title: 'Module:Nav', linkshere: [] }] } },
        })
        .mockResolvedValueOnce({
            data: {
                query: {
                    pages: [
                        {
                            title: 'Template:Foo',
                            revisions: [
                                {
                                    revid: 10,
                                    content:
                                        '<noinclude>{{doc}}</noinclude>\n{{Navbox|list1=[[A]]•[[B]] <nowiki>[[C]]•[[D]]</nowiki><!-- [[E]]•[[F]] -->}}',
                                },
                            ],
                        },
                    ],
                },
            },
        });
    postWithToken.mockResolvedValueOnce({ data: { edit: { result: 'Success' } } });

    await import('@/bot/mgp/correct-nav-format');
    expect((await runtime.drain()).errors).toEqual([]);

    expect(postWithToken.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({
            title: 'Template:Foo',
            baserevid: 10,
            text: '<noinclude>{{doc}}</noinclude>{{Navbox|list1=[[A]] • [[B]] <nowiki>[[C]]•[[D]]</nowiki><!-- [[E]]•[[F]] -->}}',
        }),
    );
});
