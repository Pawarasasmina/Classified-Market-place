import { Prisma } from '@prisma/client';

// B07 evidence is bound to this listing and both account participants.
// A one-sided message, saved item, view, or platform fee is not a purchase.
export async function hasQualifyingSellerInteraction(
  db: Prisma.TransactionClient,
  buyerId: string,
  sellerId: string,
  listingId: string,
) {
  const conversation = await db.conversation.findFirst({
    where: {
      listingId,
      AND: [
        { participants: { some: { userId: buyerId } } },
        { participants: { some: { userId: sellerId } } },
      ],
      OR: [
        {
          messages: {
            some: {
              senderId: buyerId,
              deletedAt: null,
              type: 'OFFER',
              offerStatus: 'ACCEPTED',
            },
          },
        },
        {
          AND: [
            {
              messages: {
                some: {
                  senderId: buyerId,
                  deletedAt: null,
                  type: { in: ['TEXT', 'IMAGE', 'FILE', 'OFFER'] },
                },
              },
            },
            {
              messages: {
                some: {
                  senderId: sellerId,
                  deletedAt: null,
                  type: { in: ['TEXT', 'IMAGE', 'FILE', 'OFFER'] },
                },
              },
            },
          ],
        },
      ],
    },
    select: { id: true },
  });
  return Boolean(conversation);
}
