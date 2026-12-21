import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './strategies/jwt.strategy';
import { getAccessSessionUser } from './access-session';

const anyValue = (type: Parameters<typeof expect.any>[0]): unknown =>
  expect.any(type);

describe('Session-bound access tokens', () => {
  const user = {
    id: 'account',
    email: 'person@example.com',
    displayName: 'Person',
    role: 'USER',
    emailVerified: true,
    deactivatedAt: null,
  };

  it('requires a live matching database session for HTTP authentication', async () => {
    const findFirst = jest.fn().mockResolvedValue({ user });
    const prisma = {
      refreshToken: { findFirst },
      withConnectionRetry: (operation: () => Promise<unknown>) => operation(),
    };
    const strategy = new JwtStrategy(
      { get: () => 'isolated-test-secret' } as never,
      prisma as never,
    );
    await expect(
      strategy.validate({
        sub: 'account',
        sid: 'session',
        email: 'obsolete@example.com',
        role: 'ADMIN',
      }),
    ).resolves.toMatchObject({
      id: 'account',
      email: user.email,
      role: 'USER',
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'session',
        userId: 'account',
        revokedAt: null,
        expiresAt: { gt: anyValue(Date) },
      },
      include: { user: true },
    });
    findFirst.mockResolvedValue(null);
    await expect(
      strategy.validate({
        sub: 'account',
        sid: 'session',
        email: user.email,
        role: 'USER',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects legacy JWTs without a session id', async () => {
    await expect(
      getAccessSessionUser({} as never, { sub: 'account' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each(['deleted', 'unverified'])(
    'rejects %s accounts even when a session row exists',
    async (state) => {
      const prisma = {
        refreshToken: {
          findFirst: jest.fn().mockResolvedValue({
            user: {
              ...user,
              ...(state === 'deleted'
                ? { deactivatedAt: new Date() }
                : { emailVerified: false }),
            },
          }),
        },
      };
      await expect(
        getAccessSessionUser(prisma as never, {
          sub: 'account',
          sid: 'session',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );
});
