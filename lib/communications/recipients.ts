export const recipientLimit = 1000;
export type Recipient = { id: string; name: string };
export type RecipientPage = { items: Recipient[]; next: Recipient | null };

// The selection belongs to the campaign, not to a particular search or page.
export function changeRecipients(selected: string[], ids: string[], add: boolean) {
  const changed = new Set(ids);
  if (!add) return selected.filter((id) => !changed.has(id));
  const next = [...new Set([...selected, ...changed])];
  return next.length > recipientLimit ? selected : next;
}
