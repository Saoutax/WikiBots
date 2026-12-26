import { beforeEach, expect, it } from 'vitest';
import { editedPage, runtime } from '../../../helpers/bot';

const { main } = await import('#bot/vjp/double-redirects');

const { post, postWithToken } = runtime.stubs.vjp;

beforeEach(() => {
    runtime.reset();
    postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });
});

const mockSources = (...contents: Array<string | undefined>) => {
    const results = contents.map((_, index) => ({ title: index === 0 ? 'A' : '后续重定向' }));
    const pages = results.map(({ title }, index) => ({
        title,
        revisions: [{ content: contents[index], revid: 42 + index }],
    }));
    post.mockResolvedValueOnce({
        data: { query: { querypage: { results } } },
    }).mockResolvedValueOnce({ data: { query: { pages } } });
};

const first = { from: 'A', to: 'B' };
const second = { from: 'B', to: 'C' };
const target = { title: 'C', pageid: 3, ns: 0 };

const runScript = async () => {
    await main();
    return runtime.result();
};

it.each([
    ['#REDIRECT [[B]]', 0, 'C', '', '#REDIRECT [[:C]]'],
    ['#重新導向: [[B]]\n<!--保留-->', 10, '模板:C', '节', '#重新導向: [[:模板:C#节]]\n<!--保留-->'],
    ['#重定向 [[B]]', 14, '分类:C:D', '节', '#重定向 [[:分类:C:D#节]]\n{{分类重定向|C:D}}'],
    [
        '#REDIRECT [[B]]',
        14,
        'Category:A=B',
        '',
        '#REDIRECT [[:Category:A=B]]\n{{分类重定向|1=A=B}}',
    ],
    [
        '#重定向 [[B]]\n<!--{{分类重定向|示例}}-->\n{{分类重定向|旧名|说明={{注释|保留}}}}',
        14,
        '分类:A=B',
        '',
        '#重定向 [[:分类:A=B]]\n<!--{{分类重定向|示例}}-->\n{{分类重定向|1=A=B|说明={{注释|保留}}}}',
    ],
] as const)('更新 %s 的重定向目标，保留其他内容', async (content, ns, to, tofragment, expected) => {
    mockSources(content);
    post.mockResolvedValueOnce({
        data: {
            query: {
                redirects: [first, { from: 'B', to, tofragment }],
                pages: [{ title: to, pageid: 3, ns }],
            },
        },
    });

    expect((await runScript()).errors).toEqual([]);
    expect(post).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ titles: 'A', redirects: true, prop: 'info' }),
    );
    expect(postWithToken).toHaveBeenCalledTimes(1);
    const body = postWithToken.mock.calls[0]?.[1];
    expect(body).toMatchObject({ title: 'A', nocreate: true, baserevid: 42, tags: 'Bot' });
    expect(editedPage(body)).toBe(expected);
});

it('首跳指定的章节优先于第二跳', async () => {
    mockSources('#REDIRECT [[B#第一节]]');
    post.mockResolvedValueOnce({
        data: {
            query: {
                redirects: [
                    { ...first, tofragment: '第一节' },
                    { ...second, tofragment: '第二节' },
                ],
                pages: [target],
            },
        },
    });
    expect((await runScript()).errors).toEqual([]);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ text: '#REDIRECT [[:C#第一节]]' });
});

it('不将无效的 #重新导向 识别为重定向', async () => {
    mockSources('#重新导向 [[B]]');
    expect((await runScript()).errors).toEqual([]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(postWithToken).not.toHaveBeenCalled();
});

it('源页已删除或改为正文时，跳过解析和写入', async () => {
    mockSources(undefined, '正文 [[B]]\n<!--#REDIRECT [[B]]-->');
    expect((await runScript()).errors).toEqual([]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(postWithToken).not.toHaveBeenCalled();
});

it.each([
    ['只有一跳', [first], { ...target, title: 'B' }],
    ['超过两跳', [first, second, { from: 'C', to: 'D' }], { ...target, title: 'D' }],
    ['跳回源页', [first, { ...second, to: 'A' }], { ...target, title: 'A' }],
    ['跨站跳转', [first, { ...second, tointerwiki: 'w' }], target],
    ['目标缺失', [first, second], { title: 'C', missing: true }],
    ['目标仍是重定向', [first, second], { ...target, redirect: true }],
    ['目标不一致', [first, second], { ...target, title: 'D' }],
    ['章节含有链接结束符', [first, { ...second, tofragment: '节]]{{其他}}' }], target],
] as const)('%s 时不编辑', async (_, redirects, page) => {
    mockSources('#REDIRECT [[B]]');
    post.mockResolvedValueOnce({ data: { query: { redirects, pages: [page] } } });
    expect((await runScript()).errors).toEqual([]);
    expect(postWithToken).not.toHaveBeenCalled();
});

it('修复失败后停止，后续重定向不写入', async () => {
    mockSources('#REDIRECT [[B]]', '#REDIRECT [[D]]');
    post.mockResolvedValueOnce({
        data: { query: { redirects: [first, second], pages: [target] } },
    });
    postWithToken.mockRejectedValueOnce(new Error('Edit failed'));

    expect((await runScript()).errors).toHaveLength(1);
    expect(post).toHaveBeenCalledTimes(3);
    expect(postWithToken).toHaveBeenCalledTimes(1);
    expect(postWithToken.mock.calls[0]?.[1]).toMatchObject({ title: 'A' });
    expect(runtime.logger.success).not.toHaveBeenCalled();
});
