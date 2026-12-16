import {
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';

type JwtPayload = {
  sub: string;
  email: string;
  role: string;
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

  private async findUserById(userId: string) {
    return this.prisma.withConnectionRetry(
      async () =>
        this.prisma.user.findUnique({
        where: { id: userId },
        }),
      `Database is temporarily unavailable during JWT validation for user ${userId}. Please try again shortly.`,
    ).catch((error) => {
      this.logger.warn(
        `Retrying JWT validation lookup after a database connection error for user ${userId}.`,
      );
      throw error;
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.findUserById(payload.sub);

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
