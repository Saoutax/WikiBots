import { createTarget } from '#api';
import { loadEnvironment } from '#infra';
import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('uew');
    const { api } = loginTarget;

    await run(loginTarget, async () => {
        await new InvisibleCharacter(api).main('invisibleCharacterUEW');
    });
};
if (import.meta.main) {
    await main();
}
