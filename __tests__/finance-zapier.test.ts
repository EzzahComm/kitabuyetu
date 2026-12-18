import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const code = readFileSync('scripts/ops/finance/zapier.js', 'utf8');
function format(kind: string, batch = 'A') {
  const inputData = {
    requestId: 'FIN-20261216-01',
    batch,
    kind,
    eventId: randomUUID() + '-' + kind,
    reference: 'must stay private',
  };
  return runInNewContext(code, { inputData, output: null });
}
test('Zapier formats only the pilot and escalates overdue reviews', () => {
  expect(format('escalation', 'B')).toMatchObject({ route: 'escalation', subject: 'FIN-20261216-01 · Batch B' });
  for (const kind of ['approve', 'reject', 'submit', 'reminder']) {
    const result = format(kind);
    expect(result.route).toBe('review');
    expect(JSON.stringify(result)).not.toContain('private');
  }
  expect(() => format('execute')).toThrow();
  expect(() => format('approve', 'C')).toThrow();
});
