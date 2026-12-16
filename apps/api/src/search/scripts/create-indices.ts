import 'dotenv/config';
import { type Client, estypes } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';
import elasticsearchConfig from '../../config/elasticsearch.config';
import {
  LISTINGS_V1_INDEX,
  USERS_V1_INDEX,
} from '../constants/elasticsearch-indices.constants';
import {
  createElasticsearchClient,
  getElasticsearchClientOptions,
} from '../elasticsearch.client';
import { LISTINGS_V1_MAPPING } from '../mappings/listings-v1.mapping';
import { USERS_V1_MAPPING } from '../mappings/users-v1.mapping';

type IndexDefinition = {
  index: string;
  mapping: {
    settings: estypes.IndicesIndexSettings;
    mappings: estypes.MappingTypeMapping;
  };
};

const indexDefinitions: IndexDefinition[] = [
  {
    index: LISTINGS_V1_INDEX,
    mapping: LISTINGS_V1_MAPPING,
  },
  {
    index: USERS_V1_INDEX,
    mapping: USERS_V1_MAPPING,
  },
];

async function main() {
  console.log('Starting Elasticsearch index setup...');

  const configService = new ConfigService({
    elasticsearch: elasticsearchConfig(),
  });
  const client = createElasticsearchClient(
    getElasticsearchClientOptions(configService),
  );

  try {
    await assertElasticsearchReachable(client);

    for (const definition of indexDefinitions) {
      await createIndexIfMissing(client, definition);
    }

    console.log('Elasticsearch index setup completed successfully.');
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

async function createIndexIfMissing(
  client: Client,
  definition: IndexDefinition,
) {
  console.log(`Checking index: ${definition.index}`);

  const exists = await client.indices.exists({
    index: definition.index,
  });

  if (exists) {
    console.log(`Index ${definition.index} already exists. Skipping.`);
    return;
  }

  console.log(`Index ${definition.index} does not exist. Creating...`);

  await client.indices.create({
    index: definition.index,
    ...definition.mapping,
  });

  console.log(`Index ${definition.index} created successfully.`);
}

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to create Elasticsearch indices: ${message}`);
    process.exit(1);
  });
