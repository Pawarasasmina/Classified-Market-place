import 'dotenv/config';
import { type Client } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';
import elasticsearchConfig from '../../config/elasticsearch.config';
import {
  LISTINGS_CURRENT_ALIAS,
  LISTINGS_V1_INDEX,
  USERS_CURRENT_ALIAS,
  USERS_V1_INDEX,
} from '../constants/elasticsearch-indices.constants';
import {
  createElasticsearchClient,
  getElasticsearchClientOptions,
} from '../elasticsearch.client';

type AliasDefinition = {
  index: string;
  alias: string;
};

const aliasDefinitions: AliasDefinition[] = [
  {
    index: LISTINGS_V1_INDEX,
    alias: LISTINGS_CURRENT_ALIAS,
  },
  {
    index: USERS_V1_INDEX,
    alias: USERS_CURRENT_ALIAS,
  },
];

async function main() {
  console.log('Starting Elasticsearch alias setup...');

  const configService = new ConfigService({
    elasticsearch: elasticsearchConfig(),
  });
  const client = createElasticsearchClient(
    getElasticsearchClientOptions(configService),
  );

  try {
    await assertElasticsearchReachable(client);

    for (const definition of aliasDefinitions) {
      await createAliasIfMissing(client, definition);
    }

    console.log('Elasticsearch alias setup completed successfully.');
  } finally {
    await client.close();
  }
}

async function assertElasticsearchReachable(client: Client) {
  console.log('Checking Elasticsearch connection...');

  try {
    const isReachable = await client.ping();

    if (!isReachable) {
      throw new Error('Elasticsearch ping returned false.');
    }

    await client.info();
    console.log('Elasticsearch connection successful.');
  } catch {
    throw new Error(
      'Elasticsearch is not reachable. Please start Elasticsearch and Kibana before running this script.',
    );
  }
}

async function createAliasIfMissing(
  client: Client,
  definition: AliasDefinition,
) {
  console.log(`Checking index: ${definition.index}`);

  const indexExists = await client.indices.exists({
    index: definition.index,
  });

  if (!indexExists) {
    throw new Error(
      `Index ${definition.index} does not exist. Run npm run es:create-indices before creating aliases.`,
    );
  }

  console.log(`Index ${definition.index} exists.`);
  console.log(`Checking alias: ${definition.alias}`);

  const aliasExists = await client.indices.existsAlias({
    name: definition.alias,
  });

  if (aliasExists) {
    console.log(`Alias ${definition.alias} already exists. Skipping.`);
    return;
  }

  console.log(`Alias ${definition.alias} does not exist. Creating...`);

  await client.indices.updateAliases({
    actions: [
      {
        add: {
          index: definition.index,
          alias: definition.alias,
        },
      },
    ],
  });

  console.log(`Alias ${definition.alias} created successfully.`);
}

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to create Elasticsearch aliases: ${message}`);
    process.exit(1);
  });
