import { dayjs } from '@/infra';

const CHINESE_DATE_RE = /(?<!\d)(\d{4})年(\d{1,2})月(\d{1,2})日/gu;

/**
 * 从文本中提取中文日期
 *
 * @param text - 含「YYYY年M月D日」的文本
 * @returns 形如「2026-09-20」的日期
 */
const extractChineseDate = (text: string): string | undefined => {
    for (const [, year, month, day] of text.matchAll(CHINESE_DATE_RE)) {
        const parsed = dayjs(
            `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`,
            'YYYY-MM-DD',
            true,
        );
        if (parsed.isValid()) {
            return parsed.format('YYYY-MM-DD');
        }
    }

    return undefined;
};

export { extractChineseDate };
