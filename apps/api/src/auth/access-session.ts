import { UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type AccessTokenPayload = { sub: string; sid?: string; exp?: number };

export async function getAccessSessionUser(
  prisma: PrismaService,
  payload: AccessTokenPayload,
) {
  if (!payload.sid) {
    throw new UnauthorizedException(
      'Sign in again to establish a valid session',
    );
  }
  const session = await prisma.refreshToken.findFirst({
    where: {
      id: payload.sid,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: { user: true },
  });
  const user = session?.user;
  if (!user || user.deactivatedAt) {
    throw new UnauthorizedException('Session is no longer active');
  }
  if (!user.emailVerified && user.role.toUpperCase() !== 'ADMIN') {
    throw new UnauthorizedException('Verify your email before continuing');
  }
  return user;
}
