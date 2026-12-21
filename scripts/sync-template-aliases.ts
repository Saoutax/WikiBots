import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { format, type FormatConfig } from 'oxfmt';
import type { MediaWikiApi } from 'wiki-saikou';
import { cmapi, elainaapi, Login, qwapi, type SiteAccount, uewapi, vjpapi, zhapi } from '@/api';
import { logger, pluralize } from '@/infra';
import { BotInstance } from '@/lib';
import { toTemplateTitle } from '@/wikitext';
import oxfmtConfig from '../oxfmt.config';
import { mergeSiteAliases, templateAliasesSchema } from './lib/template-aliases';

const TEMPLATES_DIR = resolve(process.cwd(), 'src/config/templates');
const { ignorePatterns: _ignorePatterns, overrides: _overrides, ...formatConfig } = oxfmtConfig;
const JSON_FORMAT_CONFIG: FormatConfig = formatConfig;

const SITE_API_MAP: Record<SiteAccount['site'], MediaWikiApi> = {
    zh: zhapi,
    cm: cmapi,
    vjp: vjpapi,
    uew: uewapi,
    qw: qwapi,
    elaina: elainaapi,
};

const isSite = (value: string): value is SiteAccount['site'] => value in SITE_API_MAP;

const parseRequestedSites = (argv: readonly string[]): Set<string> | undefined => {
    const sites = new Set<string>();

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--site') {
            const value = argv[i + 1];
            if (!value) {
                throw new Error('Missing value for --site option.');
            }
            sites.add(value);
            i++;
        } else if (arg?.startsWith('--site=')) {
            const value = arg.slice('--site='.length);
            if (!value) {
                throw new Error('Missing value for --site option.');
            }
            sites.add(value);
        }
    }

    return sites.size > 0 ? sites : undefined;
};

const discoverSiteConfigs = async (
    requestedSites: ReadonlySet<string> | undefined,
): Promise<Array<{ site: SiteAccount['site']; filePath: string }>> => {
    const entries = await readdir(TEMPLATES_DIR, { withFileTypes: true });
    const configs: Array<{ site: SiteAccount['site']; filePath: string }> = [];

    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) {
            continue;
        }

        const site = basename(entry.name, '.json');
        if (!isSite(site)) {
            logger.warn(`Skipping unknown site config file: ${entry.name}.`);
            continue;
        }

        if (requestedSites && !requestedSites.has(site)) {
            continue;
        }

        configs.push({ site, filePath: join(TEMPLATES_DIR, entry.name) });
    }

    return configs.toSorted((a, b) => (a.site < b.site ? -1 : a.site > b.site ? 1 : 0));
};

const syncSite = async (site: SiteAccount['site'], filePath: string): Promise<boolean> => {
    const raw = await readFile(filePath, 'utf-8');
    const current = templateAliasesSchema.parse(JSON.parse(raw));
    const keys = Object.keys(current);

    if (keys.length === 0) {
        logger.info(`[${site}] No templates configured; skipping.`);
        return false;
    }

    const api = SITE_API_MAP[site];
    logger.start(`[${site}] Syncing redirects for ${pluralize(keys.length, 'template')}...`);

    await new Login(api).login({ site, account: 'bot' });
    const bot = new BotInstance(api);
    const fetched = await bot.getRedirects(keys.map(toTemplateTitle), [10]);
    const { next, updated, missing, changed } = mergeSiteAliases(current, fetched);

    for (const name of missing) {
        logger.warn(`[${site}] Template not found on wiki; keeping existing aliases: ${name}.`);
    }

    if (!changed) {
        logger.info(`[${site}] Template aliases are already up to date.`);
        return false;
    }

    const formatted = await format(
        filePath,
        `${JSON.stringify(next, null, 2)}\n`,
        JSON_FORMAT_CONFIG,
    );
    if (formatted.errors.length > 0) {
        throw new Error(
            `Failed to format ${filePath}: ${formatted.errors.map(err => err.message).join('; ')}`,
        );
    }

    await writeFile(filePath, formatted.code, 'utf-8');
    logger.success(
        `[${site}] Updated ${pluralize(updated.length, 'template')}: ${updated.join(', ')}.`,
    );
    return true;
};

(async () => {
    const requestedSites = parseRequestedSites(process.argv.slice(2));
    const configs = await discoverSiteConfigs(requestedSites);

    if (configs.length === 0) {
        logger.info('No template alias config files matched; nothing to sync.');
        return;
    }

    let updatedSites = 0;
    let failedSites = 0;

    for (const { site, filePath } of configs) {
        try {
            if (await syncSite(site, filePath)) {
                updatedSites++;
            }
        } catch (error) {
            failedSites++;
            logger.error(`[${site}] Failed to sync template aliases: ${String(error)}`);
        }
    }

    logger.info(
        `Template alias sync finished: updated ${pluralize(updatedSites, 'site')}, failed ${pluralize(failedSites, 'site')}.`,
    );

    if (failedSites > 0) {
        process.exitCode = 1;
    }
})();
