// Keep the same request identity after a lost response. The caller clears
// its form-local attempt only after the API confirms success.
export type TreasuryAttempt = { key: string; details: string };

export function treasuryAttempt(previous: TreasuryAttempt | null, details: string): TreasuryAttempt {
  if (previous?.details === details) return previous;
  const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { key, details };
}
