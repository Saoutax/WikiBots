import { createTarget } from '#api';
import { loadEnvironment } from '#infra';
import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

export const main = async (): Promise<void> => {
    loadEnvironment();
    const loginTarget = createTarget('vjp');
    const { api } = loginTarget;

    await run(
        loginTarget,
        async () => {
            await new InvisibleCharacter(api).main(
                'invisibleCharacterVJP',
                'User:SaoMikoto/Bot/config/invisibleCharacter.json',
            );
        },
        true,
    );
};
if (import.meta.main) {
    await main();
}
