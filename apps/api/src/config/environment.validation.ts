import { isUUID } from 'class-validator';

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

  const mailProvider = readOptional(config, 'MAIL_PROVIDER')?.toLowerCase();
  const mailEnabled = readOptional(config, 'MAIL_ENABLED')?.toLowerCase();
  if (mailProvider && !['smtp', 'resend'].includes(mailProvider)) {
    errors.push('MAIL_PROVIDER must be smtp or resend.');
  }
  const resendSelected =
    mailProvider === 'resend' ||
    (!mailProvider && Boolean(readOptional(config, 'RESEND_API_KEY')));
  if (
    resendSelected &&
    !['false', '0', 'no', 'off'].includes(mailEnabled ?? '')
  ) {
    const key = readOptional(config, 'RESEND_API_KEY');
    const from =
      readOptional(config, 'EMAIL_FROM') ??
      readOptional(config, 'MAIL_FROM_ADDRESS');
    if (!key || /your_|xxxx|changeme/i.test(key))
      errors.push('RESEND_API_KEY is required for Resend delivery.');
    if (!from || !/@/.test(from) || /@[^\s>]*\.local\b/i.test(from))
      errors.push(
        'EMAIL_FROM or MAIL_FROM_ADDRESS must be a real authorized sender for Resend delivery.',
      );
  }

  if (config.NODE_ENV === 'production') {
    for (const key of ['JWT_SECRET', 'OTP_HASH_SECRET']) {
      const secret = readOptional(config, key);
      if (
        !secret ||
        secret.length < 32 ||
        /dev-secret|dev-otp-secret|your_|changeme/i.test(secret)
      ) {
        errors.push(
          `${key} must be a non-placeholder secret of at least 32 characters in production.`,
        );
      }
    }
    for (const key of ['AUTH_LINK_DEV_MODE', 'GOOGLE_AUTH_DEV_MODE']) {
      if (readOptional(config, key)?.toLowerCase() === 'true') {
        errors.push(`${key} cannot be enabled in production.`);
      }
    }
    const otpMode = config.OTP_DELIVERY_MODE;
    if (otpMode === 'dev') {
      const ids = config.OTP_DEV_USER_IDS?.split(',');
      if (!ids?.every((id) => isUUID(id.trim()))) {
        errors.push(
          'Production dev OTP requires explicit OTP_DEV_USER_IDS (comma-separated UUIDs).',
        );
      }
    } else if (otpMode !== 'twilio') {
      errors.push(
        'OTP_DELIVERY_MODE must be twilio or dev with OTP_DEV_USER_IDS.',
      );
    }
  }

  if (config.ELASTICSEARCH_ENABLED === 'false') {
    if (
      config.MARKETPLACE_ELASTICSEARCH_ENABLED === 'true' ||
      config.SEARCH_SYNC_ENABLED === 'true'
    ) {
      errors.push(
        'Disable marketplace Elasticsearch reads and search sync when Elasticsearch is disabled.',
      );
    }
    if (errors.length)
      throw new Error(`Environment validation failed: ${errors.join(' ')}`);
    return config;
  }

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
