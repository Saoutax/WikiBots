import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

await run('uew', async ({ api }) => {
    await new InvisibleCharacter(api).main('invisibleCharacterUEW');
});
