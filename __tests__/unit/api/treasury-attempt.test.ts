import { treasuryAttempt } from '@/lib/api/treasury-attempt';

describe('Treasury request identity', () => {
  it('reuses a key for an unchanged retry until success', () => {
    const first = treasuryAttempt(null, 'same request');
    expect(treasuryAttempt(first, 'same request')).toBe(first);
    expect(treasuryAttempt(null, 'same request').key).not.toBe(first.key);
  });

  it('separates changes to destination or amount', () => {
    const first = treasuryAttempt(null, JSON.stringify(['bank-A', 200]));
    expect(treasuryAttempt(first, JSON.stringify(['bank-B', 200])).key).not.toBe(first.key);
    expect(treasuryAttempt(first, JSON.stringify(['bank-A', 201])).key).not.toBe(first.key);
  });
});
