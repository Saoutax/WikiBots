import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

it.each([
    ['Generate READMEs.yaml', 'generate-readmes'],
    ['Generate Scopes.yaml', 'generate-scopes'],
])('%s 与另一个生成任务共享分支队列，出队后检出分支最新提交', async (file, job) => {
    const path = new URL(`../../.github/workflows/${file}`, import.meta.url);
    const workflow: unknown = parse(await readFile(path, 'utf-8'));

    expect(workflow).toMatchObject({
        concurrency: { group: 'generated-files-${{ github.ref }}', queue: 'max' },
        jobs: {
            [job]: {
                steps: [
                    {
                        uses: expect.stringMatching(/^actions\/checkout@/u),
                        with: { ref: '${{ github.ref }}' },
                    },
                    expect.any(Object),
                    expect.any(Object),
                    { uses: expect.stringMatching(/^stefanzweifel\/git-auto-commit-action@/u) },
                ],
            },
        },
    });
});
