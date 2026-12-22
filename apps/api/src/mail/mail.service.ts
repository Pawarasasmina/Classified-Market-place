import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

type SendAuthEmailInput = {
  to: string;
  subject: string;
  heading: string;
  body: string;
  actionLabel: string;
  actionUrl: string;
  fallbackText: string;
};

export type SendMailInput = {
  idempotencyKey?: string;
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
  attachments?: Mail.Attachment[];
};

export type MailDeliveryResult = {
  enabled: boolean;
  messageId?: string;
  accepted: string[];
  rejected: string[];
  provider?: 'resend';
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;

  constructor(private readonly configService: ConfigService) {}

  async sendAuthEmail(input: SendAuthEmailInput) {
    try {
      const result = await this.sendMail({
        to: input.to,
        subject: input.subject,
        text: [
          input.heading,
          '',
          input.body,
          '',
          `${input.actionLabel}: ${input.actionUrl}`,
          '',
          input.fallbackText,
        ].join('\n'),
        html: this.renderHtml(input),
      });

      return (
        result.enabled &&
        result.accepted.length > 0 &&
        result.rejected.length === 0
      );
    } catch (error) {
      this.logger.error(
        `Failed to send email to ${input.to}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  async sendMail(input: SendMailInput): Promise<MailDeliveryResult> {
    const recipients = this.normalizeRecipients(input.to);

    if (!recipients.length) {
      throw new Error('At least one email recipient is required');
    }

    const enabled = this.getBoolean('MAIL_ENABLED', this.hasMailConfig());

    if (!enabled) {
      this.logger.log(
        `Mail delivery disabled. Skipped "${input.subject}" to ${recipients.join(
          ', ',
        )}.`,
      );

      return {
        enabled: false,
        messageId: 'mail-disabled',
        accepted: recipients,
        rejected: [],
      };
    }

    if (this.getProvider() === 'resend') {
      return this.sendWithResend(input, recipients);
    }

    const result = (await this.getTransporter().sendMail({
      from: this.getFromAddress(),
      to: recipients,
      subject: input.subject,
      text: input.text,
      html: input.html,
      cc: input.cc,
      bcc: input.bcc,
      replyTo: input.replyTo ?? this.getOptionalString('MAIL_REPLY_TO'),
      attachments: input.attachments,
    })) as SMTPTransport.SentMessageInfo;

    return {
      enabled: true,
      messageId: result.messageId,
      accepted: this.normalizeRecipients(result.accepted),
      rejected: this.normalizeRecipients(result.rejected),
    };
  }

  async verifyConnection() {
    if (!this.getBoolean('MAIL_ENABLED', this.hasMailConfig())) {
      return { enabled: false, verified: false };
    }

    if (this.getProvider() === 'resend') {
      this.getResendConfiguration();
      return {
        enabled: true,
        verified: false,
        provider: 'resend',
        message:
          'Resend configuration is present. A real send is required to verify provider acceptance.',
      };
    }

    await this.getTransporter().verify();

    return { enabled: true, verified: true };
  }

  private getTransporter() {
    if (!this.transporter) {
      const host = this.getRequiredMailString('MAIL_HOST', 'SMTP_HOST');
      const port = this.getNumber('MAIL_PORT', 'SMTP_PORT', 587);
      const secure = this.getBoolean(
        'MAIL_SECURE',
        this.getBoolean('SMTP_SECURE', port === 465),
      );
      const user =
        this.getOptionalString('MAIL_USER') ??
        this.getOptionalString('SMTP_USER');
      const pass =
        this.getOptionalString('MAIL_PASSWORD') ??
        this.getOptionalString('SMTP_PASS');

      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: user || pass ? { user, pass } : undefined,
      });
    }

    return this.transporter;
  }

  private getFromAddress() {
    const address = this.getOptionalString('MAIL_FROM_ADDRESS');
    const name = this.getOptionalString('MAIL_FROM_NAME');

    if (address) {
      return name ? { name, address } : address;
    }

    return (
      this.getOptionalString('MAIL_FROM') ??
      'Classified Marketplace <no-reply@classified.local>'
    );
  }

  private hasMailConfig() {
    if (this.getProvider() === 'resend') {
      return (
        this.isConfigured(this.getOptionalString('RESEND_API_KEY')) &&
        this.isConfigured(
          this.getOptionalString('EMAIL_FROM') ??
            this.getOptionalString('MAIL_FROM_ADDRESS'),
        )
      );
    }
    const host =
      this.getOptionalString('MAIL_HOST') ??
      this.getOptionalString('SMTP_HOST');
    const user =
      this.getOptionalString('MAIL_USER') ??
      this.getOptionalString('SMTP_USER');
    const pass =
      this.getOptionalString('MAIL_PASSWORD') ??
      this.getOptionalString('SMTP_PASS');

    return [host, user, pass].every((value) => this.isConfigured(value));
  }

  private getProvider() {
    const provider =
      this.getOptionalString('MAIL_PROVIDER')?.toLowerCase() ??
      (this.isConfigured(this.getOptionalString('RESEND_API_KEY'))
        ? 'resend'
        : 'smtp');
    if (provider !== 'smtp' && provider !== 'resend')
      throw new Error('MAIL_PROVIDER must be smtp or resend');
    return provider;
  }

  private getResendConfiguration() {
    const apiKey = this.getOptionalString('RESEND_API_KEY');
    const emailFrom = this.getOptionalString('EMAIL_FROM');
    const address = this.getOptionalString('MAIL_FROM_ADDRESS');
    const name =
      this.getOptionalString('MAIL_FROM_NAME') ?? 'Classified Marketplace';
    const from = emailFrom ?? (address ? `${name} <${address}>` : undefined);
    if (!this.isConfigured(apiKey))
      throw new Error('RESEND_API_KEY is required for Resend delivery');
    if (!from || /@[^\s>]*\.local\b/i.test(from))
      throw new Error(
        'EMAIL_FROM or MAIL_FROM_ADDRESS must be an authorized real sender for Resend delivery',
      );
    return { apiKey: apiKey!, from };
  }

  private async sendWithResend(
    input: SendMailInput,
    recipients: string[],
  ): Promise<MailDeliveryResult> {
    const { apiKey, from } = this.getResendConfiguration();
    const attachments = input.attachments?.map((attachment) => {
      if (
        !attachment.filename ||
        attachment.path ||
        attachment.raw ||
        (typeof attachment.content !== 'string' &&
          !Buffer.isBuffer(attachment.content))
      ) {
        throw new Error(
          'Resend attachments require a filename and in-memory string or Buffer content',
        );
      }
      const content = Buffer.isBuffer(attachment.content)
        ? attachment.content
        : Buffer.from(
            attachment.content,
            (attachment.encoding ?? 'utf8') as BufferEncoding,
          );
      return {
        filename: attachment.filename,
        content: content.toString('base64'),
        ...(attachment.cid ? { content_id: attachment.cid } : {}),
      };
    });
    const requestedTimeout = this.getNumber(
      'MAIL_TIMEOUT_MS',
      'EMAIL_TIMEOUT_MS',
      10000,
    );
    const timeout = Math.min(60000, Math.max(1000, requestedTimeout));
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: recipients,
        subject: input.subject,
        text: input.text,
        html: input.html,
        cc: input.cc,
        bcc: input.bcc,
        reply_to: input.replyTo ?? this.getOptionalString('MAIL_REPLY_TO'),
        attachments,
      }),
      signal: AbortSignal.timeout(timeout),
    });
    // Provider responses can contain addresses or message content; do not log their body.
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        `Resend rejected email (${response.status}). Check the API key, verified sender domain, recipient restrictions and provider dashboard.`,
      );
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('id' in payload) ||
      typeof payload.id !== 'string' ||
      !payload.id.trim()
    )
      throw new Error(
        'Resend did not return an email ID; delivery acceptance is unconfirmed',
      );
    return {
      enabled: true,
      provider: 'resend',
      messageId: payload.id,
      accepted: recipients,
      rejected: [],
    };
  }

  private isConfigured(value: string | undefined) {
    return (
      Boolean(value?.trim()) &&
      !value?.includes('your_') &&
      !value?.includes('xxxxxxxx')
    );
  }

  private getRequiredMailString(primaryKey: string, fallbackKey: string) {
    const value =
      this.getOptionalString(primaryKey) ?? this.getOptionalString(fallbackKey);

    if (!value) {
      throw new Error(
        `${primaryKey} is required when mail delivery is enabled`,
      );
    }

    return value;
  }

  private getOptionalString(key: string) {
    const value = this.configService.get<string>(key);
    const trimmed = value?.trim();

    return trimmed || undefined;
  }

  private getBoolean(key: string, fallback: boolean) {
    const value = this.getOptionalString(key);

    if (value === undefined) {
      return fallback;
    }

    return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
  }

  private getNumber(primaryKey: string, fallbackKey: string, fallback: number) {
    const value =
      this.getOptionalString(primaryKey) ?? this.getOptionalString(fallbackKey);
    const parsed = value ? Number(value) : Number.NaN;

    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private normalizeRecipients(
    recipients: string | string[] | Array<string | Mail.Address> | undefined,
  ) {
    if (!recipients) {
      return [];
    }

    const values = Array.isArray(recipients) ? recipients : [recipients];

    return values
      .map((recipient) =>
        typeof recipient === 'string' ? recipient : recipient.address,
      )
      .map((recipient) => recipient.trim())
      .filter(Boolean);
  }

  private escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, (character) => {
      switch (character) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#39;';
        default:
          return character;
      }
    });
  }

  private renderHtml(input: SendAuthEmailInput) {
    const heading = this.escapeHtml(input.heading);
    const body = this.escapeHtml(input.body);
    const actionLabel = this.escapeHtml(input.actionLabel);
    const actionUrl = this.escapeHtml(input.actionUrl);
    const fallbackText = this.escapeHtml(input.fallbackText);

    return `
      <div style="margin:0;padding:0;background:#f5f7fb;font-family:Arial,sans-serif;color:#111827;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
          <tr>
            <td align="center">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
                <tr>
                  <td style="padding:28px 28px 12px;">
                    <p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#5b4bdb;">Classified Marketplace</p>
                    <h1 style="margin:0;font-size:24px;line-height:1.25;color:#111827;">${heading}</h1>
                    <p style="margin:18px 0 0;font-size:15px;line-height:1.7;color:#4b5563;">${body}</p>
                  </td>
                </tr>
                <tr>
                  <td style="padding:12px 28px 28px;">
                    <a href="${actionUrl}" style="display:inline-block;background:#5b4bdb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;border-radius:6px;padding:13px 18px;">${actionLabel}</a>
                    <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#6b7280;">${fallbackText}</p>
                    <p style="margin:10px 0 0;word-break:break-all;font-size:12px;line-height:1.6;color:#6b7280;">${actionUrl}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </div>
    `;
  }
}
