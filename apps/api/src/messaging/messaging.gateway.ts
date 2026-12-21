import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  BadRequestException,
  HttpException,
  OnModuleDestroy,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import {
  getAccessSessionUser,
  type AccessTokenPayload,
} from '../auth/access-session';
import { SessionEventsService } from '../auth/session-events.service';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Ack,
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { SendMessageDto } from './dto/send-message.dto';
import { UpdateOfferDto } from './dto/update-offer.dto';
import { MessagingPresenceService } from './messaging-presence.service';
import { MessagingService } from './messaging.service';

type AuthenticatedSocket = Omit<Socket, 'data'> & {
  data: {
    sessionId?: string;
    expiryTimer?: ReturnType<typeof setTimeout>;
    user?: {
      id: string;
      email: string;
      displayName: string;
      role: string;
      phoneVerified: boolean;
      exp?: number;
    };
  };
};

@WebSocketGateway({
  cors: {
    origin: true,
    credentials: true,
  },
  namespace: '/messaging',
})
export class MessagingGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly logger = new Logger(MessagingGateway.name);
  private unsubscribeSessionEvents?: () => void;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly messagingService: MessagingService,
    private readonly presence: MessagingPresenceService,
    private readonly configService: ConfigService,
    private readonly sessionEvents: SessionEventsService,
  ) {}

  onModuleInit() {
    this.unsubscribeSessionEvents = this.sessionEvents.subscribe(
      ({ userId, sessionId }) => {
        const room = sessionId ? `session:${sessionId}` : `user:${userId}`;
        this.server?.in(room).disconnectSockets(true);
      },
    );
    if (this.configService.get<string>('REDIS_URL')) {
      this.logger.log(
        'REDIS_URL is configured. Install @socket.io/redis-adapter and redis to enable horizontal Socket.IO pub/sub.',
      );
    }
  }

  onModuleDestroy() {
    this.unsubscribeSessionEvents?.();
  }

  async handleConnection(client: AuthenticatedSocket) {
    try {
      const token =
        typeof client.handshake.auth.token === 'string'
          ? client.handshake.auth.token
          : undefined;

      if (!token) {
        throw new UnauthorizedException('Missing socket auth token');
      }

      const payload =
        await this.jwtService.verifyAsync<AccessTokenPayload>(token);
      const user = await getAccessSessionUser(this.prisma, payload);

      if (
        !client.connected ||
        !user ||
        user.deactivatedAt ||
        (!user.emailVerified && user.role !== 'ADMIN')
      ) {
        throw new UnauthorizedException('User no longer exists');
      }

      client.data.user = {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        phoneVerified: user.phoneVerified,
        exp: payload.exp,
      };
      client.data.sessionId = payload.sid;
      await client.join(`session:${payload.sid}`);
      await client.join(`user:${user.id}`);
      if (payload.exp) {
        client.data.expiryTimer = setTimeout(
          () => client.disconnect(true),
          Math.min(2147483647, Math.max(0, payload.exp * 1000 - Date.now())),
        );
        client.data.expiryTimer.unref();
      }
      client.emit('messaging:ready');
      this.presence.markOnline(user.id, client.id);
      this.server.emit('presence:update', {
        userId: user.id,
        online: true,
        onlineUserIds: this.presence.onlineUserIds(),
      });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: AuthenticatedSocket) {
    clearTimeout(client.data.expiryTimer);
    const user = client.data.user;

    if (!user) {
      return;
    }

    this.presence.markOffline(user.id, client.id);
    this.server.emit('presence:update', {
      userId: user.id,
      online: this.presence.isOnline(user.id),
      onlineUserIds: this.presence.onlineUserIds(),
    });
  }

  @SubscribeMessage('conversation:join')
  async joinConversation(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: { conversationId: string },
  ) {
    const user = await this.requireSocketUser(client);
    await this.messagingService.assertParticipant(body.conversationId, user.id);
    await client.join(this.roomName(body.conversationId));
    return { conversationId: body.conversationId };
  }

  @SubscribeMessage('message:send')
  async sendMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody()
    body: {
      conversationId: string;
      message: SendMessageDto;
    },
    @Ack() ack?: (message: unknown) => void,
  ) {
    const user = await this.requireSocketUser(client);
    return this.respond(ack, async () => {
      if (!user.phoneVerified)
        throw new UnauthorizedException('Verify your phone number to continue');
      const message = await this.messagingService.sendMessage(
        user.id,
        body.conversationId,
        this.validate(SendMessageDto, body.message),
      );
      await this.publish(message.conversationId, 'message:new', message);
      return message;
    });
  }

  @SubscribeMessage('message:read')
  async markRead(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: { conversationId: string },
  ) {
    const user = await this.requireSocketUser(client);
    const result = await this.messagingService.markRead(
      user.id,
      body.conversationId,
    );
    await this.publish(result.conversationId, 'message:read', result);
    return result;
  }

  @SubscribeMessage('typing:start')
  async typingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: { conversationId: string },
  ) {
    const user = await this.requireSocketUser(client);
    if (
      !user.phoneVerified ||
      !(await this.messagingService.canType(user.id, body.conversationId))
    )
      return;
    client.to(this.roomName(body.conversationId)).emit('typing:update', {
      conversationId: body.conversationId,
      userId: user.id,
      displayName: user.displayName,
      typing: true,
    });
  }

  @SubscribeMessage('typing:stop')
  async typingStop(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: { conversationId: string },
  ) {
    const user = await this.requireSocketUser(client);
    if (
      !user.phoneVerified ||
      !(await this.messagingService.canType(user.id, body.conversationId))
    )
      return;
    client.to(this.roomName(body.conversationId)).emit('typing:update', {
      conversationId: body.conversationId,
      userId: user.id,
      displayName: user.displayName,
      typing: false,
    });
  }

  @SubscribeMessage('offer:update')
  async updateOffer(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody()
    body: {
      messageId: string;
      conversationId: string;
      update: UpdateOfferDto;
    },
    @Ack() ack?: (message: unknown) => void,
  ) {
    const user = await this.requireSocketUser(client);
    return this.respond(ack, async () => {
      const result = await this.messagingService.updateOffer(
        user.id,
        body.messageId,
        this.validate(UpdateOfferDto, body.update),
      );
      await this.publishOffer(result);
      return result;
    });
  }

  @SubscribeMessage('message:delete')
  async deleteMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody()
    body: {
      messageId: string;
      conversationId: string;
      scope?: 'me' | 'everyone';
    },
    @Ack() ack?: (message: unknown) => void,
  ) {
    const user = await this.requireSocketUser(client);
    return this.respond(ack, async () => {
      const result = await this.messagingService.deleteMessage(
        user.id,
        body.messageId,
        body.scope === 'me' ? 'me' : 'everyone',
      );

      if (result.scope === 'everyone') {
        await this.publish(
          result.conversationId,
          'message:deleted',
          result.message,
        );
      }
      return result;
    });
  }

  private validate<T extends object>(dto: new () => T, input: T) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new BadRequestException('Invalid message');
    const value = plainToInstance(dto, input);
    if (
      validateSync(value, { whitelist: true, forbidNonWhitelisted: true })
        .length
    )
      throw new BadRequestException('Invalid message');
    return value;
  }

  private async respond(
    ack: ((message: unknown) => void) | undefined,
    work: () => Promise<unknown>,
  ) {
    try {
      const result = await work();
      if (!ack) return result;
      ack(result);
    } catch (error) {
      if (!ack) throw error;
      ack({
        message:
          error instanceof HttpException
            ? error.message
            : 'Could not complete request',
      });
    }
  }

  async publishOffer(
    result: Awaited<ReturnType<MessagingService['updateOffer']>>,
  ) {
    const id = result.offerMessage.conversationId;
    await this.publish(id, 'offer:updated', result);
    await this.publish(id, 'message:new', result.systemMessage);
  }

  async publish(conversationId: string, event: string, payload: unknown) {
    try {
      const participants = await this.prisma.conversationParticipant.findMany({
        where: { conversationId },
        select: { userId: true },
      });
      if (
        event === 'message:new' &&
        payload &&
        typeof payload === 'object' &&
        'senderId' in payload &&
        typeof payload.senderId === 'string' &&
        'id' in payload
      ) {
        const senderRoom = 'user:' + payload.senderId;
        this.server.to(senderRoom).emit(event, payload);
        for (const { userId } of participants) {
          if (userId === payload.senderId) continue;
          this.server
            .to('user:' + userId)
            .timeout(5000)
            .emit(event, payload, (_error: unknown, acks: unknown[]) => {
              if (acks?.includes(payload.id))
                this.server.to(senderRoom).emit('message:delivered', {
                  conversationId,
                  messageId: payload.id,
                });
            });
        }
      } else if (participants.length)
        this.server
          .to(participants.map((p) => 'user:' + p.userId))
          .emit(event, payload);
    } catch {
      this.logger.warn('Failed to broadcast ' + event);
    }
  }

  private async requireSocketUser(client: AuthenticatedSocket) {
    if (
      !client.data.user ||
      (client.data.user.exp && client.data.user.exp * 1000 <= Date.now())
    ) {
      throw new UnauthorizedException('Socket is not authenticated');
    }

    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload>(
        client.handshake.auth.token as string,
      );
      return await getAccessSessionUser(this.prisma, payload);
    } catch {
      client.disconnect(true);
      throw new UnauthorizedException('Session is no longer active');
    }
  }

  private roomName(conversationId: string) {
    return `conversation:${conversationId}`;
  }
}
