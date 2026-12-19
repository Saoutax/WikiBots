import type { ApiQueryResponseWithResult } from 'types-mediawiki-response';
import type { MediaWikiApi, MwApiParams } from 'wiki-saikou';
import { isDryRun, printDryRunDiff, printDryRunHeader, recordDryRunAction } from '@/infra';

const WRITE_ACTIONS = new Set([
    'edit',
    'delete',
    'protect',
    'move',
    'undelete',
    'rollback',
    'block',
    'unblock',
    'upload',
    'purge',
    'options',
]);

const toText = (value: unknown): string | undefined => {
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return undefined;
};

const getTargetLabel = (params: MwApiParams): string => {
    if (typeof params.title === 'string' && params.title !== '') {
        return params.title;
    }
    const pageid = toText(params.pageid);
    if (pageid !== undefined && pageid !== '') {
        return `pageid=${pageid}`;
    }
    if (Array.isArray(params.titles) && params.titles.length > 0) {
        return params.titles.join(', ');
    }
    return '(unknown target)';
};

const sanitizeMeta = (params: MwApiParams): Record<string, unknown> => {
    const meta: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
        if (key === 'action' || key === 'title' || key === 'pageid' || key === 'token') {
            continue;
        }
        if (value !== undefined && value !== '') {
            meta[key] = value;
        }
    }
    return meta;
};

const parseProtections = (raw: unknown): Array<Record<string, string>> => {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return [];
    }
    return raw
        .split('|')
        .map(entry => entry.trim())
        .filter(Boolean)
        .map(entry => {
            const [type, level = ''] = entry.split('=');
            return type ? { [type]: level } : {};
        })
        .filter(entry => Object.keys(entry).length > 0);
};

const fetchCurrentContent = async (api: MediaWikiApi, params: MwApiParams): Promise<string> => {
    const hasTitle = typeof params.title === 'string' && params.title !== '';
    const pageid = toText(params.pageid);
    const hasPageId = pageid !== undefined && pageid !== '';
    if (!hasTitle && !hasPageId) {
        return '';
    }

    const query: MwApiParams = {
        action: 'query',
        prop: 'revisions',
        rvprop: 'content|ids',
        ...(hasTitle ? { titles: params.title } : { pageids: params.pageid }),
    };

    const response = await api.post<ApiQueryResponseWithResult>(query);
    const page = response.data.query?.pages?.[0];
    if (!page || Object.hasOwn(page, 'missing')) {
        return '';
    }
    return page.revisions?.[0]?.content ?? '';
};

const buildAfterContent = (before: string, params: MwApiParams): string | undefined => {
    const text = toText(params.text);
    const appendText = toText(params.appendtext);

    if (params.section === 'new') {
        const heading =
            typeof params.sectiontitle === 'string' && params.sectiontitle !== ''
                ? `== ${params.sectiontitle} ==\n`
                : '';
        const body = text ?? appendText ?? '';
        const separator = before.length === 0 || before.endsWith('\n\n') ? '' : '\n\n';
        return `${before}${separator}${heading}${body}`;
    }

    if (text !== undefined) {
        return text;
    }

    if (appendText !== undefined) {
        return `${before}${appendText}`;
    }

    return undefined;
};

const buildMockResponse = (
    action: string,
    params: MwApiParams,
    label: string,
): { response: { ok: true }; data: Record<string, unknown> } => {
    const title = typeof params.title === 'string' ? params.title : undefined;
    const pageid = params.pageid;

    if (action === 'edit') {
        return {
            response: { ok: true },
            data: {
                edit: {
                    result: 'Success',
                    ...(title !== undefined ? { title } : {}),
                    ...(pageid !== undefined ? { pageid } : {}),
                },
            },
        };
    }

    if (action === 'delete') {
        return {
            response: { ok: true },
            data: {
                delete: {
                    title: title ?? label,
                    ...(typeof params.reason === 'string' ? { reason: params.reason } : {}),
                },
            },
        };
    }

    if (action === 'protect') {
        return {
            response: { ok: true },
            data: {
                protect: {
                    title: title ?? label,
                    protections: parseProtections(params.protections),
                    ...(typeof params.reason === 'string' ? { reason: params.reason } : {}),
                },
            },
        };
    }

    return {
        response: { ok: true },
        data: {
            [action]: {
                result: 'Success',
                ...(title !== undefined ? { title } : {}),
            },
        },
    };
};

const normalizeParams = (raw: FormData | MwApiParams | URLSearchParams): MwApiParams => {
    if (raw instanceof FormData || raw instanceof URLSearchParams) {
        const result: MwApiParams = {};
        raw.forEach((value, key) => {
            if (typeof value === 'string') {
                result[key] = value;
            }
        });
        return result;
    }
    return raw;
};

/**
 * 为 MediaWikiApi 实例包装 `postWithToken`，在 dry-run 模式下拦截写操作并输出 diff/摘要。
 *
 * @param api - MediaWikiApi 实例
 * @returns 原实例（原地包装 `postWithToken`）
 */
const installDryRunInterceptor = (api: MediaWikiApi): MediaWikiApi => {
    const originalPostWithToken = api.postWithToken.bind(api);

    const intercepted: MediaWikiApi['postWithToken'] = async (tokenType, rawParams, options) => {
        if (!isDryRun()) {
            return originalPostWithToken(tokenType, rawParams, options);
        }

        const params = normalizeParams(rawParams);
        const action = typeof params.action === 'string' ? params.action.toLowerCase() : 'query';
        if (!WRITE_ACTIONS.has(action)) {
            return originalPostWithToken(tokenType, rawParams, options);
        }

        const label = getTargetLabel(params);
        if (action === 'edit') {
            const meta: Record<string, unknown> = {
                summary: params.summary,
                tags: params.tags,
                section: params.section,
                sectiontitle: params.sectiontitle,
                nocreate: params.nocreate,
                createonly: params.createonly,
                baserevid: params.baserevid,
            };
            const before = await fetchCurrentContent(api, params);
            const after = buildAfterContent(before, params);
            if (after !== undefined) {
                printDryRunDiff(label, before, after, meta);
            } else {
                printDryRunHeader(label, action, sanitizeMeta(params));
            }
            recordDryRunAction('edit');
            return buildMockResponse(action, params, label) as never;
        }

        printDryRunHeader(label, action, sanitizeMeta(params));
        recordDryRunAction(action);
        return buildMockResponse(action, params, label) as never;
    };

    api.postWithToken = intercepted;
    return api;
};

export { installDryRunInterceptor };
