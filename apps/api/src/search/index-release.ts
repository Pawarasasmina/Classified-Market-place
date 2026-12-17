import type { Client, estypes } from '@elastic/elasticsearch';
import { isDeepStrictEqual } from 'node:util';
import {
  LISTINGS_CURRENT_ALIAS,
  USERS_CURRENT_ALIAS,
} from './constants/elasticsearch-indices.constants';
import { LISTINGS_V1_MAPPING } from './mappings/listings-v1.mapping';
import { USERS_V1_MAPPING } from './mappings/users-v1.mapping';
import { ReindexListingsJob } from './jobs/reindex-listings.job';
import { ReindexUsersJob } from './jobs/reindex-users.job';

export function targets(version: string) {
  if (!/^v[1-9][0-9]*$/.test(version))
    throw new Error('Expected an index version such as v2');
  return [
    {
      index: 'listings_' + version,
      alias: LISTINGS_CURRENT_ALIAS,
      mapping: LISTINGS_V1_MAPPING,
    },
    {
      index: 'users_' + version,
      alias: USERS_CURRENT_ALIAS,
      mapping: USERS_V1_MAPPING,
    },
  ];
}

export class IndexRelease {
  constructor(
    private readonly client: Client,
    private readonly listings: ReindexListingsJob,
    private readonly users: ReindexUsersJob,
  ) {}

  async prepare(version: string) {
    const pair = targets(version);
    for (const { index } of pair) {
      if (await this.client.indices.exists({ index }))
        throw new Error('Choose a fresh version. Already exists: ' + index);
    }
    for (const { index, mapping } of pair)
      await this.client.indices.create({ index, ...mapping });
    await this.listings.run(pair[0].index);
    await this.users.run(pair[1].index);
    await this.verify(version);
  }

  async verify(version: string) {
    const pair = targets(version);
    for (const [i, { index }] of pair.entries()) {
      await this.client.indices.refresh({ index });
      let expected = 0;
      const check = async (documents: { id: string }[]) => {
        const result = await this.client.mget({
          index,
          ids: documents.map((doc) => doc.id),
        });
        for (const [j, doc] of documents.entries()) {
          const actual = result.docs[j];
          if (
            !actual ||
            !('_source' in actual) ||
            !isDeepStrictEqual(actual._source, doc)
          ) {
            throw new Error(index + ' missing or stale document ' + doc.id);
          }
          expected++;
        }
      };
      await (i === 0 ? this.listings : this.users).run(index, check);
      const count = await this.client.count({ index });
      if (count._shards.failed || count.count !== expected)
        throw new Error(index + ' count mismatch');
      console.log(index + ' verified ' + expected + ' public documents');
    }
  }

  async switch(from: string, to: string) {
    if (from === to) throw new Error('Choose a different target version');
    const current = targets(from),
      next = targets(to);
    await this.verify(to);
    const actions: estypes.IndicesUpdateAliasesAction[] = [];
    for (const [i, { alias, index }] of current.entries()) {
      const existing = await this.client.indices.getAlias({ name: alias });
      if (Object.keys(existing).length !== 1 || !existing[index])
        throw new Error('Unexpected alias target for ' + alias);
      actions.push(
        { remove: { index, alias, must_exist: true } },
        { add: { index: next[i].index, alias, is_write_index: true } },
      );
    }
    const result = await this.client.indices.updateAliases({ actions });
    if (!result.acknowledged || ('errors' in result && result.errors))
      throw new Error('Alias update was not acknowledged. Check both targets.');
    console.log('Switched both aliases from ' + from + ' to ' + to);
  }
}
