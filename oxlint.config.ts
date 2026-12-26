import { oxlintConfig } from '@saoutax/config/oxlint';
import { defineConfig } from 'oxlint';

const DAYJS_PATH_RULE = {
    name: 'dayjs',
    message: 'Import dayjs or Dayjs from #infra instead.',
};

const CONSOLA_PATH_RULE = {
    name: 'consola',
    message: 'Import logger from #infra instead.',
};

const BOT_IMPORTS = ['#bot', '#bot/**'];
const layers = [
    'api',
    'infra',
    'state',
    'lib',
    'wikitext',
    'tasks',
    'notify',
    'runner',
    'bot',
] as const;
type Layer = (typeof layers)[number];
const allowed: Record<Layer, Layer[]> = {
    infra: [],
    api: ['infra'],
    state: ['infra'],
    wikitext: ['infra'],
    lib: ['infra', 'api'],
    notify: ['infra', 'api'],
    tasks: ['infra', 'state', 'lib', 'wikitext'],
    runner: ['infra', 'api', 'lib', 'notify'],
    bot: ['infra', 'state', 'lib', 'runner', 'tasks', 'wikitext'],
};
const forbidden = (layer: Layer): string[] => [
    '../**',
    './**/../**',
    ...layers.filter(name => !allowed[layer].includes(name)).map(name => `#${name}`),
    '#bot/**',
    ...(['tasks', 'bot'].includes(layer) ? [] : ['#config/**']),
];

const INTERNAL_SUBPATHS_PATTERN = {
    group: [
        '#state/**',
        '#api/**',
        '#infra/**',
        '#lib/**',
        '#notify/**',
        '#tasks/**',
        '#wikitext/**',
    ],
    message: 'Import from the module index (e.g. #infra, #lib) instead of internal subpaths.',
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
        'typescript/no-floating-promises': 'error',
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
        ...layers.map(layer => ({
            files: [layer === 'runner' ? 'src/runner.ts' : `src/${layer}/**/*.ts`],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: forbidden(layer),
                }),
            },
        })),
        ...['time', 'logger'].map(name => ({
            files: [`src/infra/${name}.ts`],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    allowDayjs: name === 'time',
                    allowConsola: name === 'logger',
                    forbiddenLayers: forbidden('infra'),
                }),
            },
        })),
        {
            files: ['scripts/**/*.ts'],
            rules: {
                'no-restricted-imports': createRestrictedImports({
                    forbiddenLayers: [...BOT_IMPORTS, '**/src/**'],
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
            // 副作用导入（如类型扩展声明）是有意为之
            files: ['src/types/**/*.d.ts'],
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
