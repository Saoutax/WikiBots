import { dayjs, logger, pluralize } from '#infra';
import { run } from '#runner';

await run('uew', async ({ bot }) => {
    const target = dayjs.tz('2027-02-06', 'Asia/Shanghai'),
        today = dayjs.tz().startOf('day'),
        diff = target.diff(today, 'day');

    await bot.edit({
        title: 'Template:上映倒计时',
        text: diff,
        summary: '更新倒计时',
        tags: 'Bot',
    });
    logger.success(`Updated Template:上映倒计时 to ${pluralize(diff, 'day')}.`);
});
