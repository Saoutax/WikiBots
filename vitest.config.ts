import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url)),
        },
    },
    test: {
        include: ['test/**/*.test.ts'],
        environment: 'node',
        restoreMocks: true,
        // 站点脚本单测在用例内动态 import 模块，高并发冷加载可能超过默认 5s
        testTimeout: 15_000,
    },
});
