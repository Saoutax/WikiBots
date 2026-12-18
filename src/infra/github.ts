import process from 'node:process';
import { Octokit } from 'octokit';
import { logger } from './logger';

const octokit = new Octokit({
    auth: process.env.GITHUB_TOKEN,
});

const owner = 'Saoutax',
    repo = 'WikiBots';

/**
 * 从 Github 仓库获取文件
 *
 * @param path 文件路径
 * @returns 内容及其 SHA
 */
const readGHFile = async (path: string): Promise<{ content: string; sha: string }> => {
    try {
        const { data } = await octokit.rest.repos.getContent({ owner, repo, path });

        if (Array.isArray(data) || data.type !== 'file') {
            throw new Error(`Path "${path}" is not a file.`);
        }

        const content = Buffer.from(data.content, 'base64').toString('utf-8');
        return { content, sha: data.sha };
    } catch (error) {
        logger.error(`Failed to read GitHub file "${path}":`, error);
        throw error;
    }
};

/**
 * 更新 Github 仓库中文件
 *
 * @param path 文件路径
 * @param content 内容
 * @param message 提交信息
 * @param sha - 文件已存在时需提供，新建文件可省略
 */
const writeGHFile = async (
    path: string,
    content: string,
    message: string,
    sha?: string,
): Promise<void> => {
    try {
        await octokit.rest.repos.createOrUpdateFileContents({
            owner,
            repo,
            path,
            message,
            content: Buffer.from(content, 'utf-8').toString('base64'),
            ...(sha !== undefined && { sha }),
        });
        logger.success(`Updated GitHub file "${path}".`);
    } catch (error) {
        logger.error(`Failed to write GitHub file "${path}":`, error);
        throw error;
    }
};

export { readGHFile, writeGHFile };
