import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { normalizeRole } from '../admin-permissions';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuditLogsService } from '../../audit-logs/audit-logs.service';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly auditLogsService?: AuditLogsService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      user?: { id?: string; role?: string };
      method?: string;
      originalUrl?: string;
      url?: string;
    }>();
    const { user } = request;
    const normalizedRole = normalizeRole(user?.role);
    const normalizedRequiredRoles = requiredRoles.map(normalizeRole);

    if (!user || !normalizedRequiredRoles.includes(normalizedRole)) {
      void this.auditLogsService?.record({
        actorId: user?.id,
        action: 'admin_access_denied',
        entityType: 'authorization',
        method: request.method ?? 'UNKNOWN',
        path: (request.originalUrl ?? request.url ?? '/').split('?')[0],
        statusCode: 403,
        success: false,
        requestBody: {
          role: normalizedRole,
          requiredRoles: normalizedRequiredRoles,
        },
      });
      throw new ForbiddenException('Insufficient permissions');
    }

    return true;
  }
}
