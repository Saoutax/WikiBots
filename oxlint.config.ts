import { oxlintConfig } from '@saoutax/config/oxlint';
import { defineConfig } from 'oxlint';

const DAYJS_PATH_RULE = {
    name: 'dayjs',
    message: 'Import dayjs or Dayjs from @/infra instead.',
};

const INTERNAL_SUBPATHS_PATTERN = {
    group: ['@/api/*', '@/infra/*', '@/lib/*', '@/notify/*', '@/tasks/*', '@/wikitext/*'],
    message: 'Import from the module index (e.g. @/infra, @/lib) instead of internal subpaths.',
};

interface RestrictedImportsOptions {
    allowDayjs?: boolean;
    allowSubpaths?: boolean;
    forbiddenLayers?: string[];
}

const createRestrictedImports = (
    options: RestrictedImportsOptions = {},
): [
    'error',
    {
        paths?: Array<typeof DAYJS_PATH_RULE>;
        patterns?: Array<{ group: string[]; message?: string }>;
    },
] => {
    const { allowDayjs = false, allowSubpaths = false, forbiddenLayers = [] } = options;
    const paths = allowDayjs ? [] : [DAYJS_PATH_RULE];
    const patterns = [
        ...(allowSubpaths ? [] : [INTERNAL_SUBPATHS_PATTERN]),
        ...(forbiddenLayers.length > 0 ? [{ group: forbiddenLayers }] : []),
    ];

    return [
        'error',
        {
            ...(paths.length > 0 ? { paths } : {}),
            ...(patterns.length > 0 ? { patterns } : {}),
        },
    ];
};

export default defineConfig({
    ...oxlintConfig,
    ignorePatterns: [...(oxlintConfig.ignorePatterns ?? []), 'src/bot/tmp/**'],
    env: {
        ...oxlintConfig.env,
        builtin: true,
    },
    rules: {
        ...oxlintConfig.rules,
        'no-restricted-imports': createRestrictedImports(),
        'typescript/no-floating-promises': ['error', { ignoreIIFE: true }],
        'typescript/no-misused-promises': 'error',
        'typescript/no-base-to-string': ['error', { ignoredTypeNames: ['Token'] }],
        'typescript/no-unnecessary-type-assertion': 'error',
        'typescript/only-throw-error': 'error',
        'typescript/return-await': ['error', 'in-try-catch'],
        'typescript/require-await': 'error',
    },
    overrides: [
        ...(oxlintConfig.overrides ?? []),
        {
            files: ['src/api/**/*.ts', 'src/wikitext/**/*.ts', 'src/infra/**/*.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: [
                        '@/lib',
                        '@/tasks',
                        '@/notify',
                        '@/runner',
                        '@/bot',
                        '@/bot/*',
                    ],
                }),
            },
        },
        {
            files: ['src/infra/time.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    allowDayjs: true,
                    forbiddenLayers: [
                        '@/lib',
                        '@/tasks',
                        '@/notify',
                        '@/runner',
                        '@/bot',
                        '@/bot/*',
                    ],
                }),
            },
        },
        {
            files: ['src/lib/**/*.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: ['@/tasks', '@/notify', '@/runner', '@/bot', '@/bot/*'],
                }),
            },
        },
        {
            files: ['src/notify/**/*.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: ['@/lib', '@/tasks', '@/runner', '@/bot', '@/bot/*'],
                }),
            },
        },
        {
            files: ['src/tasks/**/*.ts', 'src/runner.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: ['@/bot', '@/bot/*'],
                }),
            },
        },
        {
            files: ['test/**/*.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    allowSubpaths: true,
                }),
            },
        },
        {
            files: ['test/**/*.test.ts'],
            rules: {
                'vitest/no-focused-tests': 'error',
                'vitest/no-disabled-tests': 'warn',
                'vitest/expect-expect': 'error',
            },
        },
    ],
});
