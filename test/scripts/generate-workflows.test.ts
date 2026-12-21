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

it('有站点同步失败时仍提交成功站点的模板别名，并保留任务失败状态', async () => {
    const path = new URL('../../.github/workflows/Repository.yaml', import.meta.url);
    const workflow: unknown = parse(await readFile(path, 'utf-8'));

    expect(workflow).toMatchObject({
        jobs: {
            syncTemplateAliases: {
                steps: [
                    expect.any(Object),
                    expect.any(Object),
                    expect.objectContaining({ id: 'sync' }),
                    expect.objectContaining({
                        if: expect.stringContaining("steps.sync.outcome == 'failure'"),
                    }),
                ],
            },
        },
    });
    expect(workflow).not.toMatchObject({
        jobs: {
            syncTemplateAliases: {
                steps: expect.arrayContaining([
                    expect.objectContaining({ id: 'sync', 'continue-on-error': true }),
                ]),
            },
        },
    });
});
