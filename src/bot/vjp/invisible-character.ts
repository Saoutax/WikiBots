import { run } from '#runner';
import { InvisibleCharacter } from '#tasks';

await run(
    'vjp',
    async ({ api }) => {
        await new InvisibleCharacter(api).main(
            'invisibleCharacterVJP',
            'User:SaoMikoto/Bot/config/invisibleCharacter.json',
        );
    },
    { notify: true },
);
