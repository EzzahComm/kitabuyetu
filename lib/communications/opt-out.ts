import { z } from 'zod/v3';

// Match only the sender's reply, never quoted text or another message's context.
const reply = z.object({
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({ button_reply: z.object({ title: z.string() }).optional() }).optional(),
});

export function isWhatsAppOptOut(value: unknown) {
  const parsed = reply.safeParse(value);
  if (!parsed.success) return false;
  const { text, button, interactive } = parsed.data;
  return /^(stop|unsubscribe|acha)$/i.test(
    (text?.body ?? button?.text ?? interactive?.button_reply?.title ?? '').trim(),
  );
}
