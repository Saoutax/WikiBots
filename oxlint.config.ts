import { oxlintConfig } from '@saoutax/config/oxlint';
import { defineConfig } from 'oxlint';

const DAYJS_PATH_RULE = {
    name: 'dayjs',
    message: 'Import dayjs or Dayjs from @/infra instead.',
};

const CONSOLA_PATH_RULE = {
    name: 'consola',
    message: 'Import logger from @/infra instead.',
};

const INTERNAL_SUBPATHS_PATTERN = {
    group: ['@/api/*', '@/infra/*', '@/lib/*', '@/notify/*', '@/tasks/*', '@/wikitext/*'],
    message: 'Import from the module index (e.g. @/infra, @/lib) instead of internal subpaths.',
};

interface RestrictedImportsOptions {
    allowDayjs?: boolean;
    allowConsola?: boolean;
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
    const {
        allowDayjs = false,
        allowConsola = false,
        allowSubpaths = false,
        forbiddenLayers = [],
    } = options;
    const paths = [
        ...(allowDayjs ? [] : [DAYJS_PATH_RULE]),
        ...(allowConsola ? [] : [CONSOLA_PATH_RULE]),
    ];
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
        // 项目大量依赖对 API 响应、JSON 与 wikiparser-node Token 的有意类型断言/泛型返回值
        'typescript/no-unsafe-type-assertion': 'off',
        'typescript/no-unsafe-class-instance-assignment': 'off',
        'typescript/no-unnecessary-type-parameters': 'off',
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
            files: ['src/infra/logger.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    allowConsola: true,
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
            // 副作用导入（如 dotenv/config、类型扩展声明）是有意为之
            files: ['src/api/config.ts', 'src/types/**/*.d.ts'],
            rules: {
                'import/no-unassigned-import': 'off',
            },
        },
        {
            // 测试中的 mock 辅助函数无需提升作用域
            files: ['test/**/*.ts'],
            rules: {
                'unicorn/consistent-function-scoping': 'off',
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
