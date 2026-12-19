import { describe, expect, it, vi } from 'vitest';
import { MediaWikiApiError } from 'wiki-saikou';
import { logger } from '@/infra/logger';
import { EditOps } from '@/lib/edit';
import { createApiStub } from '../helpers/api';

const bodyOf = (postWithToken: ReturnType<typeof createApiStub>['postWithToken']) =>
    postWithToken.mock.calls[0]![1] as Record<string, unknown>;

describe('EditOps', () => {
    it('默认下发 bot、watchlist 与 minor 参数并返回编辑响应', async () => {
        const { api, postWithToken } = createApiStub();
        const response = { data: { edit: { result: 'Success', newrevid: 123 } } };
        postWithToken.mockResolvedValue(response);

        const { edit } = new EditOps(api);
        const result = await edit({ title: 'Foo', summary: '摘要', text: '新内容' });

        expect(result).toBe(response);
        expect(bodyOf(postWithToken)).not.toHaveProperty('createonly');
        expect(postWithToken).toHaveBeenCalledWith(
            'csrf',
            expect.objectContaining({
                action: 'edit',
                title: 'Foo',
                summary: '摘要',
                text: '新内容',
                bot: true,
                watchlist: 'nochange',
                minor: true,
            }),
            { retry: 10, noCache: true },
        );
    });

    it('仅在请求新建页面时下发 createonly', async () => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });
        const { edit } = new EditOps(api);
        await edit({ title: 'Foo', summary: '摘要', text: '新内容', createonly: true });
        expect(bodyOf(postWithToken).createonly).toBe(true);
    });

    it('notminor 为 true 时不下发 minor', async () => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

        const { edit } = new EditOps(api);
        await edit({ title: 'Foo', summary: '摘要', text: '新内容', notminor: true });

        const body = bodyOf(postWithToken);
        expect(body).toEqual(expect.objectContaining({ notminor: true }));
        expect(Object.hasOwn(body, 'minor')).toBe(false);
    });

    it('显式 minor: false 时透传 false 且不下发 notminor', async () => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

        const { edit } = new EditOps(api);
        await edit({ title: 'Foo', summary: '摘要', text: '新内容', minor: false });

        const body = bodyOf(postWithToken);
        expect(body.minor).toBe(false);
        expect(Object.hasOwn(body, 'notminor')).toBe(false);
    });

    it('pageid 透传给接口', async () => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

        const { edit } = new EditOps(api);
        await edit({ pageid: 12345, summary: '摘要', text: '新内容' });

        const body = bodyOf(postWithToken);
        expect(body.pageid).toBe(12345);
        expect(body.title).toBeUndefined();
    });

    it('appendtext、section 等可选参数原样透传', async () => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data: { edit: { result: 'Success' } } });

        const { edit } = new EditOps(api);
        await edit({
            title: 'Foo',
            summary: '摘要',
            appendtext: '追加内容',
            section: 'new',
            sectiontitle: '新章节',
            watchlist: 'watch',
            nocreate: true,
            baserevid: 99,
        });

        expect(bodyOf(postWithToken)).toEqual(
            expect.objectContaining({
                appendtext: '追加内容',
                section: 'new',
                sectiontitle: '新章节',
                watchlist: 'watch',
                nocreate: true,
                baserevid: 99,
            }),
        );
    });

    it('接受没有新版本号的显式 nochange 响应', async () => {
        const { api, postWithToken } = createApiStub();
        const response = { data: { edit: { result: 'Success', nochange: true } } };
        postWithToken.mockResolvedValue(response);
        await expect(new EditOps(api).edit({ title: 'Foo', summary: '摘要' })).resolves.toBe(
            response,
        );
    });

    it.each([
        { error: { code: 'editconflict', info: '<sensitive text>' } },
        {
            errors: [{ code: 'editconflict', text: '<sensitive text>' }],
            edit: { result: 'Success' },
        },
        { edit: { result: 'Failure', code: 'editconflict', info: '<sensitive text>' } },
    ])('保留 editconflict 语义且不记录接口返回的文本', async data => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue({ data });
        using log = vi.spyOn(logger, 'error').mockImplementation(() => {});
        const rejection = await new EditOps(api)
            .edit({ pageid: 17, summary: '摘要' })
            .catch((error: unknown) => error);

        expect(MediaWikiApiError.is(rejection)).toBe(true);
        expect(rejection).toMatchObject({ code: 'editconflict', cause: undefined });
        expect(JSON.stringify(rejection)).not.toContain('<sensitive text>');
        expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"pageid=17"'));
        expect(log.mock.calls[0]?.[0]).toContain('(editconflict)');
        expect(log.mock.calls[0]?.[0]).not.toContain('<sensitive text>');
    });

    it.each([
        undefined,
        {},
        { data: [] },
        { response: { ok: false }, data: { edit: { result: 'Success' } } },
        { data: {} },
        { data: { edit: { result: true } } },
        { data: { edit: { result: 'Failure', code: 'unsafe\nvalue' } } },
        { data: { edit: { result: 'Success' }, error: null } },
    ])('拒绝无效或不成功的响应：%j', async response => {
        const { api, postWithToken } = createApiStub();
        postWithToken.mockResolvedValue(response);
        using log = vi.spyOn(logger, 'error').mockImplementation(() => {});
        await expect(new EditOps(api).edit({ title: 'Foo', summary: '摘要' })).rejects.toThrow(
            'MediaWiki edit failed',
        );
        expect(log.mock.calls[0]?.[0]).not.toContain('unsafe');
        expect(log).toHaveBeenCalledTimes(1);
    });

    it('仅记录安全的传输错误诊断', async () => {
        const { api, postWithToken } = createApiStub();
        Object.defineProperty(api, 'config', {
            value: { baseURL: 'https://user:secret@example.org/w/api.php?token=secret' },
        });
        postWithToken.mockRejectedValue(new Error('secret request payload'));
        using log = vi.spyOn(logger, 'error').mockImplementation(() => {});
        const message =
            'MediaWiki edit failed on example.org for "Foo": request failed before a successful edit was confirmed';

        await expect(
            new EditOps(api).edit({ title: 'Foo', summary: '摘要', text: 'secret wikitext' }),
        ).rejects.toThrow(message);
        expect(log).toHaveBeenCalledExactlyOnceWith(message);
    });

    it('兼容 SDK 已经抛出的 MediaWikiApiError', async () => {
        const { api, postWithToken } = createApiStub();
        const error = new MediaWikiApiError([{ code: 'editconflict', text: '<sensitive text>' }]);
        postWithToken.mockRejectedValue(error);
        using log = vi.spyOn(logger, 'error').mockImplementation(() => {});

        await expect(
            new EditOps(api).edit({ title: 'Foo', summary: '摘要' }),
        ).rejects.toMatchObject({
            name: 'MediaWikiApiError',
            code: 'editconflict',
            message: 'MediaWiki edit failed for "Foo": API rejected the edit',
        });
        expect(log).toHaveBeenCalledExactlyOnceWith(
            'MediaWiki edit failed for "Foo": API rejected the edit (editconflict)',
        );
    });
});
