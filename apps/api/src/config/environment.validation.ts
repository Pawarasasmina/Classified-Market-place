const requiredElasticsearchVariables = [
  'ELASTICSEARCH_NODE',
  'ELASTICSEARCH_LISTINGS_INDEX',
  'ELASTICSEARCH_USERS_INDEX',
] as const;

type RequiredElasticsearchVariable =
  (typeof requiredElasticsearchVariables)[number];

type EnvironmentVariables = Record<string, string | undefined>;

export function validateEnvironment(config: EnvironmentVariables) {
  const errors: string[] = [];

  for (const key of requiredElasticsearchVariables) {
    if (!readRequired(config, key)) {
      errors.push(`${key} is required.`);
    }
  }

  const node = readRequired(config, 'ELASTICSEARCH_NODE');
  if (node && !isValidUrl(node)) {
    errors.push('ELASTICSEARCH_NODE must be a valid URL.');
  }

  const username = readOptional(config, 'ELASTICSEARCH_USERNAME');
  const password = readOptional(config, 'ELASTICSEARCH_PASSWORD');
  const apiKey = readOptional(config, 'ELASTICSEARCH_API_KEY');

  if ((username && !password) || (!username && password)) {
    errors.push(
      'ELASTICSEARCH_USERNAME and ELASTICSEARCH_PASSWORD must both be configured when Elasticsearch auth is enabled.',
    );
  }

  if (apiKey && (username || password)) {
    errors.push(
      'Use either ELASTICSEARCH_API_KEY or ELASTICSEARCH_USERNAME/ELASTICSEARCH_PASSWORD, not both.',
    );
  }

  for (const key of [
    'ELASTICSEARCH_LISTINGS_INDEX',
    'ELASTICSEARCH_USERS_INDEX',
  ] satisfies RequiredElasticsearchVariable[]) {
    const value = readRequired(config, key);
    if (value && value.length === 0) {
      errors.push(`${key} must be a non-empty string.`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Environment validation failed: ${errors.join(' ')}`);
  }

  return config;
}

function readRequired(
  config: EnvironmentVariables,
  key: RequiredElasticsearchVariable,
) {
  return config[key]?.trim();
}

function readOptional(config: EnvironmentVariables, key: string) {
  return config[key]?.trim();
}

function isValidUrl(value: string) {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}
