import type { LinkToken, Token } from 'wikiparser-node';
import type { LintRule } from './types';

const removeExtraPipe: LintRule = {
    name: 'removeExtraPipe',
    apply(root: Token): boolean {
        let changed = false;
        for (const link of root.querySelectorAll<LinkToken>('link')) {
            // 暂时忽略带有锚点 # 的情况
            if (link.length === 1 || link.fragment) {
                continue;
            }
            const { innerText } = link,
                newLink = link.normalizeTitle(innerText);
            if (newLink.valid && !newLink.fragment && newLink.title === link.link.title) {
                link.link = innerText;
                link.innerText = undefined as unknown as string;
                changed = true;
            }
        }
        return changed;
    },
};

export { removeExtraPipe };
