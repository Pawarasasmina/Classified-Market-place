import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('MailService', () => {
  const createConfig = (values: Record<string, string | undefined>) =>
    ({
      get: jest.fn((key: string) => values[key]),
    }) as unknown as ConfigService;

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('skips delivery when mail is disabled', async () => {
    const service = new MailService(createConfig({ MAIL_ENABLED: 'false' }));

    const result = await service.sendMail({
      to: 'admin@example.com',
      subject: 'Operations report',
      text: 'Report body',
    });

    expect(result).toEqual({
      enabled: false,
      messageId: 'mail-disabled',
      accepted: ['admin@example.com'],
      rejected: [],
    });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('requires SMTP host when mail is enabled', async () => {
    const service = new MailService(
      createConfig({
        MAIL_ENABLED: 'true',
        MAIL_FROM_ADDRESS: 'reports@example.com',
      }),
    );

    await expect(
      service.sendMail({
        to: 'admin@example.com',
        subject: 'Operations report',
        text: 'Report body',
      }),
    ).rejects.toThrow('MAIL_HOST is required when mail delivery is enabled');
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('does not report auth-email success when SMTP accepts no recipients', async () => {
    const service = new MailService(createConfig({ MAIL_ENABLED: 'true' }));
    jest.spyOn(service, 'sendMail').mockResolvedValue({ enabled: true, accepted: [], rejected: [] });
    await expect(service.sendAuthEmail({ to: 'user@example.com', subject: 'Verify', heading: 'Verify', body: 'Confirm email', actionLabel: 'Verify', actionUrl: 'https://example.com/verify', fallbackText: 'Ignore if unexpected' })).resolves.toBe(false);
  });

  it('keeps delivery disabled even when SMTP credentials are configured', async () => {
    const service = new MailService(
      createConfig({
        MAIL_ENABLED: 'false',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-password',
      }),
    );

    await expect(service.verifyConnection()).resolves.toEqual({
      enabled: false,
      verified: false,
    });
    await expect(
      service.sendMail({
        to: 'admin@example.com',
        subject: 'Report',
        text: 'Body',
      }),
    ).resolves.toMatchObject({ enabled: false, messageId: 'mail-disabled' });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('auto-enables delivery from complete SMTP alias configuration', async () => {
    const sendMail = jest.fn().mockResolvedValue({
      messageId: 'alias-message',
      accepted: ['admin@example.com'],
      rejected: [],
    });
    jest
      .mocked(nodemailer.createTransport)
      .mockReturnValue({ sendMail } as never);
    const service = new MailService(
      createConfig({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '465',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-password',
      }),
    );

    await expect(
      service.sendMail({
        to: 'admin@example.com',
        subject: 'Report',
        text: 'Body',
      }),
    ).resolves.toMatchObject({ enabled: true, messageId: 'alias-message' });
    expect(nodemailer.createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: { user: 'smtp-user', pass: 'smtp-password' },
    });
  });

  it.each([
    {},
    { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'smtp-user' },
    { SMTP_HOST: 'your_host', SMTP_USER: 'your_user', SMTP_PASS: 'xxxxxxxx' },
  ])(
    'does not auto-enable delivery with missing or placeholder configuration: %j',
    async (values) => {
      const service = new MailService(createConfig(values));

      await expect(
        service.sendMail({
          to: 'admin@example.com',
          subject: 'Report',
          text: 'Body',
        }),
      ).resolves.toMatchObject({ enabled: false });
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
    },
  );

  it('sends email through nodemailer when enabled', async () => {
    const sendMail = jest.fn().mockResolvedValue({
      messageId: 'smtp-message-id',
      accepted: ['admin@example.com'],
      rejected: [],
    });
    const verify = jest.fn();

    jest.mocked(nodemailer.createTransport).mockReturnValue({
      sendMail,
      verify,
    } as never);

    const service = new MailService(
      createConfig({
        MAIL_ENABLED: 'true',
        MAIL_HOST: 'smtp.example.com',
        MAIL_PORT: '587',
        MAIL_SECURE: 'false',
        MAIL_USER: 'smtp-user',
        MAIL_PASSWORD: 'smtp-password',
        MAIL_FROM_ADDRESS: 'reports@example.com',
        MAIL_FROM_NAME: 'Reports',
      }),
    );

    const result = await service.sendMail({
      to: 'admin@example.com',
      subject: 'Operations report',
      text: 'Report body',
      html: '<p>Report body</p>',
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: {
        user: 'smtp-user',
        pass: 'smtp-password',
      },
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: {
        name: 'Reports',
        address: 'reports@example.com',
      },
      to: ['admin@example.com'],
      subject: 'Operations report',
      text: 'Report body',
      html: '<p>Report body</p>',
      cc: undefined,
      bcc: undefined,
      replyTo: undefined,
      attachments: undefined,
    });
    expect(result).toEqual({
      enabled: true,
      messageId: 'smtp-message-id',
      accepted: ['admin@example.com'],
      rejected: [],
    });
  });
});
