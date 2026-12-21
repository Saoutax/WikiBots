import type Parser from 'wikiparser-node';
import { normalizeTitleKey, toTemplateTitle } from './title';

const TEMPLATE_PREFIX = 'template:';

/**
 * 规范化模板名
 *
 * @param name - 模板名
 * @returns 去掉 Template: 前缀、下划线转空格后的名称
 */
const normalizeTemplateName = (name: string): string => {
    const lower = name.toLowerCase();
    return (lower.startsWith(TEMPLATE_PREFIX) ? lower.slice(TEMPLATE_PREFIX.length) : lower)
        .replaceAll('_', ' ')
        .replaceAll(/\s+/gu, ' ')
        .trim();
};

/**
 * 查找指定名称的模板
 *
 * @param root - 解析结果
 * @param names - 模板名
 * @returns 匹配的模板节点
 */
const findTemplates = (
    root: ReturnType<typeof Parser.parse>,
    ...names: string[]
): Parser.TranscludeToken[] => {
    const spec = new Set(names.map(normalizeTemplateName));
    return root
        .querySelectorAll<Parser.TranscludeToken>('template')
        .filter(({ name }) => spec.has(normalizeTemplateName(name)));
};

/**
 * 按完整页面标题查找模板，保留命名空间与首字母以外的大小写。
 *
 * @param root - 解析结果
 * @param names - 模板命名空间内的名称，包含冒号时仍按模板名处理
 * @returns 匹配的模板节点
 */
const findTemplatesByTitle = (
    root: ReturnType<typeof Parser.parse>,
    ...names: string[]
): Parser.TranscludeToken[] => {
    const titles = new Set(names.map(name => normalizeTitleKey(toTemplateTitle(name))));
    return root
        .querySelectorAll<Parser.TranscludeToken>('template')
        .filter(({ name }) => titles.has(normalizeTitleKey(name, 0)));
};

export { findTemplates, findTemplatesByTitle, normalizeTemplateName };
