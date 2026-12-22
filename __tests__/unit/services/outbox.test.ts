import { withAdminDb } from '@/lib/db';
import { dispatchOutboxEvents } from '@/lib/services/outbox.service';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));

const event = {
  id: '42',
  aggregate_id: '96a033a7-d7ea-4af5-b3ea-6433bc56a651',
  event_type: 'payment.received',
  payload: {},
  attempts: 0,
};

function mockTransaction(attempts: number, failUpdate = false) {
  let aborted = false;
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql === 'ROLLBACK TO SAVEPOINT outbox_event') aborted = false;
    if (aborted) throw new Error('transaction is aborted');
    if (sql.includes('SELECT id')) return { rows: [{ ...event, attempts }] };
    if (failUpdate && sql.includes('attempts = attempts + 1')) {
      aborted = true;
      throw new Error('first update failed');
    }
    if (sql.includes('INSERT INTO audit_logs') && params?.[3] !== event.aggregate_id) {
      aborted = true;
      throw new Error('invalid resource UUID');
    }
    return { rows: [] };
  });
  jest.mocked(withAdminDb).mockImplementation(async (callback) => {
    return callback({ query } as unknown as Parameters<typeof callback>[0]);
  });
  return query;
}

it.each([
  [0, false, 'event_outbox.processed', { processed: 1, failed: 0, dead: 0 }],
  [0, true, 'event_outbox.retry_needed', { processed: 0, failed: 1, dead: 0 }],
  [4, true, 'event_outbox.dead_lettered', { processed: 0, failed: 0, dead: 1 }],
] as const)(
  'records the outbox audit trail (attempts=%i, update failure=%s)',
  async (attempts, failUpdate, action, counts) => {
    const query = mockTransaction(attempts, failUpdate);

    await expect(dispatchOutboxEvents()).resolves.toEqual(counts);
    const audit = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO audit_logs'))?.[1];
    expect(audit?.[1]).toBe(action);
    expect(audit?.[3]).toBe(event.aggregate_id);
    expect(JSON.parse(String(audit?.[5]))).toMatchObject({ event_id: event.id, attempts: attempts + 1 });
  },
);
