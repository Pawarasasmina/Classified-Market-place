import {
  Logger,
  OnModuleInit,
  OnModuleDestroy,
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

      if (!user) {
        throw new UnauthorizedException('User no longer exists');
      }

      client.data.user = {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      };
      client.data.sessionId = payload.sid;
      await client.join(`session:${payload.sid}`);
      await client.join(`user:${user.id}`);
      if (payload.exp) {
        client.data.expiryTimer = setTimeout(
          () => client.disconnect(true),
          Math.max(0, payload.exp * 1000 - Date.now()),
        );
        client.data.expiryTimer.unref();
      }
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
    await this.messagingService.findMessages(user.id, body.conversationId);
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
    const message = await this.messagingService.sendMessage(
      user.id,
      body.conversationId,
      body.message,
    );
    this.server
      .to(this.roomName(body.conversationId))
      .emit('message:new', message);
    ack?.(message);
    return message;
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
    this.server
      .to(this.roomName(body.conversationId))
      .emit('message:read', result);
    return result;
  }

  @SubscribeMessage('typing:start')
  async typingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: { conversationId: string },
  ) {
    const user = await this.requireSocketUser(client);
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
    const result = await this.messagingService.updateOffer(
      user.id,
      body.messageId,
      body.update,
    );
    this.server
      .to(this.roomName(body.conversationId))
      .emit('offer:updated', result);
    this.server
      .to(this.roomName(body.conversationId))
      .emit('message:new', result.systemMessage);
    ack?.(result);
    return result;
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
    const result = await this.messagingService.deleteMessage(
      user.id,
      body.messageId,
      body.scope === 'me' ? 'me' : 'everyone',
    );

    if (result.scope === 'everyone') {
      this.server
        .to(this.roomName(body.conversationId))
        .emit('message:deleted', result.message);
    }

    ack?.(result);
    return result;
  }

  private async requireSocketUser(client: AuthenticatedSocket) {
    if (!client.data.user) {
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
