import { dayjs, type Dayjs } from '@/infra';

const timestampRegex =
    /[1-9]\d{3}年(?:0?[1-9]|1[012])月(?:0?[1-9]|[12]\d|3[01])日 *(?:[(（](?:[金木水火土日月]|(?:星期)?[一二三四五六日])[)）])? *(?:[01]\d|2[0-3]):(?:[0-5]\d)(?::([0-5]\d))? *[(（]([CJ]ST|UTC(?:([+-])(0?\d|1[0-4])(?::?([0-5]\d))?)?)[)）]/gmu;

interface Signature {
    timestamp: Dayjs;
    localDate: string;
}

// 按绝对时间比较，同时保留签名原本的日期，供条目历史记录使用。
const getLatestSignature = (content: string): Signature | undefined => {
    let latest: Signature | undefined;
    for (const [signature, seconds, zone, sign, hours = '0', minutes = '0'] of content.matchAll(
        timestampRegex,
    )) {
        const magnitude = Number(hours) * 60 + Number(minutes);
        if (magnitude > 14 * 60) {
            continue;
        }
        // 中文站签名中的 CST 表示北京时间。
        const offset =
            zone === 'CST' ? 480 : zone === 'JST' ? 540 : sign === '-' ? -magnitude : magnitude;
        const local = dayjs.utc(signature, 'YYYY年M月D日 HH:mm').second(Number(seconds ?? 0));
        const timestamp = local.subtract(offset, 'minute');
        if (timestamp.isValid() && (!latest || timestamp.isAfter(latest.timestamp))) {
            latest = { timestamp, localDate: local.format('YYYY-MM-DD') };
        }
    }
    return latest;
};

const getLatestTimestamp = (content: string): Dayjs | undefined =>
    getLatestSignature(content)?.timestamp;

export { getLatestSignature, getLatestTimestamp };
