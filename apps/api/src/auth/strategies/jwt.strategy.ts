import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { getAccessSessionUser } from '../access-session';

type JwtPayload = {
  sub: string;
  email: string;
  role: string;
  sid?: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET', 'dev-secret'),
    });
  }

  private async findUserById(payload: JwtPayload) {
    return this.prisma
      .withConnectionRetry(
        () => getAccessSessionUser(this.prisma, payload),
        'Database is temporarily unavailable during JWT validation. Please try again shortly.',
      )
      .catch((error) => {
        this.logger.warn('JWT validation lookup failed.');
        throw error;
      });
  }

  async validate(payload: JwtPayload) {
    const user = await this.findUserById(payload);

    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    if (user.deactivatedAt) {
      throw new UnauthorizedException('User account is deactivated');
    }

    if (!user.emailVerified && user.role.toUpperCase() !== 'ADMIN') {
      throw new UnauthorizedException('Verify your email before continuing');
    }

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      bio: user.bio,
      location: user.location,
      phoneVerified: user.phoneVerified,
      emailVerified: user.emailVerified,
    };
  }
}
