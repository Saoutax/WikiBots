import { describe, expect, it, vi } from 'vitest';
import { collectRecentChanges } from '@/lib/recent-changes';
import { type ApiStub, createApiStub } from '../helpers/api';

interface Change {
    title: string;
}

const paramsAt = (stub: ApiStub, index: number): Record<string, unknown> =>
    stub.post.mock.calls[index]?.[0] as Record<string, unknown>;

describe('collectRecentChanges', () => {
    it('按 rccontinue 分页收集，直到响应不再返回 continue', async () => {
        const stub = createApiStub();
        stub.post
            .mockResolvedValueOnce({
                data: {
                    query: { recentchanges: [{ title: 'A' }] },
                    continue: { rccontinue: '20260101000000|42' },
                },
            })
            .mockResolvedValueOnce({ data: { query: { recentchanges: [{ title: 'B' }] } } });
        const batches: Change[][] = [];
        const collect = (list: Change[]) => {
            batches.push(list);
        };

        await collectRecentChanges<Change>(stub.api, { rcnamespace: '0' }, collect);

        expect(batches).toEqual([[{ title: 'A' }], [{ title: 'B' }]]);
        expect(stub.post).toHaveBeenCalledTimes(2);
        expect(paramsAt(stub, 0).rccontinue).toBeUndefined();
        expect(paramsAt(stub, 1).rccontinue).toBe('20260101000000|42');
    });

    it('空页带游标时继续请求，不提交空批次', async () => {
        const stub = createApiStub();
        stub.post
            .mockResolvedValueOnce({
                data: { query: { recentchanges: [] }, continue: { rccontinue: 'next' } },
            })
            .mockResolvedValueOnce({ data: { query: { recentchanges: [{ title: 'B' }] } } });
        const collect = vi.fn<(list: Change[]) => void>();
        await collectRecentChanges<Change>(stub.api, {}, collect);
        expect(paramsAt(stub, 1).rccontinue).toBe('next');
        expect(collect).toHaveBeenCalledExactlyOnceWith([{ title: 'B' }]);
    });

    it('缺失查询结果时不能视为已完成', async () => {
        const stub = createApiStub();
        stub.post.mockResolvedValue({ data: {} });
        await expect(collectRecentChanges(stub.api, {}, vi.fn())).rejects.toThrow(
            'Invalid recentchanges',
        );
    });

    it('首页为空列表时提前终止且不调用 collect', async () => {
        const stub = createApiStub();
        stub.post.mockResolvedValue({ data: { query: { recentchanges: [] } } });
        const collect = vi.fn<(list: Change[]) => void>();

        await collectRecentChanges<Change>(stub.api, {}, collect);

        expect(collect).not.toHaveBeenCalled();
        expect(stub.post).toHaveBeenCalledTimes(1);
    });

    it('响应没有 continue 时只请求一次', async () => {
        const stub = createApiStub();
        stub.post.mockResolvedValue({ data: { query: { recentchanges: [{ title: 'A' }] } } });
        const collect = vi.fn<(list: Change[]) => void>();

        await collectRecentChanges<Change>(stub.api, {}, collect);

        expect(collect).toHaveBeenCalledTimes(1);
        expect(collect).toHaveBeenCalledWith([{ title: 'A' }]);
        expect(stub.post).toHaveBeenCalledTimes(1);
    });

    it('透传参数并把 list 固定为 recentchanges', async () => {
        const stub = createApiStub();
        stub.post.mockResolvedValue({ data: { query: { recentchanges: [] } } });

        await collectRecentChanges<Change>(
            stub.api,
            { rcnamespace: '0|1', rcprop: 'title|ids', rclimit: 'max' },
            vi.fn(),
        );

        expect(stub.post).toHaveBeenCalledWith({
            list: 'recentchanges',
            rcnamespace: '0|1',
            rcprop: 'title|ids',
            rclimit: 'max',
            rccontinue: undefined,
        });
    });
});
