import { Converter } from 'opencc-js';

interface Converters {
    fromTW: ReturnType<typeof Converter>;
    fromHK: ReturnType<typeof Converter>;
    toTW: ReturnType<typeof Converter>;
    toHK: ReturnType<typeof Converter>;
}

let converters: Converters | undefined;

const getConverters = (): Converters => {
    converters ??= {
        fromTW: Converter({ from: 'tw', to: 'cn' }),
        fromHK: Converter({ from: 'hk', to: 'cn' }),
        toTW: Converter({ from: 'cn', to: 'tw' }),
        toHK: Converter({ from: 'cn', to: 'hk' }),
    };
    return converters;
};

/**
 * 将输入文字转换为简体中文（zh-cn）
 *
 * @param input - 待转换的文本
 * @returns 简体中文文本
 */
const toSimplified = (input: string): string => {
    const { fromTW, fromHK } = getConverters();
    return fromHK(fromTW(input));
};

/**
 * 将输入文字（简体或繁体）转换为 CN / TW / HK 三种变体，以数组形式返回
 *
 * @param input - 待转换的文本
 * @returns [zh-cn, zh-tw, zh-hk]
 */
const variantConverter = (input: string): string[] => {
    const { toTW, toHK } = getConverters();
    const simplified = toSimplified(input);

    return [...new Set([simplified, toTW(simplified), toHK(simplified), input])];
};

export { toSimplified, variantConverter };
