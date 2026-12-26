import type { MediaWikiApi } from 'wiki-saikou';
import { EditOps } from './edit';
import { PageOps } from './page';
import { QueryOps } from './query';

class BotInstance {
    readonly query: QueryOps;
    readonly page: PageOps;
    readonly edit: EditOps['edit'];

    constructor(api: MediaWikiApi) {
        this.query = new QueryOps(api);
        this.page = new PageOps(api);
        this.edit = new EditOps(api).edit;
    }
}
export { BotInstance };
