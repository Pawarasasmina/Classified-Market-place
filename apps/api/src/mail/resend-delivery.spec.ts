import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

describe('ATseen-compatible Resend delivery', () => {
  const values = {
    MAIL_ENABLED: 'true',
    MAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_test_only_key',
    EMAIL_FROM: 'Marketplace <notifications@example.com>',
  };
  const service = (extra: Record<string, string> = {}) =>
    new MailService(new ConfigService({ ...values, ...extra }));
  const email = {
    to: 'user@gmail.com',
    subject: 'Verify your email',
    text: 'Verification instructions',
    html: '<p>Verification instructions</p>',
  };
  afterEach(() => jest.restoreAllMocks());

  it('sends real-provider requests with the configured sender and reports provider acceptance', async () => {
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ id: 'email-1' }), { status: 200 }),
      );
    const result = await service().sendMail(email);
    expect(result).toEqual({
      enabled: true,
      provider: 'resend',
      messageId: 'email-1',
      accepted: [email.to],
      rejected: [],
    });
    expect(send).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
        signal: expect.any(AbortSignal),
        headers: {
          Authorization: 'Bearer re_test_only_key',
          'Content-Type': 'application/json',
        },
      }),
    );
    const request = send.mock.calls[0][1]!;
    expect(JSON.parse(request.body as string)).toEqual({
      from: values.EMAIL_FROM,
      to: [email.to],
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  });

  it('preserves PDF/CSV/JSON report attachments and reply routing', async () => {
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ id: 'report-1' }), { status: 200 }),
      );
    await service().sendMail({
      ...email,
      cc: 'cc@example.com',
      bcc: ['bcc@example.com'],
      replyTo: 'support@example.com',
      attachments: [
        {
          filename: 'report.pdf',
          content: Buffer.from('%PDF-fixture'),
          contentType: 'application/pdf',
        },
        {
          filename: 'report.csv',
          content: 'Amount\n25.50',
          contentType: 'text/csv',
        },
        {
          filename: 'report.json',
          content: '{"amount":"25.50"}',
          contentType: 'application/json',
        },
      ],
    });
    const request = send.mock.calls[0][1]!;
    const body = JSON.parse(request.body as string) as {
      reply_to: string;
      cc: string;
      bcc: string[];
      attachments: Array<{ filename: string; content: string }>;
    };
    expect(body).toMatchObject({
      reply_to: 'support@example.com',
      cc: 'cc@example.com',
      bcc: ['bcc@example.com'],
    });
    expect(
      body.attachments.map((item) =>
        Buffer.from(item.content, 'base64').toString('utf8'),
      ),
    ).toEqual(['%PDF-fixture', 'Amount\n25.50', '{"amount":"25.50"}']);
  });

  it.each([401, 403, 429, 500])(
    'rejects provider error %s without exposing response contents or secrets',
    async (status) => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ message: 'private provider data' }), {
          status,
        }),
      );
      await expect(service().sendMail(email)).rejects.toThrow(
        `Resend rejected email (${status})`,
      );
      await expect(service().sendMail(email)).rejects.not.toThrow(
        'private provider data',
      );
    },
  );

  it('does not claim acceptance on malformed successful responses', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    await expect(service().sendMail(email)).rejects.toThrow(
      'delivery acceptance is unconfirmed',
    );
  });

  it('does not attempt sending when disabled or configuration is invalid', async () => {
    const send = jest.spyOn(globalThis, 'fetch');
    expect(
      await service({ MAIL_ENABLED: 'false' }).sendMail(email),
    ).toMatchObject({ enabled: false });
    await expect(
      service({ RESEND_API_KEY: '' }).sendMail(email),
    ).rejects.toThrow('RESEND_API_KEY is required');
    await expect(
      service({ EMAIL_FROM: 'no-reply@classified.local' }).sendMail(email),
    ).rejects.toThrow('authorized real sender');
    expect(send).not.toHaveBeenCalled();
  });

  it('bounds provider timeout and propagates connection failures instead of reporting success', async () => {
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Connection failed'));
    await expect(
      service({ MAIL_TIMEOUT_MS: '-1' }).sendMail(email),
    ).rejects.toThrow('Connection failed');
    expect(send).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('does not pretend that configuration checks verify live Resend delivery', async () => {
    const send = jest.spyOn(globalThis, 'fetch');
    expect(await service().verifyConnection()).toMatchObject({
      enabled: true,
      verified: false,
      provider: 'resend',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
