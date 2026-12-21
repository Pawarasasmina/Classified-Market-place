import { validateEnvironment } from './environment.validation';

describe('Production account configuration', () => {
  const config = {
    NODE_ENV: 'production',
    ELASTICSEARCH_NODE: 'http://127.0.0.1:9200',
    ELASTICSEARCH_LISTINGS_INDEX: 'listings_v1',
    ELASTICSEARCH_USERS_INDEX: 'users_v1',
    JWT_SECRET: 'random-test-jwt-secret-only-123456789',
    OTP_HASH_SECRET: 'different-test-otp-secret-123456789',
    OTP_DELIVERY_MODE: 'twilio',
  };
  it('accepts separate non-placeholder secrets and real SMS mode', () => {
    expect(validateEnvironment(config)).toEqual(config);
  });

  it('accepts ATseen-compatible Resend configuration without SMTP credentials', () => {
    const mail = {
      ...config,
      MAIL_ENABLED: 'true',
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_only_key',
      EMAIL_FROM: 'Marketplace <notifications@example.com>',
    };
    expect(validateEnvironment(mail)).toEqual(mail);
  });

  it.each([
    { MAIL_PROVIDER: 'unknown' },
    {
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: '',
      EMAIL_FROM: 'notifications@example.com',
    },
    {
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_only_key',
      EMAIL_FROM: 'no-reply@classified.local',
    },
  ])('rejects incomplete or invalid live mail configuration', (mail) => {
    expect(() =>
      validateEnvironment({ ...config, MAIL_ENABLED: 'true', ...mail }),
    ).toThrow('Environment validation failed');
  });
  it.each([
    { JWT_SECRET: 'dev-secret' },
    { OTP_HASH_SECRET: '' },
    { OTP_DELIVERY_MODE: 'dev' },
    { AUTH_LINK_DEV_MODE: 'true' },
    { GOOGLE_AUTH_DEV_MODE: 'true' },
  ])('rejects unsafe configuration %j', (unsafe) => {
    expect(() => validateEnvironment({ ...config, ...unsafe })).toThrow(
      'Environment validation failed',
    );
  });
});
