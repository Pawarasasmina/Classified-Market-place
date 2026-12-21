import { preferences, sendWhatsApp } from './alert-preferences';
import { NotificationsService } from './notifications.service';

describe('B08 seller decisions and WhatsApp', () => {
  const original = process.env;
  afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
  });

  it('delivers a rejection when the legacy seller tier remains NONE', async () => {
    const create = jest
      .fn()
      .mockImplementation(({ data }: { data: object }) => data);
    const service = new NotificationsService({
      notification: { create },
    } as never);
    const result = await service.notifySellerAccountDecision({
      userId: 'seller',
      previousTier: 'NONE',
      nextTier: 'NONE',
      metadata: { sellerProfileStatus: 'REJECTED' },
    });
    expect(result).toMatchObject({
      title: 'Seller account rejected',
      metadata: { deepLink: '/profile' },
    });
  });

  it('requires individual consent, a matching verification and an approved template before dispatch', async () => {
    process.env = {
      ...original,
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_360DIALOG_KEY: 'fake',
      WHATSAPP_APPROVED_LEAD_TEMPLATE: 'lead_alert',
      WHATSAPP_APPROVED_OFFER_TEMPLATE: 'offer_alert',
    };
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}'));
    const time = new Date(2026, 1, 1);
    const profile = {
      phone: '+15555550123',
      phoneVerified: true,
      phoneVerifiedAt: time,
      alertPreferences: {
        verifiedAt: time,
        whatsappLeads: true,
        whatsappOffers: false,
      },
    };
    const claim = jest
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    const db = {
      user: { findUniqueOrThrow: () => Promise.resolve(profile) },
      alertEvent: { createMany: claim },
    } as never;
    await sendWhatsApp(db, 'seller', 'offer', '1');
    expect(fetcher).not.toHaveBeenCalled();
    await sendWhatsApp(db, 'seller', 'lead', 'conversation');
    await sendWhatsApp(db, 'seller', 'lead', 'conversation');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toMatchObject({
      to: '15555550123',
      type: 'template',
      template: { name: 'lead_alert' },
    });
    profile.phoneVerifiedAt = new Date();
    await sendWhatsApp(db, 'seller', 'lead', 'new');
    expect(claim).toHaveBeenCalledTimes(2);
    expect((await preferences(db, 'seller')).whatsappLeads).toBe(false);
    delete process.env.WHATSAPP_APPROVED_OFFER_TEMPLATE;
    await expect(
      preferences(db, 'seller', {
        priceDrops: true,
        expiry: true,
        whatsappLeads: false,
        whatsappOffers: true,
      }),
    ).rejects.toThrow('Verify your phone');
  });
});
