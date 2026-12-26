import { createApi } from '#api';
import { loadEnvironment } from '#infra';
import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

loadEnvironment();
const api = createApi('uew');

(async () => {
    await run({ api, site: 'uew' }, async () => {
        await new InvisibleCharacter(api).main('invisibleCharacterUEW');
    });
})();
