import { createApi } from '#api';
import { loadEnvironment } from '#infra';
import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

loadEnvironment();
const api = createApi('vjp');

(async () => {
    await run(
        { api, site: 'vjp' },
        async () => {
            await new InvisibleCharacter(api).main(
                'invisibleCharacterVJP',
                'User:SaoMikoto/Bot/config/invisibleCharacter.json',
            );
        },
        true,
    );
})();
