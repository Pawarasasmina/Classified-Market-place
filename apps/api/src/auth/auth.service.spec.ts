import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AuthService } from './auth.service';

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('hashed-password'),
  compare: jest.fn().mockResolvedValue(true),
}));

const anyValue = (type: Parameters<typeof expect.any>[0]): unknown =>
  expect.any(type);
const matching = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);

describe('Account lifecycle (A02)', () => {
  let sequence = 0;
  const user = () => ({
    id: `account-${++sequence}`,
    email: `account-${sequence}@example.com`,
    displayName: 'Test account',
    role: 'USER',
    emailVerified: true,
    passwordHash: 'hashed-password',
    failedLoginAttempts: 0,
    deactivatedAt: null,
    lockedUntil: null,
  });
  const makeDb = () => ({
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    refreshToken: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'session-new' }),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
    authAuditLog: { create: jest.fn() },
    passwordResetToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    emailVerificationToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    phoneOtpChallenge: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  });
  let db: ReturnType<typeof makeDb>;
  let account: ReturnType<typeof user>;
  let config: Record<string, string>;
  let service: AuthService;
  let mail: { sendAuthEmail: jest.Mock };
  let jwt: { signAsync: jest.Mock };
  let events: { revoke: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00Z') });
    account = user();
    db = makeDb();
    db.user.findUnique.mockResolvedValue(account);
    db.user.create.mockResolvedValue(account);
    db.user.update.mockImplementation(({ data }: { data: object }) =>
      Promise.resolve({ ...account, ...data }),
    );
    db.$transaction.mockImplementation(
      (operation: ((tx: typeof db) => unknown) | Array<Promise<unknown>>) =>
        typeof operation === 'function'
          ? operation(db)
          : Promise.all(operation),
    );
    config = {
      GOOGLE_CLIENT_ID: 'google-client',
      AUTH_LINK_DEV_MODE: 'true',
      GOOGLE_AUTH_DEV_MODE: 'true',
      WEB_APP_URL: 'https://market.example',
      OTP_HASH_SECRET: 'test-only-otp-secret',
      OTP_DELIVERY_MODE: 'twilio',
      TWILIO_ACCOUNT_SID: 'test-sid',
      TWILIO_AUTH_TOKEN: 'test-token',
      TWILIO_FROM_PHONE: '+15550001111',
    };
    mail = { sendAuthEmail: jest.fn().mockResolvedValue(false) };
    jwt = { signAsync: jest.fn().mockResolvedValue('signed-access') };
    events = { revoke: jest.fn() };
    service = new AuthService(
      db as never,
      jwt as never,
      {
        get: (key: string, fallback?: string) => config[key] ?? fallback,
      } as never,
      mail as never,
      {} as never,
      undefined,
      events as never,
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const future = () => new Date(Date.now() + 60000);
  function refreshRecord() {
    return {
      id: 'old-session',
      userId: account.id,
      user: account,
      revokedAt: null,
      expiresAt: future(),
      rememberMe: true,
    };
  }
  function publicRecord() {
    return {
      id: 'public-token',
      userId: account.id,
      user: account,
      consumedAt: null,
      expiresAt: future(),
    };
  }

  it('issues a session-bound access token on verified password login', async () => {
    const response = await service.login({
      email: account.email,
      password: 'password',
      rememberMe: true,
    });
    expect(jwt.signAsync).toHaveBeenCalledWith(
      matching({ sub: account.id, sid: 'session-new' }),
      anyValue(Object),
    );
    expect(response.user).not.toHaveProperty('passwordHash');
    expect(db.refreshToken.create).toHaveBeenCalledWith(
      matching({
        data: matching({
          rememberMe: true,
          tokenHash: anyValue(String),
        }),
      }),
    );
  });

  it('blocks unverified password login before issuing sessions', async () => {
    db.user.findUnique.mockResolvedValue({ ...account, emailVerified: false });
    await expect(
      service.login({ email: account.email, password: 'password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it('never exposes or logs reset links even when delivery fails and dev flags are set', async () => {
    const info = jest
      .spyOn(console, 'info')
      .mockImplementation(() => undefined);
    const known = await service.forgotPassword({ email: account.email });
    expect(known.resetPreviewUrl).toBeNull();
    expect(mail.sendAuthEmail).toHaveBeenCalledWith(
      matching({
        actionUrl: expect.stringContaining(
          'https://market.example/reset-password?token=',
        ),
      }),
    );
    db.user.findUnique.mockResolvedValue(null);
    expect(
      await service.forgotPassword({ email: 'unknown@example.com' }),
    ).toEqual(known);
    expect(info).not.toHaveBeenCalled();
  });

  it('registers with an emailed verification token but never returns a preview', async () => {
    const info = jest
      .spyOn(console, 'info')
      .mockImplementation(() => undefined);
    db.user.findUnique.mockResolvedValue(null);
    const response = await service.register({
      email: account.email,
      displayName: account.displayName,
      password: 'a-long-password',
      termsAccepted: true,
    });
    expect(response.emailVerificationPreviewUrl).toBeNull();
    expect(response.message).not.toMatch(/dev|SMTP/i);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
    expect(db.emailVerificationToken.create).toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it.each([
    ['sandbox.smtp.mailtrap.io', true, 'sandbox', 'Mailtrap test inbox'],
    ['smtp.example.com', true, 'accepted', 'accepted by the mail service'],
    ['sandbox.smtp.mailtrap.io', false, 'failed', 'could not be delivered'],
  ])(
    'reports verification delivery accurately for %s with acceptance=%s',
    async (host, accepted, status, message) => {
      config.MAIL_HOST = host;
      mail.sendAuthEmail.mockResolvedValue(accepted);
      db.user.findUnique.mockResolvedValue({
        ...account,
        emailVerified: false,
      });
      const result = await service.resendEmailVerificationForEmail({
        email: account.email,
      });
      expect(result).toMatchObject({
        emailDelivery: status,
        message: expect.stringContaining(message) as unknown,
        emailVerificationPreviewUrl: null,
      });
    },
  );

  it('verifies email once and issues a session-bound token', async () => {
    db.emailVerificationToken.findUnique.mockResolvedValue(publicRecord());
    await service.verifyEmail({ token: 'email-token' });
    expect(db.emailVerificationToken.updateMany).toHaveBeenCalledWith(
      matching({
        where: matching({
          consumedAt: null,
          expiresAt: { gt: anyValue(Date) },
        }),
      }),
    );
    expect(jwt.signAsync).toHaveBeenCalledWith(
      matching({ sid: 'session-new' }),
      anyValue(Object),
    );
  });

  it.each(['expired', 'consumed', 'deleted'])(
    'rejects %s email verification links',
    async (state) => {
      const token = publicRecord();
      db.emailVerificationToken.findUnique.mockResolvedValue({
        ...token,
        ...(state === 'expired'
          ? { expiresAt: new Date() }
          : state === 'consumed'
            ? { consumedAt: new Date() }
            : { user: { ...account, deactivatedAt: new Date() } }),
      });
      await expect(
        service.verifyEmail({ token: 'email-token' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.user.update).not.toHaveBeenCalled();
    },
  );

  it('rejects a verification link consumed concurrently', async () => {
    db.emailVerificationToken.findUnique.mockResolvedValue(publicRecord());
    db.emailVerificationToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.verifyEmail({ token: 'email-token' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it('resets a password and revokes all sessions', async () => {
    db.passwordResetToken.findUnique.mockResolvedValue(publicRecord());
    await service.resetPassword({
      token: 'reset-token',
      password: 'new-long-password',
    });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      matching({
        where: { userId: account.id, revokedAt: null },
        data: matching({ revokedReason: 'password_reset' }),
      }),
    );
    expect(events.revoke).toHaveBeenCalledWith({ userId: account.id });
  });

  it.each(['expired', 'consumed', 'deleted'])(
    'rejects %s password reset links',
    async (state) => {
      db.passwordResetToken.findUnique.mockResolvedValue({
        ...publicRecord(),
        ...(state === 'expired'
          ? { expiresAt: new Date() }
          : state === 'consumed'
            ? { consumedAt: new Date() }
            : { user: { ...account, deactivatedAt: new Date() } }),
      });
      await expect(
        service.resetPassword({
          token: 'reset-token',
          password: 'new-long-password',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.user.update).not.toHaveBeenCalled();
    },
  );

  it('rejects concurrent reset-token reuse before changing a password', async () => {
    db.passwordResetToken.findUnique.mockResolvedValue(publicRecord());
    db.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.resetPassword({
        token: 'reset-token',
        password: 'new-long-password',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('atomically rotates the refresh secret while retaining the revocable session id', async () => {
    db.refreshToken.findUnique.mockResolvedValue(refreshRecord());
    await service.refresh({ refreshToken: 'old-token' });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      matching({
        where: matching({
          id: 'old-session',
          revokedAt: null,
          tokenHash: createHash('sha256').update('old-token').digest('hex'),
        }),
        data: matching({
          tokenHash: anyValue(String),
          expiresAt: anyValue(Date),
        }),
      }),
    );
    expect(events.revoke).not.toHaveBeenCalled();
    expect(db.refreshToken.create).not.toHaveBeenCalled();
    expect(jwt.signAsync).toHaveBeenCalledWith(
      matching({ sid: 'old-session' }),
      anyValue(Object),
    );
  });

  it('does not mint a second session when another refresh wins the claim', async () => {
    db.refreshToken.findUnique.mockResolvedValue(refreshRecord());
    db.refreshToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.refresh({ refreshToken: 'old-token' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it.each(['revoked', 'expired', 'deleted'])(
    'rejects a %s refresh session',
    async (state) => {
      db.refreshToken.findUnique.mockResolvedValue({
        ...refreshRecord(),
        ...(state === 'revoked'
          ? { revokedAt: new Date() }
          : state === 'expired'
            ? { expiresAt: new Date() }
            : { user: { ...account, deactivatedAt: new Date() } }),
      });
      await expect(
        service.refresh({ refreshToken: 'old-token' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(db.refreshToken.create).not.toHaveBeenCalled();
    },
  );

  it('revokes the submitted session on logout', async () => {
    db.refreshToken.findUnique.mockResolvedValue(refreshRecord());
    await service.logout({ refreshToken: 'old-token' });
    expect(events.revoke).toHaveBeenCalledWith({
      userId: account.id,
      sessionId: 'old-session',
    });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      matching({
        where: { id: 'old-session', revokedAt: null },
        data: matching({ revokedReason: 'logout' }),
      }),
    );
  });

  it('scopes manual revocation to the session owner and revokes all on logout-all', async () => {
    await service.revokeSession(account.id, { sessionId: 'owned-session' });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      matching({
        where: { id: 'owned-session', userId: account.id, revokedAt: null },
      }),
    );
    await service.logoutAll(account.id);
    expect(events.revoke).toHaveBeenLastCalledWith({ userId: account.id });
  });

  it('does not disconnect another user when revocation matches no owned session', async () => {
    db.refreshToken.updateMany.mockResolvedValue({ count: 0 });
    await service.revokeSession(account.id, {
      sessionId: 'someone-elses-session',
    });
    expect(events.revoke).not.toHaveBeenCalled();
  });

  it('rejects Google email-only development bypass even if the flag is enabled', async () => {
    await expect(
      service.googleLogin({ email: account.email }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it.each(['audience', 'issuer', 'expired', 'missing-expiry', 'unverified'])(
    'rejects Google tokens with %s problems',
    async (problem) => {
      const payload: Record<string, string | undefined> = {
        sub: 'google-id',
        email: account.email,
        aud: 'google-client',
        iss: 'https://accounts.google.com',
        exp: String(Math.floor(Date.now() / 1000) + 60),
        email_verified: 'true',
      };
      Object.assign(
        payload,
        problem === 'audience'
          ? { aud: 'other-client' }
          : problem === 'issuer'
            ? { iss: 'https://attacker.example' }
            : problem === 'expired'
              ? { exp: '1' }
              : problem === 'missing-expiry'
                ? { exp: undefined }
                : { email_verified: 'false' },
      );
      jest.spyOn(global, 'fetch').mockResolvedValue(Response.json(payload));
      await expect(
        service.googleLogin({ idToken: 'id-token' }),
      ).rejects.toThrow();
      expect(db.refreshToken.create).not.toHaveBeenCalled();
    },
  );

  it('accepts a valid Google identity and links the matching account', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        sub: 'google-id',
        email: account.email,
        aud: 'google-client',
        iss: 'https://accounts.google.com',
        exp: String(Date.now() / 1000 + 60),
        email_verified: true,
      }),
    );
    db.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(account);
    await service.googleLogin({ idToken: 'id-token' });
    expect(db.user.update).toHaveBeenCalledWith(
      matching({
        data: matching({
          googleId: 'google-id',
          emailVerified: true,
        }),
      }),
    );
    expect(db.refreshToken.create).toHaveBeenCalled();
  });

  it('previews a usable local development OTP without sending an SMS', async () => {
    config.NODE_ENV = 'development';
    config.OTP_DELIVERY_MODE = 'dev';
    const sms = jest.spyOn(global, 'fetch');
    const phone = '+15550003333';
    const result = await service.requestPhoneOtp(
      account.id,
      { phone },
      '::ffff:127.0.0.1',
    );
    expect(result.channel).toBe('dev');
    if (!('previewCode' in result)) throw new Error('Missing dev OTP');
    expect(result.previewCode).toMatch(/^\d{6}$/);
    expect(sms).not.toHaveBeenCalled();
    const codeHash =
      'dev:' +
      createHash('sha256')
        .update(`${phone}:${result.previewCode}:test-only-otp-secret`)
        .digest('hex');
    expect(db.phoneOtpChallenge.create).toHaveBeenCalledWith({
      data: {
        userId: account.id,
        phone,
        codeHash,
        expiresAt: result.expiresAt,
      },
    });
    db.phoneOtpChallenge.findFirst.mockResolvedValue({
      id: 'challenge',
      codeHash,
      attempts: 0,
      expiresAt: result.expiresAt,
    });
    await expect(
      service.verifyPhone(
        account.id,
        { phone, otpCode: result.previewCode },
        '::1',
      ),
    ).resolves.toMatchObject({ user: { phoneVerified: true } });
  });

  it.each([
    ['development', '192.0.2.1'],
    ['', '::1'],
  ])('blocks dev previews for NODE_ENV=%s from %s', async (env, address) => {
    config.NODE_ENV = env;
    config.OTP_DELIVERY_MODE = 'dev';
    await expect(
      service.requestPhoneOtp(account.id, { phone: '+15550004444' }, address),
    ).rejects.toThrow('SMS delivery is not configured');
    expect(db.phoneOtpChallenge.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('restricts hosted previews to selected test users and fictional numbers', async () => {
    const phone = '+12025550123';
    const sms = jest.spyOn(global, 'fetch');
    config.NODE_ENV = 'production';
    config.OTP_DELIVERY_MODE = 'dev';
    await expect(
      service.requestPhoneOtp(account.id, { phone }),
    ).rejects.toThrow('test accounts');
    config.OTP_DEV_USER_IDS = 'other, ' + account.id;
    await expect(
      service.requestPhoneOtp('unlisted', { phone }),
    ).rejects.toThrow('test accounts');
    await expect(
      service.requestPhoneOtp(account.id, { phone: '+12025550200' }),
    ).rejects.toThrow('test number');
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.phoneOtpChallenge.create).not.toHaveBeenCalled();
    const result = await service.requestPhoneOtp(
      account.id,
      { phone },
      '192.0.2.1',
    );
    expect(result.channel).toBe('test');
    if (!('previewCode' in result)) throw new Error('Missing test OTP');
    expect(result.previewCode).toMatch(/^\d{6}$/);
    expect(sms).not.toHaveBeenCalled();
    const otpCode = result.previewCode;
    const codeHash =
      'test:' +
      createHash('sha256')
        .update(`${phone}:${otpCode}:test-only-otp-secret`)
        .digest('hex');
    expect(db.phoneOtpChallenge.create).toHaveBeenCalledWith({
      data: {
        userId: account.id,
        phone,
        codeHash,
        expiresAt: result.expiresAt,
      },
    });
    db.phoneOtpChallenge.findFirst.mockResolvedValue({
      id: 'challenge',
      codeHash,
      attempts: 0,
      expiresAt: result.expiresAt,
    });
    config.OTP_DEV_USER_IDS = 'other';
    await expect(
      service.verifyPhone(account.id, { phone, otpCode }),
    ).rejects.toThrow('test accounts');
    config.OTP_DEV_USER_IDS = account.id;
    config.OTP_DELIVERY_MODE = 'twilio';
    await expect(
      service.verifyPhone(account.id, { phone, otpCode }),
    ).rejects.toThrow('Invalid OTP');
    config.OTP_DELIVERY_MODE = 'dev';
    await expect(
      service.verifyPhone(account.id, { phone, otpCode }),
    ).resolves.toMatchObject({ user: { phoneVerified: true } });
  });

  it('does not leak SMS credentials or mutate phone verification when delivery is unconfigured', async () => {
    config.TWILIO_ACCOUNT_SID = '';
    const info = jest
      .spyOn(console, 'info')
      .mockImplementation(() => undefined);
    await expect(
      service.requestPhoneOtp(account.id, { phone: '+15550002222' }),
    ).rejects.toThrow('SMS delivery is not configured');
    expect(info).not.toHaveBeenCalled();
    expect(db.phoneOtpChallenge.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('sends a real SMS request while storing only the code hash and returning no preview', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true } as Response);
    const response = await service.requestPhoneOtp(account.id, {
      phone: '+15550002222',
    });
    expect(response).toMatchObject({
      channel: 'sms',
      message: 'Verification code sent by SMS.',
    });
    expect(response).not.toHaveProperty('previewCode');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('api.twilio.com'),
      matching({
        method: 'POST',
        body: anyValue(URLSearchParams),
      }),
    );
    expect(db.phoneOtpChallenge.create).toHaveBeenCalledWith(
      matching({
        data: matching({
          codeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      }),
    );
  });

  it('returns a safe SMS provider failure without creating a usable challenge', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false } as Response);
    await expect(
      service.requestPhoneOtp(account.id, { phone: '+15550002222' }),
    ).rejects.toThrow('SMS delivery failed');
    expect(db.phoneOtpChallenge.create).not.toHaveBeenCalled();
  });

  it.each(['expired', 'locked', 'wrong', 'valid'])(
    'handles %s phone challenges',
    async (state) => {
      db.phoneOtpChallenge.findFirst.mockResolvedValue({
        id: 'challenge',
        expiresAt: state === 'expired' ? new Date() : future(),
        attempts: state === 'locked' ? 5 : 0,
        codeHash: createHash('sha256')
          .update('+15550002222:123456:test-only-otp-secret')
          .digest('hex'),
      });
      const operation = service.verifyPhone(account.id, {
        phone: '+15550002222',
        otpCode: state === 'wrong' ? '999999' : '123456',
      });
      if (state === 'valid') {
        await expect(operation).resolves.toMatchObject({
          user: { phoneVerified: true },
        });
      } else {
        await expect(operation).rejects.toBeInstanceOf(BadRequestException);
        expect(db.user.update).not.toHaveBeenCalled();
      }
    },
  );
});
