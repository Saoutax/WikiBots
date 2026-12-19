import Parser from 'wikiparser-node';

/**
 * 规范二级标题前的空行，保留且仅保留一个空行
 *
 * @param text - 页面内容
 * @returns 规范后的内容
 */
const normalizeHeadingSpacing = (text: string): string => {
    const headings = Parser.parse(text)
        .querySelectorAll<Parser.HeadingToken>('heading')
        .filter(({ level }) => level === 2)
        .map(heading => heading.getBoundingClientRect().top);

    const lines = text.split('\n');
    for (const line of headings.toReversed()) {
        let gapStart = line;
        while (gapStart > 0 && /^\r?$/u.test(lines[gapStart - 1]!)) {
            gapStart--;
        }
        if (gapStart > 0) {
            const lineEnding = lines[gapStart - 1]!.endsWith('\r') ? '\r' : '';
            lines.splice(gapStart, line - gapStart, lineEnding);
        }
    }
    return lines.join('\n');
};

export { normalizeHeadingSpacing };
