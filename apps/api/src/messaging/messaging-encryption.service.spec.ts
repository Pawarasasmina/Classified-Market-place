import { ConfigService } from '@nestjs/config';
import { MessagingEncryptionService } from './messaging-encryption.service';

function createService(values: Record<string, string | undefined>) {
  return new MessagingEncryptionService({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as ConfigService);
}

describe('MessagingEncryptionService', () => {
  it('decrypts messages encrypted before JWT_SECRET was configured', () => {
    const legacyService = createService({});
    const currentService = createService({ JWT_SECRET: 'replace-me' });
    const encrypted = legacyService.encrypt('hello again', {
      attachment: 'receipt.jpg',
    });

    expect(currentService.decrypt(encrypted)).toEqual({
      body: 'hello again',
      payload: { attachment: 'receipt.jpg' },
    });
  });

  it('reads rotated keys and rejects tampering and unsafe production defaults', () => {
    const old = Buffer.alloc(32, 1).toString('base64');
    const encrypted = createService({ MESSAGE_ENCRYPTION_KEY: old }).encrypt(
      'private',
      { url: 'receipt' },
    );
    const rotated = createService({
      MESSAGE_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
      MESSAGE_ENCRYPTION_PREVIOUS_KEYS: old,
    });
    expect(rotated.decrypt(encrypted).body).toBe('private');
    expect(() =>
      rotated.decrypt({
        ...encrypted,
        encryptionAuthTag: Buffer.alloc(16).toString('base64'),
      }),
    ).toThrow();
    expect(() =>
      createService({ NODE_ENV: 'production' }).encrypt('private', null),
    ).toThrow();
  });

  it('round trips messages with a configured message encryption key', () => {
    const messageEncryptionKey = Buffer.alloc(32, 7).toString('base64');
    const service = createService({
      MESSAGE_ENCRYPTION_KEY: messageEncryptionKey,
    });
    const encrypted = service.encrypt('new message', null);

    expect(service.decrypt(encrypted)).toEqual({
      body: 'new message',
      payload: null,
    });
  });

  it('decrypts JWT-secret messages after a dedicated message key is added', () => {
    const legacyService = createService({ JWT_SECRET: 'replace-me' });
    const messageEncryptionKey = Buffer.alloc(32, 7).toString('base64');
    const currentService = createService({
      JWT_SECRET: 'replace-me',
      MESSAGE_ENCRYPTION_KEY: messageEncryptionKey,
    });
    const encrypted = legacyService.encrypt('saved history', null);

    expect(currentService.decrypt(encrypted)).toEqual({
      body: 'saved history',
      payload: null,
    });
  });
});
