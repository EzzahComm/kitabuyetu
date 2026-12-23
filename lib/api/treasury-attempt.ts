// Keep the same request identity after a lost response. The caller clears
// its form-local attempt only after the API confirms success.
export type TreasuryAttempt = { key: string; details: string };

export function treasuryAttempt(previous: TreasuryAttempt | null, details: string): TreasuryAttempt {
  if (previous?.details === details) return previous;
  const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { key, details };
}

type SettlementRequest = { bankAccountId: string; amount: number };

// Keep unresolved requests separate even if an officer edits a payment and
// later returns to the original. Persist only an opaque lookup and random key.
export async function settlementAttempt(
  pending: Map<string, string>,
  groupId: string,
  officerId: string,
  body: SettlementRequest,
) {
  const details = JSON.stringify([groupId, officerId, body.bankAccountId, body.amount]);
  let slot: string | undefined;
  let key: string | undefined;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(details));
    slot = 'ky:settlement:' + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    key = sessionStorage.getItem(slot) || undefined;
    if (!key) {
      key = pending.get(details) ?? treasuryAttempt(null, details).key;
      sessionStorage.setItem(slot, key);
    }
  } catch {
    // Storage may be disabled or full. Retain same-form retry protection.
    slot = undefined;
  }
  key ??= pending.get(details) ?? treasuryAttempt(null, details).key;
  pending.set(details, key);
  return {
    key,
    persistent: !!slot,
    confirm() {
      if (pending.get(details) === key) pending.delete(details);
      try {
        if (slot && sessionStorage.getItem(slot) === key) sessionStorage.removeItem(slot);
      } catch {
        // A storage cleanup failure cannot reverse a confirmed reservation.
      }
    },
  };
}
