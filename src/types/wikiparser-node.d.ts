import type RealParser from 'wikiparser-node/dist/index.js';
import type * as Internal from 'wikiparser-node/dist/internal';

declare const Parser: typeof RealParser;

declare namespace Parser {
    export type LinkToken = Internal.LinkToken;
    export type TranscludeToken = Internal.TranscludeToken;
    export type CategoryToken = Internal.CategoryToken;
    export type HeadingToken = Internal.HeadingToken;
    export type ExtToken = Internal.ExtToken;
    export type IncludeToken = Internal.IncludeToken;
    export type NoincludeToken = Internal.NoincludeToken;
}

export default Parser;
export { Parser };
export type {
    Config,
    ConfigData,
    LintConfig,
    LintError,
    TokenTypes,
    LanguageService,
    QuickFixData,
    Title,
    AST,
} from 'wikiparser-node/dist/index.js';
export type * from 'wikiparser-node/dist/internal';
export type { AstRange } from 'wikiparser-node/dist/lib/range';
