import { dayjs, type Dayjs } from '@/infra';

const timestampRegex =
    /[1-9]\d{3}年(?:0?[1-9]|1[012])月(?:0?[1-9]|[12]\d|3[01])日 *(?:[(（](?:[金木水火土日月]|(?:星期)?[一二三四五六日])[)）])? *(?:[01]\d|2[0-3]):(?:[0-5]\d)(?::([0-5]\d))? *[(（]([CJ]ST|UTC(?:[+-](?:[1-9]|1[012]))?)[)）]/gmu;

const getLatestTimestamp = (content: string): Dayjs | undefined => {
    let latest: number | undefined;
    for (const [signature, seconds, zone] of content.matchAll(timestampRegex)) {
        // 中文站签名中的 CST 表示北京时间。
        const offset = zone === 'CST' ? 8 : zone === 'JST' ? 9 : Number(zone?.slice(3));
        const timestamp = dayjs
            .utc(signature, 'YYYY年M月D日 HH:mm')
            .second(Number(seconds ?? 0))
            .subtract(offset, 'hour')
            .valueOf();
        if (Number.isFinite(timestamp) && (latest === undefined || timestamp > latest)) {
            latest = timestamp;
        }
    }
    return latest === undefined ? undefined : dayjs.utc(latest);
};

export { getLatestTimestamp };
