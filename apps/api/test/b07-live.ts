import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID, randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { io, Socket } from '../../web/node_modules/socket.io-client';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { MessagingController } from '../src/messaging/messaging.controller';
import { MessagingGateway } from '../src/messaging/messaging.gateway';
import { MessagingService } from '../src/messaging/messaging.service';
import { MessagingPresenceService } from '../src/messaging/messaging-presence.service';
import { MessagingEncryptionService } from '../src/messaging/messaging-encryption.service';
import { PushNotificationsService } from '../src/messaging/push-notifications.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';

type Message = {
  id: string;
  type: string;
  offerStatus: string;
  payload: { url: string };
};
type Thread = { id: string; canSend: boolean; unreadCount: number };
type Result = {
  id: string;
  status: string;
  messageIds: string[];
  qualifies: boolean;
};
type Events = {
  'messaging:ready': void;
  'message:read': { messageIds: string[] };
  'message:new': Message;
  'message:delivered': { messageId: string };
  'conversation:changed': { conversationId: string };
  'offer:updated': { offerMessage: Message };
};
async function run() {
  const url = process.env.B07_TEST_DATABASE_URL;
  assert(
    url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname),
    'Provide a disposable local B07_TEST_DATABASE_URL',
  );
  process.env.DATABASE_URL = url;
  const secret = randomUUID();
  const jwt = new JwtService({ secret });
  const moduleRef = await Test.createTestingModule({
    controllers: [MessagingController],
    providers: [
      PrismaService,
      MessagingService,
      MessagingGateway,
      MessagingPresenceService,
      MessagingEncryptionService,
      JwtStrategy,
      {
        provide: ConfigService,
        useValue: new ConfigService({
          JWT_SECRET: secret,
          MESSAGE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        }),
      },
      { provide: JwtService, useValue: jwt },
      {
        provide: PushNotificationsService,
        useValue: { notifyInactiveRecipient: async () => {} },
      },
      {
        provide: NotificationsService,
        useValue: { notifyMessage: async () => {} },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/messaging';
  const db = app.get(PrismaService);
  const sockets: Socket[] = [];
  const [buyer, seller, other, listingId, categoryId] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  const token = (sub: string) => jwt.sign({ sub }, { expiresIn: '5m' });
  async function http<T = Result>(
    user: string,
    path: string,
    body?: object,
    status?: number,
    method = body ? 'POST' : 'GET',
  ) {
    const res = await fetch(base + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + token(user),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const result = (await res.json()) as T;
    assert(
      status ? res.status === status : res.ok,
      method +
        ' ' +
        path +
        ' ' +
        res.status +
        ' ' +
        JSON.stringify(result).slice(0, 200),
    );
    return result;
  }
  function event<K extends keyof Events>(socket: Socket, name: K) {
    return new Promise<Events[K]>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Missing ' + name)),
        5000,
      );
      const eventName: string = name;
      socket.once(eventName, (data: Events[K], ack?: (id: string) => void) => {
        if (name === 'message:new') ack?.((data as Message).id);
        clearTimeout(timer);
        resolve(data);
      });
    });
  }
  async function connect(user: string) {
    const socket = io(base, {
      auth: { token: token(user) },
      transports: ['websocket'],
      autoConnect: false,
      forceNew: true,
    });
    sockets.push(socket);
    const ready = event(socket, 'messaging:ready');
    socket.connect();
    await ready;
    return socket;
  }
  try {
    await db.user.createMany({
      data: [buyer, seller, other].map((id) => ({
        id,
        email: id + '@example.test',
        displayName: id,
        phoneVerified: true,
        emailVerified: true,
      })),
    });
    await db.category.create({
      data: { id: categoryId, slug: categoryId, name: 'B07 ' + categoryId },
    });
    await db.listing.create({
      data: {
        id: listingId,
        categoryId,
        sellerId: seller,
        title: 'Pilot',
        description: 'Test',
        price: 100,
        currency: 'AED',
        location: 'Test',
        status: 'ACTIVE',
      },
    });
    const opens = await Promise.all(
      Array.from({ length: 5 }, () =>
        http(buyer, '/conversations', { listingId }),
      ),
    );
    const conversationId = opens[0].id;
    assert(opens.every((row) => row.id === conversationId));
    assert.equal(await db.conversation.count({ where: { listingId } }), 1);
    assert.equal(
      await db.message.count({
        where: { conversationId, type: 'LISTING_CARD' },
      }),
      1,
    );
    const thread = '/conversations/' + conversationId;
    const messages = thread + '/messages';
    const interaction = '/listings/' + listingId + '/interaction';
    const offer = {
      type: 'OFFER',
      offerAmount: 90,
      offerCurrency: 'AED',
      body: 'private note',
    };
    let a = await connect(buyer);
    let b = await connect(seller);
    await http(other, messages, undefined, 403);
    await http(other, thread + '/report', { reason: 'test' }, 403);
    await http(
      other,
      '/conversations',
      { listingId, participantId: buyer },
      403,
    );
    b.disconnect();
    const sent = (await a
      .timeout(5000)
      .emitWithAck('message:send', { conversationId, message: offer })) as {
      id: string;
      message?: string;
    };
    assert(sent.id, JSON.stringify(sent));
    a.disconnect();
    a = await connect(buyer);
    b = await connect(seller);
    for (const id of [buyer, seller]) {
      const history = await http<Message[]>(id, messages);
      assert.equal(
        history.filter((m: { id: string }) => m.id === sent.id).length,
        1,
      );
      assert.equal(history.at(-1)?.offerStatus, 'PENDING');
    }
    assert.equal((await http(buyer, interaction)).qualifies, false);
    const unread = async () =>
      (await http<Thread[]>(seller, '/conversations')).find(
        (c: { id: string }) => c.id === conversationId,
      )?.unreadCount;
    assert.equal(await unread(), 1);
    const read = event(a, 'message:read');
    await http(seller, thread + '/read', {});
    assert.deepEqual((await read).messageIds, [sent.id]);
    assert.equal(await unread(), 0);
    assert.deepEqual((await http(seller, thread + '/read', {})).messageIds, []);
    const decision = '/messages/' + sent.id + '/offer';
    await http(buyer, decision, { status: 'ACCEPTED' }, 403, 'PATCH');
    const update = event(a, 'offer:updated');
    const decisions = await Promise.all(
      ['ACCEPTED', 'DECLINED'].map(
        (status) =>
          b.timeout(5000).emitWithAck('offer:update', {
            conversationId,
            messageId: sent.id,
            update: { status },
          }) as Promise<{ offerMessage?: Message }>,
      ),
    );
    assert.equal(decisions.filter((r) => r.offerMessage).length, 1);
    const finalStatus = (await update).offerMessage.offerStatus;
    // Simulate a newer orphaned starter card left by a pre-fix double open.
    await db.conversation.create({
      data: {
        listingId,
        participants: { create: [buyer, seller].map((userId) => ({ userId })) },
        messages: {
          create: { senderId: buyer, listingId, type: 'LISTING_CARD' },
        },
      },
    });
    for (const user of [buyer, seller]) {
      assert.deepEqual(
        (await http<Thread[]>(user, '/conversations')).map((row) => row.id),
        [conversationId],
      );
    }
    assert.equal(
      (await http(buyer, '/conversations', { listingId })).id,
      conversationId,
    );
    assert.equal((await http(buyer, interaction)).qualifies, true);
    assert.equal((await http(other, interaction)).qualifies, false);
    assert.equal((await http(seller, interaction)).qualifies, false);
    a.disconnect();
    b.disconnect();
    a = await connect(buyer);
    b = await connect(seller);
    for (const id of [buyer, seller]) {
      const history = await http<Message[]>(id, messages);
      assert.equal(
        history.find((m: { id: string }) => m.id === sent.id)?.offerStatus,
        finalStatus,
      );
      assert.equal(
        history.filter((m: { type: string }) => m.type === 'SYSTEM').length,
        1,
      );
    }
    const stored = await db.message.findUniqueOrThrow({
      where: { id: sent.id },
    });
    assert(
      stored.encryptedBody &&
        !stored.encryptedBody.includes(offer.body) &&
        !stored.legacyBody,
    );
    for (const [type, url] of [
      ['FILE', 'data:application/pdf;base64,JVBERi0xLjQK'],
      [
        'IMAGE',
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDv+AAAAAElFTkSuQmCC',
      ],
    ]) {
      const live = event(b, 'message:new');
      const delivery = event(a, 'message:delivered');
      const attachment = await http(buyer, messages, {
        type,
        payload: { url },
      });
      assert.equal((await delivery).messageId, attachment.id);
      assert.equal((await live).payload.url, url);
      assert.equal(
        (await http<Message[]>(seller, messages)).at(-1)?.payload.url,
        url,
      );
    }
    await http(
      buyer,
      messages,
      { type: 'FILE', payload: { url: 'javascript:alert(1)' } },
      400,
    );
    await http(
      buyer,
      messages,
      { type: 'IMAGE', payload: { url: 'data:image/png;base64,ZmFrZQ==' } },
      400,
    );
    await http(seller, thread + '/report', { reason: '   ' }, 400);
    await http(buyer, messages, { ...offer, offerAmount: 0.001 }, 400);
    await http(seller, messages, offer, 403);
    const pending = await http(buyer, messages, offer);
    const changed = event(a, 'conversation:changed');
    await http(seller, thread + '/block', {});
    await changed;
    for (const user of [buyer, seller]) {
      await http(user, messages, { type: 'TEXT', body: 'blocked' }, 403);
      assert.equal(
        await app.get(MessagingService).canType(user, conversationId),
        false,
      );
      assert.equal(
        (await http<Thread[]>(user, '/conversations')).find(
          (c: { id: string }) => c.id === conversationId,
        )?.canSend,
        false,
      );
    }
    const rejected = (await a
      .timeout(5000)
      .emitWithAck('message:send', { conversationId, message: offer })) as {
      id: string;
      message?: string;
    };
    assert(!rejected.id && rejected.message);
    await http(
      seller,
      '/messages/' + pending.id + '/offer',
      { status: 'ACCEPTED' },
      403,
      'PATCH',
    );
    assert.equal(
      (await http(seller, thread + '/report', { reason: 'spam' })).status,
      'OPEN',
    );
    assert.equal(
      (
        await http(seller, '/messages/' + pending.id + '/report', {
          reason: 'spam',
        })
      ).status,
      'OPEN',
    );
    await http(buyer, '/admin/reports', undefined, 403);
    const reports = await app
      .get(MessagingService)
      .listOpenReports({ id: other, role: 'ADMIN' });
    assert(
      reports.conversationReports.some(
        (report) => report.conversationId === conversationId,
      ),
    );
    assert(
      reports.messageReports.some((report) => report.messageId === pending.id),
    );
    const second = await http(other, '/conversations', { listingId });
    const secondMessages = '/conversations/' + second.id + '/messages';
    await http(other, secondMessages, { type: 'TEXT', body: 'Available?' });
    assert.equal((await http(other, interaction)).qualifies, false);
    await http(seller, secondMessages, { type: 'TEXT', body: 'Yes' });
    assert.equal((await http(other, interaction)).qualifies, true);
    console.log(
      'B07 passed: reconnect, competing decisions, unread, encryption, attachments, reports, blocks and interaction eligibility',
    );
  } finally {
    sockets.forEach((s) => s.disconnect());
    await db.conversation.deleteMany({ where: { listingId } });
    await db.listing.deleteMany({ where: { id: listingId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: { in: [buyer, seller, other] } } });
    await app.close();
    await db.$disconnect();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
