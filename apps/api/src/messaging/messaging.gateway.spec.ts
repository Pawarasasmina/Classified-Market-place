import { JwtService } from '@nestjs/jwt';
import { SessionEventsService } from '../auth/session-events.service';
import { MessagingGateway } from './messaging.gateway';

describe('Messaging session revocation', () => {
  it('rejects revoked handshake/messages and disconnects session rooms on logout', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      user: {
        id: 'user',
        displayName: 'User',
        email: 'user@example.com',
        emailVerified: true,
        role: 'USER',
      },
    });
    const jwt = new JwtService({ secret: 'isolated-test-secret' });
    const token = await jwt.signAsync({ sub: 'user', sid: 'session' });
    const events = new SessionEventsService();
    const markOnline = jest.fn();
    const service = { assertParticipant: jest.fn() };
    const gateway = new MessagingGateway(
      jwt,
      { refreshToken: { findFirst } } as never,
      service as never,
      { markOnline, onlineUserIds: () => [] } as never,
      { get: () => undefined } as never,
      events,
    );
    const disconnectSockets = jest.fn();
    const inRoom = jest.fn().mockReturnValue({ disconnectSockets });
    gateway.server = { in: inRoom, emit: jest.fn() } as never;
    gateway.onModuleInit();
    const client = {
      id: 'socket',
      connected: true,
      emit: jest.fn(),
      handshake: { auth: { token } },
      data: {},
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(client as never);
    expect(markOnline).toHaveBeenCalledWith('user', 'socket');
    events.revoke({ userId: 'user', sessionId: 'session' });
    expect(inRoom).toHaveBeenCalledWith('session:session');
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    findFirst.mockResolvedValue(null);
    await expect(
      gateway.joinConversation(client as never, {
        conversationId: 'conversation',
      }),
    ).rejects.toThrow('Session is no longer active');
    expect(service.assertParticipant).not.toHaveBeenCalled();
    await gateway.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    gateway.onModuleDestroy();
    events.revoke({ userId: 'user' });
    expect(inRoom).toHaveBeenCalledTimes(1);
  });
});
