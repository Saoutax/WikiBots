import { createTarget } from '#api';
import { dayjs, loadEnvironment, logger, pluralize } from '#infra';
import { BotInstance } from '#lib';
import { run } from '#runner';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('uew');
    const { api } = loginTarget;

    const bot = new BotInstance(api);

    await run(loginTarget, async () => {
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
};
if (import.meta.main) {
    await main();
}
