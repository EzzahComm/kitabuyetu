import { z } from 'zod/v3';

export const WHATSAPP_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed', 'dry_run'] as const;

export const WHATSAPP_DIRECTIONS = ['outbound', 'inbound'] as const;

// The member's current group membership and phone are resolved on the server.
export const SendWhatsAppMessageSchema = z
  .object({
    memberId: z.string().uuid('Select an active group member'),
    body: z.string().trim().min(1, 'Message body is required').max(4096),
    mode: z.enum(['dry_run', 'live']),
  })
  .strict();

export const WhatsAppQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(WHATSAPP_STATUSES).optional(),
  direction: z.enum(WHATSAPP_DIRECTIONS).optional(),
  memberId: z.string().uuid().optional(),
});

export type SendWhatsAppMessageInput = z.infer<typeof SendWhatsAppMessageSchema>;
export type WhatsAppQueryInput = z.infer<typeof WhatsAppQuerySchema>;
export type WhatsAppMessageStatus = (typeof WHATSAPP_STATUSES)[number];
