/** 页面内容与版本号 */
interface PageContent {
    content: string;
    revid: number;
}

/** 页面存在性检查选项 */
interface CheckExistOptions {
    /** 是否跟随繁简转换，默认为 false */
    convertTitles?: boolean;
    /** 是否跟随重定向，默认为 false */
    redirects?: boolean;
    /** 分组查询页面个数，默认为 500 */
    size?: number;
    /** 并发数量，默认为 5 */
    limit?: number;
    /** 限速时间窗口（毫秒），默认为 3000 */
    timeout?: number;
}

export type { CheckExistOptions, PageContent };
