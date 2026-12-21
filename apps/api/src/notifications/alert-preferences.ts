import { BadRequestException } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';

export class AlertPreferencesDto {
  @IsBoolean() priceDrops!: boolean;
  @IsBoolean() expiry!: boolean;
  @IsBoolean() whatsappLeads!: boolean;
  @IsBoolean() whatsappOffers!: boolean;
}

function template(kind: 'lead' | 'offer') {
  const value =
    kind === 'lead'
      ? process.env.WHATSAPP_APPROVED_LEAD_TEMPLATE
      : process.env.WHATSAPP_APPROVED_OFFER_TEMPLATE;
  return process.env.WHATSAPP_ENABLED === 'true' &&
    process.env.WHATSAPP_360DIALOG_KEY &&
    value &&
    /^[a-z0-9_]+$/.test(value)
    ? value
    : null;
}

async function recipient(db: PrismaService, userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      phone: true,
      phoneVerified: true,
      phoneVerifiedAt: true,
      deactivatedAt: true,
      alertPreferences: true,
    },
  });
  const phone =
    !user.deactivatedAt &&
    user.phoneVerified &&
    user.phoneVerifiedAt &&
    user.phone &&
    /^\+[1-9]\d{7,14}$/.test(user.phone)
      ? user.phone
      : null;
  const prefs = user.alertPreferences;
  const consent = Boolean(
    phone && prefs?.verifiedAt?.getTime() === user.phoneVerifiedAt?.getTime(),
  );
  return {
    phone,
    verifiedAt: user.phoneVerifiedAt,
    settings: {
      priceDrops: prefs?.priceDrops ?? true,
      expiry: prefs?.expiry ?? true,
      whatsappLeads: consent && !!prefs?.whatsappLeads,
      whatsappOffers: consent && !!prefs?.whatsappOffers,
      canLead: Boolean(phone && template('lead')),
      canOffer: Boolean(phone && template('offer')),
    },
  };
}

export async function preferences(
  db: PrismaService,
  userId: string,
  input?: AlertPreferencesDto,
) {
  const { settings, verifiedAt } = await recipient(db, userId);
  if (!input) return settings;
  const { priceDrops, expiry, whatsappLeads, whatsappOffers } = input;
  if (
    (whatsappLeads && !settings.canLead) ||
    (whatsappOffers && !settings.canOffer)
  )
    throw new BadRequestException(
      'Verify your phone and select an available WhatsApp alert.',
    );
  const data = {
    priceDrops,
    expiry,
    whatsappLeads,
    whatsappOffers,
    verifiedAt: whatsappLeads || whatsappOffers ? verifiedAt : null,
  };
  await db.alertPreferences.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return { ...settings, priceDrops, expiry, whatsappLeads, whatsappOffers };
}

// Only fixed, pre-approved templates. Never forward chat text, names or payment data.
export async function sendWhatsApp(
  db: PrismaService,
  userId: string,
  kind: 'lead' | 'offer',
  source: string,
) {
  const name = template(kind);
  if (!name) return;
  const { settings, phone } = await recipient(db, userId);
  if (
    !phone ||
    !(kind === 'lead' ? settings.whatsappLeads : settings.whatsappOffers)
  )
    return;
  const claim = await db.alertEvent.createMany({
    data: [{ userId, key: 'whatsapp:' + kind + ':' + source }],
    skipDuplicates: true,
  });
  if (!claim.count) return;
  const response = await fetch('https://waba-v2.360dialog.io/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'D360-API-KEY': process.env.WHATSAPP_360DIALOG_KEY!,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: phone.slice(1),
      type: 'template',
      template: {
        name,
        language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US' },
      },
    }),
  });
  if (!response.ok)
    throw new Error('WhatsApp template delivery was not accepted');
}
