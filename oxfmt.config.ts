import { oxfmtConfig } from '@saoutax/config/oxfmt';
import { defineConfig } from 'oxfmt';

export default defineConfig({
    ...oxfmtConfig,
    ignorePatterns: [
        ...(oxfmtConfig.ignorePatterns ?? []),
        'node_modules/',
        'pnpm-lock.yaml',
        'tsconfig.json',
        '.vscode/settings.json',
        'data/',
        'src/config/templates/',
    ],
});
