import { isPlainObject } from 'es-toolkit';
import type { ApiEditResponse } from 'types-mediawiki-response';
import { type FexiosFinalContext, MediaWikiApiError, type MwApiParams } from 'wiki-saikou';
import { z } from 'zod';
import { logger } from '@/infra';
import { BaseApi } from './base';

/** 编辑目标：标题与页面 ID 二选一 */
type PageRef =
    | { title: string; pageid?: number | string }
    | { pageid: number | string; title?: string };

interface EditTarget {
    summary: string;
    /** 新内容 */
    text?: string | number;
    /** 追加内容 */
    appendtext?: string;
    /** 章节编号，'new' 表示新章节 */
    section?: string;
    /** 新章节标题，配合 section: 'new' 使用 */
    sectiontitle?: string;
    /** 是否标记为小编辑，默认为 true */
    minor?: boolean;
    /** 显式标记为非小编辑，设置后不再下发 minor */
    notminor?: boolean;
    /** 机器人编辑标记，默认为 true */
    bot?: boolean;
    /** 编辑标签，站点未配置对应标签时不应下发 */
    tags?: string;
    /** 监视列表设置，默认为 nochange */
    watchlist?: string;
    /** 页面不存在时不创建 */
    nocreate?: boolean;
    /** 仅允许创建新页面，避免覆盖并发创建的内容 */
    createonly?: boolean;
    /** 基线版本号，用于避免覆盖他人编辑 */
    baserevid?: number;
}

type EditParams = PageRef & EditTarget;

const safeCode = (value: unknown): string | undefined =>
    typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(value) ? value : undefined;

const apiErrorItemSchema = z.object({ code: z.unknown().optional() }).loose();

const editResponseDataSchema = z
    .object({
        edit: z
            .object({
                result: z.string(),
                code: z.unknown().optional(),
            })
            .loose(),
    })
    .loose();

const getHost = (url: string | URL | undefined): string | undefined => {
    try {
        return url === undefined ? undefined : new URL(url).hostname;
    } catch {
        return undefined;
    }
};

/**
 * 统一的页面编辑操作
 */
class EditOps extends BaseApi {
    /**
     * 编辑页面
     * @param params - 编辑参数
     * @returns 编辑响应
     */
    edit = async ({
        title,
        pageid,
        summary,
        text,
        appendtext,
        section,
        sectiontitle,
        minor,
        notminor,
        bot,
        tags,
        watchlist,
        nocreate,
        createonly,
        baserevid,
    }: EditParams): Promise<FexiosFinalContext<ApiEditResponse>> => {
        const body: MwApiParams = {
            action: 'edit',
            title,
            pageid,
            summary,
            text,
            appendtext,
            section,
            sectiontitle,
            bot: bot ?? true,
            watchlist: watchlist ?? 'nochange',
            tags,
            nocreate,
            ...(createonly ? { createonly } : {}),
            baserevid,
            ...(notminor ? { notminor: true } : { minor: minor ?? true }),
        };

        const fail = (reason: string, code?: string): never => {
            const host = getHost(this.api.config?.baseURL);
            const target = title ?? `pageid=${pageid}`;
            const label = JSON.stringify(
                target.slice(0, 300).replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, '�'),
            );
            const message = `MediaWiki edit failed${host ? ` on ${host}` : ''} for ${label}: ${reason}`;
            logger.error(code ? `${message} (${code})` : message);
            // 调用方可能会记录异常；只保留安全字段，不附带原响应或请求上下文。
            throw code ? new MediaWikiApiError([{ code, text: message }]) : new Error(message);
        };

        let response: FexiosFinalContext<ApiEditResponse>;
        try {
            response = await this.api.postWithToken<ApiEditResponse>('csrf', body, {
                retry: 10,
                noCache: true,
            });
        } catch (error) {
            if (MediaWikiApiError.is(error)) {
                return fail('API rejected the edit', safeCode(error.code));
            }
            return fail('request failed before a successful edit was confirmed');
        }

        if (response?.response && !response.response.ok) {
            return fail('HTTP request was unsuccessful');
        }
        const rawData: unknown = response?.data;
        if (!isPlainObject(rawData)) {
            return fail('invalid edit response');
        }
        const data = rawData;
        if (Object.hasOwn(data, 'error') || Object.hasOwn(data, 'errors')) {
            const errors: readonly unknown[] = Array.isArray(data.errors) ? data.errors : [];
            const code = [data.error, ...errors]
                .map(error => {
                    const parsed = apiErrorItemSchema.safeParse(error);
                    return parsed.success ? safeCode(parsed.data.code) : undefined;
                })
                .find(value => value !== undefined);
            return fail('API rejected the edit', code);
        }
        const parsedEdit = editResponseDataSchema.safeParse(data);
        if (!parsedEdit.success) {
            return fail('invalid edit response');
        }
        if (parsedEdit.data.edit.result !== 'Success') {
            return fail(
                'API returned an unsuccessful edit result',
                safeCode(parsedEdit.data.edit.code),
            );
        }
        return response;
    };
}

export { EditOps };
export type { EditParams, PageRef };
