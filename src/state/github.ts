import process from 'node:process';
import { Octokit } from 'octokit';
import { logger, requireEnv } from '#infra';

const getToken = (): string | undefined => {
    const raw = process.env.GITHUB_TOKEN?.trim();
    return raw && raw.length > 0 ? raw : undefined;
};

const isUnauthorized = (error: unknown): boolean =>
    typeof error === 'object' && error !== null && 'status' in error && error.status === 401;

const createOctokit = (auth?: string): Octokit => new Octokit(auth ? { auth } : {});

let authenticated: { token: string; client: Octokit } | undefined;
const getClient = (token?: string): Octokit => {
    if (!token) {
        return getAnonymousOctokit();
    }
    if (authenticated?.token !== token) {
        authenticated = { token, client: createOctokit(token) };
    }
    return authenticated.client;
};
let anonymousOctokit: Octokit | undefined;

const getAnonymousOctokit = (): Octokit => {
    anonymousOctokit ??= createOctokit();
    return anonymousOctokit;
};

const owner = 'Saoutax',
    repo = 'WikiBots';

const fetchFileContent = async (
    client: Octokit,
    path: string,
    ref?: string,
): Promise<{ content: string; sha: string }> => {
    const { data } = await client.rest.repos.getContent({
        owner,
        repo,
        path,
        ...(ref !== undefined && { ref }),
    });

    if (Array.isArray(data) || data.type !== 'file') {
        throw new Error(`Path "${path}" is not a file.`);
    }

    const content = Buffer.from(data.content, 'base64').toString('utf-8');
    return { content, sha: data.sha };
};

/**
 * 从 Github 仓库获取文件
 *
 * 公开仓库只读无需强制携带有效 token；当配置的 `GITHUB_TOKEN` 失效（401）时，
 * 自动降级为匿名请求重试一次。
 *
 * @param path 文件路径
 * @param ref 可选分支名或提交引用，省略时读取默认分支
 * @returns 内容及其 SHA
 */
const readGHFile = async (
    path: string,
    ref?: string,
): Promise<{ content: string; sha: string }> => {
    const token = getToken();
    try {
        return await fetchFileContent(getClient(token), path, ref);
    } catch (error) {
        if (isUnauthorized(error) && token !== undefined) {
            logger.warn(`GITHUB_TOKEN was rejected while reading "${path}"; retrying anonymously.`);
            try {
                return await fetchFileContent(getAnonymousOctokit(), path, ref);
            } catch (retryError) {
                logger.error(`Failed to read GitHub file "${path}":`, retryError);
                throw retryError;
            }
        }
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
 * @param branch 可选目标分支名，省略时写入默认分支
 */
const writeGHFile = async (
    path: string,
    content: string,
    message: string,
    sha?: string,
    branch?: string,
): Promise<void> => {
    try {
        await getClient(requireEnv('GITHUB_TOKEN').trim()).rest.repos.createOrUpdateFileContents({
            owner,
            repo,
            path,
            message,
            content: Buffer.from(content, 'utf-8').toString('base64'),
            ...(sha !== undefined && { sha }),
            ...(branch !== undefined && { branch }),
        });
        logger.success(`Updated GitHub file "${path}".`);
    } catch (error) {
        logger.error(`Failed to write GitHub file "${path}":`, error);
        throw error;
    }
};

export { readGHFile, writeGHFile };
